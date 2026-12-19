import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { unlink } from 'fs/promises';
import { basename, join } from 'path';
import { ANSWER_DIR } from '../common/paths';
import { FRAME_COUNT, GradingService, framePath } from './grading.service';
import { isDistrictOf } from './regions';
import { QuestionType, ShowResults, Test, TestAnswer, TestQuestion, TestSubmission } from './test.types';
import { TestsStore } from './tests.store';

const MAX_QUESTIONS = 50;
const MAX_TEXT = 20000;

const str = (v: unknown, max: number, field: string, required = false) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (required && !s) throw new BadRequestException(`${field} is required.`);
  if (s.length > max) throw new BadRequestException(`${field} can be at most ${max} characters.`);
  return s;
};
const list = (v: unknown, field: string) => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new BadRequestException(`${field} must be a list.`);
  const out = v.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean);
  if (out.length > 50 || out.some((x) => x.length > 500)) throw new BadRequestException(`${field}: at most 50 items of 500 characters.`);
  return out;
};
const int = (v: unknown, min: number, max: number, field: string, fallback?: number) => {
  if ((v === undefined || v === '' || v === null) && fallback !== undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new BadRequestException(`${field} must be a whole number from ${min} to ${max}.`);
  return n;
};

/** Standalone exams: the admin builds them, brand promoters take them, the AI and code mark them. */
@Injectable()
export class TestsService {
  private readonly logger = new Logger(TestsService.name);

  constructor(
    private readonly store: TestsStore,
    private readonly grading: GradingService,
  ) {}

  // ---------- admin: exams ----------
  async listTests() {
    const [tests, counts] = await Promise.all([this.store.listTests(), this.store.attemptCounts()]);
    return tests.map((t) => ({ ...summary(t), attempts: counts.get(t.id) ?? 0 }));
  }

  async getTest(id: string) {
    const t = await this.store.getTest(id);
    if (!t) throw new NotFoundException('This exam does not exist (any more).');
    return t;
  }

  async saveTest(id: string | undefined, body: Record<string, unknown>) {
    const existing = id ? await this.getTest(id) : undefined;
    const now = new Date().toISOString();
    const test: Test = {
      id: existing?.id ?? randomUUID(),
      title: str(body.title, 200, 'Title', true),
      description: str(body.description, 5000, 'Description'),
      active: body.active === true,
      passMark: int(body.passMark, 0, 100, 'Pass mark', 60),
      maxAttempts: int(body.maxAttempts, 0, 100, 'Attempts allowed', 0),
      courseId: typeof body.courseId === 'string' && body.courseId ? body.courseId : undefined,
      showResults: (['none', 'score', 'full'] as ShowResults[]).includes(body.showResults as ShowResults) ? (body.showResults as ShowResults) : 'full',
      questions: validateQuestions(body.questions),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    if (test.active && !test.questions.length) throw new BadRequestException('Add at least one question before turning the exam on.');
    try {
      await this.store.saveTest(test, !existing);
    } catch (e) {
      if ((e as { code?: string }).code === 'ER_NO_REFERENCED_ROW_2') throw new BadRequestException('The linked course does not exist (any more).');
      throw e;
    }
    return test;
  }

  async removeTest(id: string) {
    await this.getTest(id);
    const files = await this.store.videoFilesOfTest(id);
    await this.store.removeTest(id); // attempts and answers go with it
    for (const f of files) await removeAnswerFiles(f.id, f.file, this.grading);
  }

  // ---------- brand promoters ----------
  async activeTests() {
    return (await this.store.listTests(true)).map(summary);
  }

  /** Starts an attempt, or goes on with the one that was not sent yet. */
  async start(testId: string, body: Record<string, unknown>) {
    const test = await this.store.getTest(testId);
    if (!test?.active) throw new NotFoundException('This exam is not open (any more).');
    const bpName = str(body.bpName, 80, 'Your name', true).replace(/\s+/g, ' ');
    const division = str(body.division, 40, 'Division', true);
    const district = str(body.district, 40, 'District', true);
    if (!isDistrictOf(division, district)) throw new BadRequestException('Choose your division and district from the lists.');
    const bpKey = `${bpName.toLowerCase()}|${district.toLowerCase()}`.slice(0, 100);
    const attempts = await this.store.attemptsOf(testId, bpKey);
    const open = attempts.find((a) => a.status === 'in_progress');
    if (open) return this.forLearner(open.id);
    if (test.maxAttempts && attempts.length >= test.maxAttempts) {
      throw new ForbiddenException(`You have used all ${test.maxAttempts} attempt${test.maxAttempts === 1 ? '' : 's'} for this exam.`);
    }
    const now = new Date().toISOString();
    const sub: TestSubmission = {
      id: randomUUID(),
      testId,
      testTitle: test.title,
      bpName,
      division,
      district,
      attemptNo: (attempts.at(-1)?.attemptNo ?? 0) + 1,
      status: 'in_progress',
      passMark: test.passMark,
      totalMarks: 0,
      maxMarks: test.questions.reduce((n, q) => n + q.marks, 0),
      questions: test.questions,
      createdAt: now,
    };
    const answers: TestAnswer[] = test.questions.map((q) => ({ id: randomUUID(), submissionId: sub.id, questionId: q.id, type: q.type, maxMarks: q.marks, status: 'pending', jobAttempts: 0 }));
    await this.store.createSubmission(sub, bpKey, answers);
    this.logger.log(`${bpName} (${district}) started "${test.title}", attempt ${sub.attemptNo}`);
    return this.forLearner(sub.id);
  }

  private async openSubmission(id: string) {
    const sub = await this.store.getSubmission(id);
    if (!sub) throw new NotFoundException('This exam attempt does not exist (any more).');
    if (sub.status !== 'in_progress') throw new ConflictException('This exam has already been sent. Answers can no longer be changed.');
    return sub;
  }

  private async openAnswer(id: string, questionId: string, type: QuestionType) {
    const sub = await this.openSubmission(id);
    const q = sub.questions.find((x) => x.id === questionId);
    const answer = q && (await this.store.getAnswerFor(id, questionId));
    if (!q || !answer) throw new NotFoundException('This question is not part of the exam.');
    if (q.type !== type) throw new BadRequestException(`This question needs a ${q.type === 'mcq' ? 'choice' : q.type === 'written' ? 'written answer' : 'video'}.`);
    return { sub, q, answer };
  }

  async saveChoice(id: string, questionId: string, choice: unknown) {
    const { q, answer } = await this.openAnswer(id, questionId, 'mcq');
    const n = int(choice, 0, (q.options?.length ?? 1) - 1, 'Choice');
    await this.store.updateAnswer(answer.id, { choice: n });
    return { saved: true };
  }

  async saveText(id: string, questionId: string, text: unknown) {
    const { answer } = await this.openAnswer(id, questionId, 'written');
    await this.store.updateAnswer(answer.id, { text: str(text, MAX_TEXT, 'Answer') || undefined });
    return { saved: true };
  }

  async saveVideo(id: string, questionId: string, file: Express.Multer.File) {
    try {
      const { answer } = await this.openAnswer(id, questionId, 'video');
      await this.store.updateAnswer(answer.id, { video: { file: file.filename, mime: file.mimetype, size: file.size } });
      if (answer.video) await unlink(join(ANSWER_DIR, basename(answer.video.file))).catch(() => undefined);
      return { saved: true, size: file.size };
    } catch (e) {
      await unlink(file.path).catch(() => undefined);
      throw e;
    }
  }

  /** Multiple choice is marked at once; written and video answers go to the AI. Empty answers get 0. */
  async submit(id: string) {
    const sub = await this.openSubmission(id);
    const answers = await this.store.answersOf(id);
    const toGrade: string[] = [];
    for (const a of answers) {
      const q = sub.questions.find((x) => x.id === a.questionId);
      if (!q) continue;
      if (q.type === 'mcq') {
        await this.store.updateAnswer(a.id, { status: 'done', marks: a.choice !== undefined && a.choice === q.correct ? a.maxMarks : 0 });
      } else if ((q.type === 'written' && a.text?.trim()) || (q.type === 'video' && a.video)) {
        await this.store.updateAnswer(a.id, { status: 'queued', queuedAt: new Date(), jobAttempts: 0 });
        toGrade.push(a.id);
      } else {
        await this.store.updateAnswer(a.id, { status: 'done', marks: 0 });
      }
    }
    await this.store.setSubmissionStatus(id, 'grading', true);
    await this.store.recomputeTotals(id);
    for (const answerId of toGrade) this.grading.queue(answerId);
    this.logger.log(`${sub.bpName} sent "${sub.testTitle}": ${toGrade.length} answer(s) for the AI`);
    return this.forLearner(id);
  }

  /** What the BP may see: the questions without answers, what was saved, and the result as the exam allows. */
  async forLearner(id: string) {
    const sub = await this.store.getSubmission(id);
    if (!sub) throw new NotFoundException('This exam attempt does not exist (any more).');
    const test = await this.store.getTest(sub.testId);
    const show: ShowResults = test?.showResults ?? 'score';
    const answers = await this.store.answersOf(id);
    const byQuestion = new Map(answers.map((a) => [a.questionId, a]));
    const base = {
      id: sub.id,
      testId: sub.testId,
      testTitle: sub.testTitle,
      description: test?.description ?? '',
      bpName: sub.bpName,
      division: sub.division,
      district: sub.district,
      attemptNo: sub.attemptNo,
      maxAttempts: test?.maxAttempts ?? 0,
      passMark: sub.passMark,
      status: sub.status,
      createdAt: sub.createdAt,
      submittedAt: sub.submittedAt,
    };
    const questions = sub.questions.map((q) => {
      const a = byQuestion.get(q.id);
      return { id: q.id, type: q.type, prompt: q.prompt, marks: q.marks, options: q.type === 'mcq' ? q.options : undefined, choice: a?.choice, text: a?.text, hasVideo: !!a?.video };
    });
    if (sub.status === 'in_progress') return { ...base, questions };
    if (sub.status === 'grading') {
      const waiting = answers.map((a) => this.grading.position(a.id)?.ahead).filter((n): n is number => n !== undefined && n !== null);
      return { ...base, questions, queue: waiting.length ? Math.min(...waiting) : undefined };
    }
    if (sub.status === 'needs_review' || show === 'none') return { ...base, status: sub.status === 'done' ? 'received' : sub.status, questions };
    const result = { percent: sub.percent, passed: sub.passed, totalMarks: sub.totalMarks, maxMarks: sub.maxMarks };
    if (show === 'score') return { ...base, questions, result };
    return {
      ...base,
      result,
      questions: questions.map((q) => {
        const a = byQuestion.get(q.id);
        const e = a?.evaluation;
        return {
          ...q,
          awarded: a ? (a.override?.marks ?? a.marks ?? 0) : 0,
          correct: q.type === 'mcq' ? a?.choice !== undefined && a.marks === a.maxMarks : undefined,
          feedback: e?.studentFeedback,
          skills: e?.skills,
          keyPoints: e?.keyPoints?.map(({ point, covered }) => ({ point, covered })),
          metrics: e?.metrics && { wordsPerMinute: e.metrics.wordsPerMinute, fillerCount: e.metrics.fillerCount, longPauses: e.metrics.longPauses },
        };
      }),
    };
  }

  // ---------- admin: attempts and review ----------
  listSubmissions(query: Record<string, unknown>) {
    const s = (k: string) => (typeof query[k] === 'string' && query[k] ? String(query[k]).slice(0, 100) : undefined);
    return this.store.listSubmissions({ testId: s('testId'), division: s('division'), status: s('status'), search: s('search'), limit: Number(query.limit) || undefined });
  }

  async getSubmission(id: string) {
    const sub = await this.store.getSubmission(id);
    if (!sub) throw new NotFoundException('This exam attempt does not exist (any more).');
    const answers = await this.store.answersOf(id);
    return {
      ...sub,
      answers: sub.questions.map((q) => {
        const a = answers.find((x) => x.questionId === q.id);
        return { question: q, answer: a && { ...a, queue: this.grading.position(a.id)?.ahead } };
      }),
    };
  }

  async removeSubmission(id: string) {
    await this.getSubmission(id);
    const answers = await this.store.answersOf(id);
    await this.store.removeSubmission(id);
    for (const a of answers) await removeAnswerFiles(a.id, a.video?.file, this.grading);
  }

  reviewQueue() {
    return this.store.reviewQueue();
  }

  private async answer(id: string) {
    const a = await this.store.getAnswer(id);
    if (!a) throw new NotFoundException('This answer does not exist (any more).');
    return a;
  }

  async answerFile(id: string, kind: 'video' | number) {
    const a = await this.answer(id);
    if (kind === 'video') {
      if (!a.video) throw new NotFoundException();
      return { path: join(ANSWER_DIR, basename(a.video.file)), mime: a.video.mime };
    }
    if (!Number.isInteger(kind) || kind < 1 || kind > FRAME_COUNT) throw new NotFoundException();
    return { path: framePath(id, kind), mime: 'image/jpeg' };
  }

  /** A trainer sets the marks. Who, when and why are kept; the AI marks stay for comparison. */
  async override(id: string, body: Record<string, unknown>) {
    const a = await this.answer(id);
    const marks = Number(body.marks);
    if (!Number.isFinite(marks) || marks < 0 || marks > a.maxMarks) throw new BadRequestException(`Marks must be from 0 to ${a.maxMarks}.`);
    const by = str(body.by, 80, 'Your name', true);
    const reason = str(body.reason, 1000, 'Reason', true);
    await this.store.updateAnswer(id, { override: { marks: Math.round(marks * 100) / 100, by, reason, at: new Date().toISOString() } });
    await this.store.recomputeTotals(a.submissionId);
    return this.getSubmission(a.submissionId);
  }

  async clearOverride(id: string) {
    const a = await this.answer(id);
    await this.store.updateAnswer(id, { override: undefined });
    await this.store.recomputeTotals(a.submissionId);
    return this.getSubmission(a.submissionId);
  }

  /** Marks one answer again with the AI (after a fix, a new API key, or a doubtful result). */
  async rerun(id: string) {
    const a = await this.answer(id);
    if (a.type === 'mcq') throw new BadRequestException('Multiple choice answers are marked by the code; there is nothing to re-run.');
    const sub = await this.store.getSubmission(a.submissionId);
    if (sub?.status === 'in_progress') throw new ConflictException('This exam has not been sent yet.');
    if (!(a.type === 'written' ? a.text?.trim() : a.video)) throw new BadRequestException('This question was not answered.');
    if (!this.grading.position(id)) {
      await this.store.updateAnswer(id, { status: 'queued', queuedAt: new Date(), jobAttempts: 0, error: undefined });
      await this.store.recomputeTotals(a.submissionId);
      this.grading.queue(id);
    }
    return this.getSubmission(a.submissionId);
  }
}

function summary(t: Test) {
  const types = { mcq: 0, written: 0, video: 0 };
  for (const q of t.questions) types[q.type]++;
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    active: t.active,
    passMark: t.passMark,
    maxAttempts: t.maxAttempts,
    showResults: t.showResults,
    courseId: t.courseId,
    questionCount: t.questions.length,
    totalMarks: t.questions.reduce((n, q) => n + q.marks, 0),
    types,
    updatedAt: t.updatedAt,
  };
}

export function validateQuestions(v: unknown): TestQuestion[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new BadRequestException('Questions must be a list.');
  if (v.length > MAX_QUESTIONS) throw new BadRequestException(`An exam can have at most ${MAX_QUESTIONS} questions.`);
  const ids = new Set<string>();
  return v.map((raw: Record<string, unknown>, i) => {
    const n = `Question ${i + 1}`;
    if (!raw || typeof raw !== 'object') throw new BadRequestException(`${n} is not valid.`);
    const type = raw.type as QuestionType;
    if (!['mcq', 'written', 'video'].includes(type)) throw new BadRequestException(`${n}: choose multiple choice, written or video.`);
    let id = typeof raw.id === 'string' && /^[\w-]{1,64}$/.test(raw.id) ? raw.id : randomUUID();
    if (ids.has(id)) id = randomUUID();
    ids.add(id);
    const q: TestQuestion = { id, type, prompt: str(raw.prompt, 5000, `${n}: the question`, true), marks: int(raw.marks, 1, 100, `${n}: marks`, type === 'mcq' ? 1 : 10) };
    if (type === 'mcq') {
      q.options = list(raw.options, `${n}: options`);
      if (q.options.length < 2 || q.options.length > 8) throw new BadRequestException(`${n}: give 2 to 8 options.`);
      q.correct = int(raw.correct, 0, q.options.length - 1, `${n}: the correct option`);
    } else {
      q.keyPoints = list(raw.keyPoints, `${n}: key points`);
      if (type === 'written') q.modelAnswer = str(raw.modelAnswer, MAX_TEXT, `${n}: model answer`);
      else {
        q.referenceScript = str(raw.referenceScript, MAX_TEXT, `${n}: reference script`);
        q.keywords = list(raw.keywords, `${n}: keywords`);
        q.bannedWords = list(raw.bannedWords, `${n}: banned words`);
      }
      if (!q.keyPoints.length && !(q.modelAnswer || q.referenceScript)) throw new BadRequestException(`${n}: add a ${type === 'written' ? 'model answer' : 'reference script'} or key points, so the AI knows what a good answer is.`);
    }
    return q;
  });
}

async function removeAnswerFiles(id: string, video: string | undefined, grading: GradingService) {
  grading.unqueue(id);
  if (video) await unlink(join(ANSWER_DIR, basename(video))).catch(() => undefined);
  for (let n = 1; n <= FRAME_COUNT; n++) await unlink(framePath(id, n)).catch(() => undefined);
}
