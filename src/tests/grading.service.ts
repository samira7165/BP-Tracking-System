import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFile, unlink } from 'fs/promises';
import { join } from 'path';
import { friendlyGeminiError, GeminiClient } from '../common/gemini';
import { JobQueue } from '../common/job-queue';
import { ANSWER_DIR, FRAME_DIR } from '../common/paths';
import { RetakeError } from '../common/retake-error';
import { SettingsService } from '../settings/settings.service';
import { AudioExtractorService } from '../transcription/audio-extractor.service';
import { TranscriptionService } from '../transcription/transcription.service';
import {
  CHECK_RUBRICS,
  VIDEO_PROMPT,
  VIDEO_RUBRIC,
  VIDEO_SCHEMA,
  WRITTEN_PROMPT,
  WRITTEN_RUBRIC,
  WRITTEN_SCHEMA,
  countWords,
  styleCodeScore,
  vocabularyCodeScore,
  vocabularyMetrics,
  weightedPercent,
  withAdminPrompt,
} from './rubric';
import { Evaluation, Rating, TestAnswer, TestQuestion, VIDEO_CHECKS, VideoCheck } from './test.types';
import { TestsStore } from './tests.store';

const MAX_TRIES = 3;
const TIMEOUT_MS = 3 * 60 * 1000;
export const FRAME_COUNT = 8;
/** Gemini takes about 20 MB per request; audio above this is sent as text only. */
const MAX_INLINE_AUDIO = 9 * 1024 * 1024;

/** The AI answered, but not with the JSON asked for. Tried once more, then a trainer looks at it. */
class BadAnswerError extends Error {}

export const framePath = (answerId: string, n: number) => join(FRAME_DIR, `${answerId}-${n}.jpg`);

