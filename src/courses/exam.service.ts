import { BadRequestException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { unlink } from 'fs/promises';
import { basename, join } from 'path';
import { friendlyGeminiError } from '../common/gemini';
import { JobQueue } from '../common/job-queue';
import { EXAM_DIR, SNAPSHOT_DIR } from '../common/paths';
import { RetakeError } from '../common/retake-error';
import { Bp } from '../bps/bp.types';
import { canSee } from './course-audience';
import { SettingsService } from '../settings/settings.service';
import { AudioExtractorService } from '../transcription/audio-extractor.service';
import { TranscriptionService } from '../transcription/transcription.service';
import { reviewExam, speechStats } from './exam-review';
import { ExamAttempt } from './exam.types';
import { ExamStore } from './exam.store';
import { mayOpen } from '../bps/bp.guard';
import { CoursesStore } from './courses.store';

const MAX_TRIES = 3;

/** Spoken exams: a BP records an answer, the AI checks content, speaking style and body language. */
@Injectable()
export class ExamService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ExamService.name);
  private readonly model: string;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly store: ExamStore,
    private readonly courses: CoursesStore,
    private readonly jobs: JobQueue,
    private readonly audio: AudioExtractorService,
    private readonly transcription: TranscriptionService,
    private readonly settings: SettingsService,
    config: ConfigService,
  ) {
    this.model = config.get<string>('ANALYSIS_MODEL') || 'gemini-3.5-flash-lite';
    this.jobs.register('exam', (id) => this.process(id));
  }

  async onApplicationBootstrap() {
    await this.recover();
    this.timer = setInterval(() => void this.recover(), 30 * 1000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Puts exams back in line after the server or the database stopped. */
  private async recover() {
    try {
      const known = new Set(this.jobs.ids('exam'));
      for (const a of (await this.store.unfinished()).filter((x) => !known.has(x.id) && !this.jobs.has('exam', x.id))) {
        if (a.attempts >= MAX_TRIES) await this.store.update(a.id, { status: 'failed', error: 'The server stopped several times while checking this exam. Press Re-run to try again.' });
        else this.jobs.add('exam', a.id);
      }
    } catch {
      // database is off; tried again later
    }
  }

  async create(courseId: string, bpName: unknown, file: Express.Multer.File, bpId?: string, bp?: Bp) {
    try {
      const course = await this.courses.get(courseId);
      if (!course?.active || !course.exam?.enabled || !canSee(course.audience, bp)) throw new NotFoundException('This course has no exam.');
      const name = typeof bpName === 'string' ? bpName.trim() : '';
      if (!name) throw new BadRequestException('Enter your name first.');
      if (name.length > 100) throw new BadRequestException('Your name can be at most 100 characters.');
      const now = new Date().toISOString();
      const attempt: ExamAttempt = {
        id: randomUUID(),
        courseId,
        courseTitle: course.title,
        bpName: name,
        bpId,
        status: 'queued',
        exam: course.exam,
        video: { file: file.filename, mime: file.mimetype, size: file.size },
        attempts: 0,
        queuedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      await this.store.insert(attempt);
      this.jobs.add('exam', attempt.id);
      this.logger.log(`Exam from ${name} for "${course.title}" saved`);
      return this.forLearner(courseId, attempt.id);
    } catch (e) {
      await unlink(file.path).catch(() => undefined);
      throw e;
    }
  }

  /** 1. audio + 3 snapshots, 2. audio -> text, 3. AI: content, speaking style, body language */
  private async process(id: string): Promise<boolean> {
    const a = await this.store.get(id);
    if (!a) return false;
    const snaps: string[] = [];
    try {
      await this.store.update(id, { status: 'extracting_audio', attempts: a.attempts + 1 });
      const videoPath = join(EXAM_DIR, a.video.file);
      const audio = await this.audio.extract(videoPath);
      let transcript;
      let shots;
      try {
        shots = await this.audio.snapshots(videoPath, `exam-${id}`, audio.durationSec);
        snaps.push(...shots.map((s) => s.path));
        await this.store.update(id, { status: 'transcribing' });
        transcript = await this.transcription.transcribe(audio, a.exam.language || undefined);
      } finally {
        await unlink(audio.path).catch(() => undefined);
      }
      await this.store.update(id, { transcript, status: 'analyzing' });
      const gemini = this.settings.gemini();
      if (!gemini) throw new Error('No Gemini API key has been added yet. An admin can add one in Settings.');
      const stats = speechStats(transcript.text, transcript.durationSec);
      const reviewed = await reviewExam(gemini, this.model, a.exam, transcript.text, stats, shots);
      const report = {
        ...reviewed,
        passed: reviewed.score >= a.exam.passMark,
        snapshots: shots.map(({ n, atSec }) => ({ n, atSec })),
        generatedAt: new Date().toISOString(),
      };
      await this.store.update(id, { report, status: 'done', error: undefined, needsRetake: false });
      this.logger.log(`Exam ${id}: ${report.score}/100 (${report.passed ? 'passed' : 'not passed'})`);
      return true;
    } catch (e) {
      if (e instanceof ServiceUnavailableException) throw e;
      const message = e instanceof RetakeError ? e.message : friendlyGeminiError(e);
      this.logger.error(`Exam ${id} failed: ${message}`);
      await this.store.update(id, { status: 'failed', error: message, needsRetake: e instanceof RetakeError });
      return false;
    }
  }

  /** What the BP may see. Scores only when the course allows it. */
  async forLearner(courseId: string, id: string, bp?: Bp) {
    const a = await this.store.get(id);
    if (!a || a.courseId !== courseId || !mayOpen(bp, a.bpId)) throw new NotFoundException('This exam does not exist (any more).');
    const base = { id: a.id, createdAt: a.createdAt };
    if (a.status === 'failed') return a.needsRetake ? { ...base, status: 'retake', message: a.error } : { ...base, status: 'received' };
    if (a.status !== 'done') return { ...base, status: 'checking', queue: this.jobs.position('exam', a.id) ?? undefined };
    if (!a.exam.showResults || !a.report) return { ...base, status: 'received' };
    const r = a.report;
    return {
      ...base,
      status: 'done',
      result: {
        score: r.score,
        passed: r.passed,
        passMark: a.exam.passMark,
        summary: r.summary,
        content: r.content,
        delivery: r.delivery,
        bodyLanguage: r.bodyLanguage,
        strengths: r.strengths,
        improvements: r.improvements,
        stats: r.stats,
      },
    };
  }

  // ---------- admin ----------
  list(courseId: string) {
    return this.store.forCourse(courseId);
  }

  async get(id: string) {
    const a = await this.store.get(id);
    if (!a) throw new NotFoundException('This exam does not exist (any more).');
    return { ...a, queue: this.jobs.position('exam', id) ?? undefined, videoUrl: `/api/admin/exams/${id}/video` };
  }

  async file(id: string, kind: 'video' | number) {
    const a = await this.get(id);
    if (kind === 'video') return { path: join(EXAM_DIR, basename(a.video.file)), mime: a.video.mime };
    return { path: snapshotPath(id, kind), mime: 'image/jpeg' };
  }

  async reprocess(id: string) {
    await this.get(id);
    if (!this.jobs.has('exam', id)) {
      await this.store.update(id, { status: 'queued', queuedAt: new Date().toISOString(), attempts: 0, error: undefined, needsRetake: false, report: undefined, transcript: undefined });
      this.jobs.add('exam', id);
    }
    return this.get(id);
  }

  async remove(id: string) {
    const a = await this.get(id);
    this.jobs.remove('exam', id);
    await this.store.remove(id);
    await removeFiles(id, a.video.file);
  }

  /** Called when a course is deleted (its rows go with it). */
  async removeFilesOfCourse(courseId: string) {
    for (const a of await this.store.videoFiles(courseId)) {
      this.jobs.remove('exam', a.id);
      await removeFiles(a.id, a.file);
    }
  }
}

const snapshotPath = (id: string, n: number) => join(SNAPSHOT_DIR, `exam-${id}-${n}.jpg`);

async function removeFiles(id: string, video: string) {
  await unlink(join(EXAM_DIR, basename(video))).catch(() => undefined);
  for (const n of [1, 2, 3]) await unlink(snapshotPath(id, n)).catch(() => undefined);
}