/** Marks written and video answers, one at a time on the shared job line (kind "answer"). */
@Injectable()
export class GradingService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(GradingService.name);
  private readonly model: string;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly store: TestsStore,
    private readonly jobs: JobQueue,
    private readonly audio: AudioExtractorService,
    private readonly transcription: TranscriptionService,
    private readonly settings: SettingsService,
    config: ConfigService,
  ) {
    this.model = config.get<string>('GRADING_MODEL') || config.get<string>('ANALYSIS_MODEL') || 'gemini-3.5-flash-lite';
    this.jobs.register('answer', (id) => this.process(id));
  }

  async onApplicationBootstrap() {
    await this.recover();
    this.timer = setInterval(() => void this.recover(), 30 * 1000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  queue(answerId: string) {
    this.jobs.add('answer', answerId);
  }

  unqueue(answerId: string) {
    this.jobs.remove('answer', answerId);
  }

  position(answerId: string) {
    return this.jobs.position('answer', answerId);
  }

  /** Puts answers back in line after the server or the database stopped. */
  private async recover() {
    try {
      const known = new Set(this.jobs.ids('answer'));
      for (const a of await this.store.unfinishedAnswers()) {
        if (known.has(a.id) || this.jobs.has('answer', a.id)) continue;
        const answer = await this.store.getAnswer(a.id);
        if (!answer) continue;
        if (a.jobAttempts >= MAX_TRIES) {
          await this.store.updateAnswer(a.id, { status: 'needs_review', error: 'The server stopped several times while marking this answer. Press Re-run to try again.' });
          await this.store.recomputeTotals(answer.submissionId);
        } else this.jobs.add('answer', a.id);
      }
    } catch {
      // database is off; tried again later
    }
  }

  private async process(id: string): Promise<boolean> {
    const answer = await this.store.getAnswer(id);
    if (!answer || !['queued', 'processing'].includes(answer.status)) return false;
    const sub = await this.store.getSubmission(answer.submissionId);
    const question = sub?.questions.find((q) => q.id === answer.questionId);
    if (!sub || !question) return false;
    try {
      await this.store.updateAnswer(id, { status: 'processing', jobAttempts: answer.jobAttempts + 1, error: undefined });
      const gemini = this.settings.gemini();
      if (!gemini) throw new Error('No Gemini API key has been added yet. An admin can add one in Settings.');
      const evaluation = await this.mark(gemini, answer, question);
      const marks = Math.round(((answer.maxMarks * evaluation.percent) / 100) * 100) / 100;
      await this.store.updateAnswer(id, { evaluation, marks, status: 'done', error: undefined });
      this.logger.log(`Answer ${id} (${question.type}): ${evaluation.percent}%, ${marks}/${answer.maxMarks}`);
      return true;
    } catch (e) {
      if (e instanceof ServiceUnavailableException) throw e; // database off: recover() tries again
      const message =
        e instanceof RetakeError || e instanceof BadAnswerError
          ? e.message
          : friendlyGeminiError(e);
      if (sub.practice && e instanceof RetakeError) {
        // Nothing to mark (no sound, for example): the BP sees why, no trainer is needed
        await this.store.updateAnswer(id, { status: 'done', marks: 0, error: message });
        return false;
      }
      this.logger.error(`Answer ${id} needs review: ${message}`);
      await this.store.updateAnswer(id, { status: 'needs_review', error: message });
      return false;
    } finally {
      await this.store.recomputeTotals(answer.submissionId).catch((e) => this.logger.error(`Totals of ${answer.submissionId}: ${(e as Error).message}`));
    }
  }

  private mark(gemini: GeminiClient, answer: TestAnswer, q: TestQuestion): Promise<Evaluation> {
    if (q.type === 'written') return this.markWritten(gemini, answer, q);
    if (q.checkMarks && Object.keys(q.checkMarks).length > 1) return this.markChecks(gemini, answer, q);
    if (q.videoCheck === 'posture') return this.markPosture(gemini, answer, q);
    if (q.videoCheck) return this.markSpoken(gemini, answer, q, q.videoCheck);
    return this.markVideo(gemini, answer, q);
  }

  /** Asks once more when the reply is not the JSON asked for. */
  private async ask<T>(gemini: GeminiClient, system: string, input: unknown[], schema: object, check: (raw: any) => T): Promise<T> {
    const rules = withAdminPrompt(system, await this.settings.examPrompt());
    for (let attempt = 1; ; attempt++) {
      const reply = await gemini.generate({ model: this.model, system_instruction: rules, input, response_format: { type: 'text', mime_type: 'application/json', schema } }, TIMEOUT_MS);
      try {
        return check(JSON.parse(reply));
      } catch {
        if (attempt >= 2) throw new BadAnswerError('The AI twice sent an answer that could not be read. A trainer has to mark this one.');
        this.logger.warn('AI reply could not be read; asking again');
      }
    }
  }

  private async markWritten(gemini: GeminiClient, answer: TestAnswer, q: TestQuestion): Promise<Evaluation> {
    const text = (answer.text ?? '').trim();
    const points = q.keyPoints ?? [];
    const input = [
      {
        type: 'text',
        text: [
          `QUESTION:\n"""\n${q.prompt}\n"""`,
          `MODEL ANSWER:\n"""\n${q.modelAnswer || '(none given: judge from the question and key points)'}\n"""`,
          points.length ? `KEY POINTS:\n${points.map((p, i) => `${i + 1}. ${p}`).join('\n')}` : 'KEY POINTS: none given.',
          `ANSWER (${countWords(text)} words):\n"""\n${text}\n"""`,
        ].join('\n\n'),
      },
    ];
    const raw = await this.ask(gemini, WRITTEN_PROMPT, input, WRITTEN_SCHEMA, (r) => {
      if (!Number.isFinite(Number(r?.score))) throw new Error('no score');
      return r;
    });
    return {
      rubricVersion: WRITTEN_RUBRIC.version,
      model: this.model,
      percent: pct(raw.score),
      keyPoints: matchPoints(points, raw.keyPoints),
      studentFeedback: String(raw.studentFeedback ?? ''),
      adminFeedback: String(raw.adminFeedback ?? ''),
      generatedAt: new Date().toISOString(),
    };
  }

  /** A posture question: only the picture counts, so an answer without speech is fine. */
  private async markPosture(gemini: GeminiClient, answer: TestAnswer, q: TestQuestion): Promise<Evaluation> {
    if (!answer.video) throw new RetakeError('No video was sent for this question.');
    const videoPath = join(ANSWER_DIR, answer.video.file);
    const frames = await this.audio.frames(videoPath, FRAME_DIR, answer.id, await this.audio.videoLength(videoPath), FRAME_COUNT);
    const images = await Promise.all(frames.map(async (f) => ({ type: 'image', data: (await readFile(f.path)).toString('base64'), mime_type: 'image/jpeg' })));
    const text = [`QUESTION:\n"""\n${q.prompt}\n"""`, lookFor(q), `The ${frames.length} pictures are frames at ${frames.map((f) => `${f.atSec}s`).join(', ')} of the video.`].join('\n\n');
    const { version, prompt, schema } = CHECK_RUBRICS.posture;
    const raw = await this.ask(gemini, prompt, [...images, { type: 'text', text }], schema, scored);
    const percent = pct(raw.score);
    return {
      rubricVersion: version,
      model: this.model,
      percent,
      skills: { presentation: percent },
      keyPoints: matchPoints(q.keyPoints ?? [], raw.keyPoints),
      notes: { presentation: String(raw.note ?? '') },
      presentation: { eyeContact: rating(raw.eyeContact), posture: rating(raw.posture), expression: rating(raw.expression), grooming: rating(raw.grooming), productVisible: raw.productVisible === true },
      frames: frames.map(({ n, atSec }) => ({ n, atSec })),
      studentFeedback: String(raw.studentFeedback ?? ''),
      adminFeedback: String(raw.adminFeedback ?? ''),
      generatedAt: new Date().toISOString(),
    };
  }

  /** The sound of an answer, once: audio file, pauses and transcript. Delete heard.audio.path after. */
  async listen(answer: TestAnswer) {
    if (!answer.video) throw new RetakeError('No video was sent for this question.');
    const audio = await this.audio.extract(join(ANSWER_DIR, answer.video.file));
    try {
      const timing = await this.audio.speechTiming(audio.path, audio.durationSec);
      const transcript = await this.transcription.transcribe(audio);
      await this.store.updateAnswer(answer.id, { transcript: transcript.text });
      if (countWords(transcript.text) < 3) throw new RetakeError('Almost nothing could be heard in this answer. Check the microphone.');
      return { audio, timing, transcript };
    } catch (e) {
      await unlink(audio.path).catch(() => undefined);
      throw e;
    }
  }

  /** A voice or script question: only the sound counts. Voice is judged from the audio, the script from the text. */
  private async markSpoken(gemini: GeminiClient, answer: TestAnswer, q: TestQuestion, check: 'voice' | 'script'): Promise<Evaluation> {
    const heard = await this.listen(answer);
    try {
      return await this.scoreSpoken(gemini, q, check, heard);
    } finally {
      await unlink(heard.audio.path).catch(() => undefined);
    }
  }

  private async scoreSpoken(gemini: GeminiClient, q: TestQuestion, check: 'voice' | 'script', heard: Heard): Promise<Evaluation> {
    const { audio, timing, transcript } = heard;
    const vocab = vocabularyMetrics(transcript.text, q.keywords ?? [], q.bannedWords ?? [], audio.durationSec);
    const metrics = { ...vocab, longPauses: timing.longPauses, talkRatio: timing.talkRatio === undefined ? undefined : Math.round(timing.talkRatio * 100) / 100 };
    const { version, prompt, schema } = CHECK_RUBRICS[check];
    const question = `QUESTION:\n"""\n${q.prompt}\n"""`;
    const said = `TRANSCRIPT:\n"""\n${transcript.text}\n"""`;
    let input: unknown[];
    if (check === 'voice') {
      const bytes = await readFile(audio.path);
      const attached = bytes.length <= MAX_INLINE_AUDIO;
      const measured = `MEASURED BY CODE: ${metrics.words} words${metrics.wordsPerMinute ? `, ${metrics.wordsPerMinute} words per minute` : ''}, ${metrics.fillerCount} filler words, ${metrics.longPauses} pauses of 2 s or more`;
      const text = [question, lookFor(q), measured, said, attached ? 'The audio of the answer is attached.' : 'The audio was too long to attach; judge from the transcript and the numbers.'].join('\n\n');
      input = [...(attached ? [{ type: 'audio', data: bytes.toString('base64'), mime_type: 'audio/mp3' }] : []), { type: 'text', text }];
    } else {
      const points = q.keyPoints ?? [];
      const text = [
        question,
        `REFERENCE SCRIPT:\n"""\n${q.referenceScript || '(none given: judge from the question and key points)'}\n"""`,
        points.length ? `KEY POINTS:\n${points.map((p, i) => `${i + 1}. ${p}`).join('\n')}` : 'KEY POINTS: none given; judge against the reference script.',
        said,
      ].join('\n\n');
      input = [{ type: 'text', text }];
    }
    const raw = await this.ask(gemini, prompt, input, schema, scored);
    const ai = pct(raw.score);
    const base = {
      rubricVersion: version,
      model: this.model,
      keyPoints: matchPoints(q.keyPoints ?? [], raw.keyPoints),
      metrics,
      studentFeedback: String(raw.studentFeedback ?? ''),
      adminFeedback: String(raw.adminFeedback ?? ''),
      generatedAt: new Date().toISOString(),
    };
    if (check === 'voice') {
      const code = styleCodeScore(vocab.wordsPerMinute, timing.longPauses, audio.durationSec);
      const percent = Math.round(code * 0.4 + ai * 0.6);
      return { ...base, percent, skills: { talkingStyle: percent }, notes: { talkingStyle: String(raw.note ?? ''), codeScores: `Pace and pauses by code ${code}/100, AI ${ai}/100` } };
    }
    // Brand words and banned words are counted by code, when the trainer gave any
    const words = q.keywords?.length || q.bannedWords?.length ? vocabularyCodeScore(vocab) : undefined;
    return {
      ...base,
      percent: words === undefined ? ai : Math.round(ai * 0.8 + words * 0.2),
      skills: { accuracy: ai, vocabulary: words },
      wrongClaims: strings(raw.wrongClaims),
      notes: { accuracy: String(raw.note ?? '') },
    };
  }

  /** Two or three checks on one answer: each is scored on its own, and the marks of each check count. */
  private async markChecks(gemini: GeminiClient, answer: TestAnswer, q: TestQuestion): Promise<Evaluation> {
    const weights = q.checkMarks ?? {};
    const checks = VIDEO_CHECKS.filter((c) => weights[c]);
    // The key points are what must be said when the script is checked; posture and voice then look at nothing special
    const plain = weights.script ? { ...q, keyPoints: [] } : q;
    const parts: Partial<Record<VideoCheck, Evaluation>> = {};
    if (weights.posture) parts.posture = await this.markPosture(gemini, answer, plain);
    if (weights.voice || weights.script) {
      const heard = await this.listen(answer);
      try {
        if (weights.voice) parts.voice = await this.scoreSpoken(gemini, plain, 'voice', heard);
        if (weights.script) parts.script = await this.scoreSpoken(gemini, q, 'script', heard);
      } finally {
        await unlink(heard.audio.path).catch(() => undefined);
      }
    }
    const all = checks.map((c) => parts[c] as Evaluation);
    const total = checks.reduce((n, c) => n + (weights[c] ?? 0), 0);
    const label = { posture: 'Posture', voice: 'Voice', script: 'Script' };
    return {
      rubricVersion: all.map((e) => e.rubricVersion).join('+'),
      model: this.model,
      percent: Math.round(checks.reduce((n, c) => n + (parts[c] as Evaluation).percent * (weights[c] ?? 0), 0) / total),
      checkScores: Object.fromEntries(checks.map((c) => [c, (parts[c] as Evaluation).percent])),
      skills: Object.assign({}, ...all.map((e) => e.skills)),
      keyPoints: parts.script?.keyPoints ?? parts.posture?.keyPoints ?? parts.voice?.keyPoints,
      wrongClaims: parts.script?.wrongClaims,
      metrics: parts.script?.metrics ?? parts.voice?.metrics,
      notes: Object.assign({}, ...all.map((e) => e.notes)),
      presentation: parts.posture?.presentation,
      frames: parts.posture?.frames,
      studentFeedback: all.map((e) => e.studentFeedback).filter(Boolean).join('\n\n'),
      adminFeedback: checks.map((c) => ((parts[c] as Evaluation).adminFeedback ? `${label[c]}: ${(parts[c] as Evaluation).adminFeedback}` : '')).filter(Boolean).join('\n\n'),
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * 1. audio, frames and pauses with ffmpeg, 2. audio to text, 3. what code can count,
   * 4. the AI: accuracy against the reference script, word choice, tone (from the audio), presentation (from the frames).
   */
  private async markVideo(gemini: GeminiClient, answer: TestAnswer, q: TestQuestion): Promise<Evaluation> {
    if (!answer.video) throw new RetakeError('No video was sent for this question.');
    const videoPath = join(ANSWER_DIR, answer.video.file);
    const audio = await this.audio.extract(videoPath);
    try {
      const frames = await this.audio.frames(videoPath, FRAME_DIR, answer.id, audio.durationSec ?? 0, FRAME_COUNT);
      const timing = await this.audio.speechTiming(audio.path, audio.durationSec);
      const transcript = await this.transcription.transcribe(audio);
      await this.store.updateAnswer(answer.id, { transcript: transcript.text });
      if (countWords(transcript.text) < 3) throw new RetakeError('Almost nothing could be heard in this answer. Check the microphone.');

      const vocab = vocabularyMetrics(transcript.text, q.keywords ?? [], q.bannedWords ?? [], audio.durationSec);
      const metrics = { ...vocab, longPauses: timing.longPauses, talkRatio: timing.talkRatio === undefined ? undefined : Math.round(timing.talkRatio * 100) / 100 };
      const vocabCode = vocabularyCodeScore(vocab);
      const styleCode = styleCodeScore(vocab.wordsPerMinute, timing.longPauses, audio.durationSec);

      const audioBytes = await readFile(audio.path);
      const images = await Promise.all(frames.map(async (f) => ({ type: 'image', data: (await readFile(f.path)).toString('base64'), mime_type: 'image/jpeg' })));
      const points = q.keyPoints ?? [];
      const text = [
        `QUESTION:\n"""\n${q.prompt}\n"""`,
        `REFERENCE SCRIPT:\n"""\n${q.referenceScript || '(none given: judge from the question and key points)'}\n"""`,
        points.length ? `KEY POINTS:\n${points.map((p, i) => `${i + 1}. ${p}`).join('\n')}` : 'KEY POINTS: none given; judge against the reference script.',
        `MEASURED BY CODE: ${metrics.words} words` +
          (metrics.durationSec ? ` in ${Math.round(metrics.durationSec)} s` : '') +
          (metrics.wordsPerMinute ? `, ${metrics.wordsPerMinute} words per minute` : '') +
          `, ${metrics.fillerCount} filler words, ${metrics.longPauses} pauses of 2 s or more` +
          (vocab.keywordHits.length ? `, keywords used: ${vocab.keywordHits.filter((k) => k.said).length} of ${vocab.keywordHits.length}` : '') +
          (vocab.bannedFound.length ? `, banned words said: ${vocab.bannedFound.join(', ')}` : ''),
        `TRANSCRIPT:\n"""\n${transcript.text}\n"""`,
        audioBytes.length <= MAX_INLINE_AUDIO ? 'The audio of the answer is attached.' : 'The audio was too long to attach; judge tone from the transcript.',
        `The ${frames.length} pictures are frames at ${frames.map((f) => `${f.atSec}s`).join(', ')} of the video.`,
      ].join('\n\n');
      const input = [
        ...(audioBytes.length <= MAX_INLINE_AUDIO ? [{ type: 'audio', data: audioBytes.toString('base64'), mime_type: 'audio/mp3' }] : []),
        ...images,
        { type: 'text', text },
      ];
      const raw = await this.ask(gemini, VIDEO_PROMPT, input, VIDEO_SCHEMA, (r) => {
        for (const k of ['accuracy', 'vocabulary', 'talkingStyle', 'presentation']) if (!Number.isFinite(Number(r?.[k]?.score))) throw new Error(`no ${k}`);
        return r;
      });
      const skills = {
        accuracy: pct(raw.accuracy.score),
        vocabulary: Math.round(vocabCode * 0.5 + pct(raw.vocabulary.score) * 0.5),
        talkingStyle: Math.round(styleCode * 0.4 + pct(raw.talkingStyle.score) * 0.6),
        presentation: pct(raw.presentation.score),
      };
      const p = raw.presentation;
      return {
        rubricVersion: VIDEO_RUBRIC.version,
        model: this.model,
        percent: weightedPercent(skills),
        skills,
        keyPoints: matchPoints(points, raw.accuracy.keyPoints),
        wrongClaims: strings(raw.accuracy.wrongClaims),
        metrics,
        notes: {
          accuracy: String(raw.accuracy.note ?? ''),
          vocabulary: String(raw.vocabulary.note ?? ''),
          talkingStyle: String(raw.talkingStyle.note ?? ''),
          presentation: String(p.note ?? ''),
          codeScores: `Vocabulary by code ${vocabCode}/100 (AI ${pct(raw.vocabulary.score)}); pace and pauses by code ${styleCode}/100 (AI tone ${pct(raw.talkingStyle.score)})`,
        },
        presentation: { eyeContact: rating(p.eyeContact), posture: rating(p.posture), expression: rating(p.expression), grooming: rating(p.grooming), productVisible: p.productVisible === true },
        frames: frames.map(({ n, atSec }) => ({ n, atSec })),
        studentFeedback: String(raw.studentFeedback ?? ''),
        adminFeedback: String(raw.adminFeedback ?? ''),
        generatedAt: new Date().toISOString(),
      };
    } finally {
      await unlink(audio.path).catch(() => undefined);
    }
  }
}

type Heard = Awaited<ReturnType<GradingService['listen']>>;
const pct = (v: unknown) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
const lookFor = (q: TestQuestion) => (q.keyPoints?.length ? `WHAT TO LOOK FOR:\n${q.keyPoints.map((p, i) => `${i + 1}. ${p}`).join('\n')}` : 'WHAT TO LOOK FOR: nothing special.');
/** The reply has to hold a score. */
const scored = (r: any) => {
  if (!Number.isFinite(Number(r?.score))) throw new Error('no score');
  return r;
};
const rating = (v: unknown): Rating => (['good', 'fair', 'poor'].includes(String(v)) ? (String(v) as Rating) : 'fair');
const strings = (v: unknown) => (Array.isArray(v) ? v.map(String).filter((s) => s.trim()) : []);

/** Always the trainer's points, in order, whatever the AI wrote. */
function matchPoints(points: string[], answered: unknown) {
  const list: { point?: unknown; covered?: unknown; note?: unknown }[] = Array.isArray(answered) ? answered : [];
  return points.map((point, i) => {
    const a = list.find((x) => String(x?.point ?? '').trim().toLowerCase() === point.toLowerCase()) ?? list[i] ?? {};
    return { point, covered: a.covered === true, note: a.note ? String(a.note) : undefined };
  });
}
