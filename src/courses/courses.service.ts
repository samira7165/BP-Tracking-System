import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { unlink } from 'fs/promises';
import { basename, join } from 'path';
import { LESSON_DIR } from '../common/paths';
import { Attempt, Course, Lesson, Question } from './course.types';
import { CoursesStore, NO_EXAM } from './courses.store';
import { Bp } from '../bps/bp.types';
import { canSee, parseAudience } from './course-audience';
import { ExamConfig } from './exam.types';
import { ExamService } from './exam.service';

/** Room is left for the rest of the query under MySQL's 1 MB default. Bangla text takes 3 bytes a letter. */
const MAX_COURSE_BYTES = 900 * 1024;
/** AI practice exams per BP in a course: the course's own number, else PRACTICE_PER_COURSE, else 3. */
export function practiceLimitOf(own: number | undefined): number {
  if (own !== undefined && own !== null) return own;
  const n = Number(process.env.PRACTICE_PER_COURSE);
  return Number.isInteger(n) && n >= 0 ? n : 3;
}

const LIMITS = { lessons: 50, questions: 50, options: 6, title: 200, description: 2000, body: 30000, question: 500, option: 300, name: 100 };

/** What the admin sends when saving a course. Checked by hand, because it is nested. */
export interface CourseInput {
  title?: unknown;
  description?: unknown;
  active?: unknown;
  audience?: unknown;
  passMark?: unknown;
  practiceLimit?: unknown;
  lessons?: unknown;
  quiz?: unknown;
  exam?: unknown;
}

@Injectable()
export class CoursesService {
  private readonly logger = new Logger(CoursesService.name);

  constructor(
    private readonly store: CoursesStore,
    private readonly exams: ExamService,
  ) {}

  async list() {
    const [courses, counts] = await Promise.all([this.store.all(), this.store.attemptCounts()]);
    return courses.map((c) => ({
      id: c.id,
      title: c.title,
      description: c.description,
      active: c.active,
      audience: c.audience,
      lessonCount: c.lessons.length,
      questionCount: c.quiz.length,
      hasExam: c.exam.enabled,
      attempts: counts.get(c.id)?.attempts ?? 0,
      passedBps: counts.get(c.id)?.passedBps ?? 0,
      updatedAt: c.updatedAt,
    }));
  }

  async get(id: string): Promise<Course> {
    const course = await this.store.get(id);
    if (!course) throw new NotFoundException('This course does not exist (any more).');
    return course;
  }

  async create(input: CourseInput): Promise<Course> {
    const now = new Date().toISOString();
    const course: Course = {
      id: randomUUID(),
      title: text(input.title, 'title', LIMITS.title, true),
      description: text(input.description ?? '', 'description', LIMITS.description),
      active: false, // hidden until the admin has added content and shows it
      passMark: 70,
      lessons: [],
      quiz: [],
      exam: { ...NO_EXAM },
      createdAt: now,
      updatedAt: now,
    };
    await this.store.insert(course);
    return course;
  }

  /** Saves the whole course. Videos of lessons that were removed are deleted. */
  async update(id: string, input: CourseInput): Promise<Course> {
    const old = await this.get(id);
    const oldVideos = new Map(old.lessons.filter((l) => l.video).map((l) => [l.id, l.video!]));
    const lessons = list(input.lessons, 'lessons', LIMITS.lessons).map((raw, i): Lesson => {
      const l = (raw ?? {}) as Record<string, unknown>;
      const lessonId = typeof l.id === 'string' && /^[\w-]{1,64}$/.test(l.id) ? l.id : randomUUID();
      return {
        id: lessonId,
        title: text(l.title, `lesson ${i + 1} title`, LIMITS.title, true),
        body: text(l.body ?? '', `lesson ${i + 1} text`, LIMITS.body),
        youtubeId: youtubeId(l.youtube ?? l.youtubeId, i + 1),
        // Videos are only added through the upload; the client cannot point at another file
        video: oldVideos.get(lessonId),
      };
    });
    if (new Set(lessons.map((l) => l.id)).size !== lessons.length) throw new BadRequestException('Two lessons have the same id.');
    const quiz = list(input.quiz, 'quiz', LIMITS.questions).map((raw, i): Question => {
      const q = (raw ?? {}) as Record<string, unknown>;
      const options = list(q.options, `question ${i + 1} answers`, LIMITS.options).map((o, j) => text(o, `question ${i + 1} answer ${j + 1}`, LIMITS.option, true));
      if (options.length < 2) throw new BadRequestException(`Question ${i + 1} needs at least 2 answers.`);
      const correct = Number(q.correct);
      if (!Number.isInteger(correct) || correct < 0 || correct >= options.length) {
        throw new BadRequestException(`Question ${i + 1}: choose which answer is right.`);
      }
      return { question: text(q.question, `question ${i + 1}`, LIMITS.question, true), options, correct };
    });
    // XAMPP's MySQL takes at most 1 MB per query, and the whole course is one row
    const bytes = Buffer.byteLength(JSON.stringify(lessons)) + Buffer.byteLength(JSON.stringify(quiz));
    if (bytes > MAX_COURSE_BYTES) {
      throw new BadRequestException(`This course is too long to save (${(bytes / 1024 / 1024).toFixed(1)} MB of text). Split it into two courses or shorten some lessons.`);
    }
    const passMark = input.passMark === undefined ? old.passMark : Number(input.passMark);
    if (!Number.isInteger(passMark) || passMark < 1 || passMark > 100) throw new BadRequestException('The pass mark must be a whole number from 1 to 100.');
    const practiceLimit = input.practiceLimit === undefined ? old.practiceLimit : input.practiceLimit === null || input.practiceLimit === '' ? undefined : Number(input.practiceLimit);
    if (practiceLimit !== undefined && ((input.practiceLimit !== undefined && !['number', 'string'].includes(typeof input.practiceLimit)) || !Number.isInteger(practiceLimit) || practiceLimit < 0 || practiceLimit > 50)) throw new BadRequestException('Practice exams per brand promoter must be a whole number from 0 to 50.');

    const course: Course = {
      ...old,
      title: text(input.title, 'title', LIMITS.title, true),
      description: text(input.description ?? '', 'description', LIMITS.description),
      active: input.active === undefined ? old.active : input.active === true,
      audience: input.audience === undefined ? old.audience : parseAudience(input.audience),
      passMark,
      practiceLimit,
      lessons,
      quiz,
      exam: input.exam === undefined ? old.exam : examConfig(input.exam),
      updatedAt: new Date().toISOString(),
    };
    await this.store.update(course);
    const kept = new Set(lessons.map((l) => l.video?.file).filter(Boolean));
    for (const v of oldVideos.values()) if (!kept.has(v.file)) await removeFile(v.file);
    return course;
  }

  async remove(id: string) {
    const course = await this.get(id);
    await this.exams.removeFilesOfCourse(id);
    await this.store.remove(id);
    for (const l of course.lessons) if (l.video) await removeFile(l.video.file);
  }

  /** Puts an uploaded video on a lesson, replacing the one it had. */
  async setVideo(id: string, lessonId: string, file: Express.Multer.File): Promise<Course> {
    let course: Course;
    try {
      course = await this.get(id);
      if (!course.lessons.some((l) => l.id === lessonId)) throw new NotFoundException('Save the lesson before adding a video.');
    } catch (e) {
      await removeFile(file.filename);
      throw e;
    }
    const lesson = course.lessons.find((l) => l.id === lessonId)!;
    const old = lesson.video;
    lesson.video = { file: file.filename, mime: file.mimetype, size: file.size };
    course.updatedAt = new Date().toISOString();
    await this.store.update(course);
    if (old) await removeFile(old.file);
    return course;
  }

  async removeVideo(id: string, lessonId: string): Promise<Course> {
    const course = await this.get(id);
    const lesson = course.lessons.find((l) => l.id === lessonId);
    if (lesson?.video) {
      const file = lesson.video.file;
      delete lesson.video;
      course.updatedAt = new Date().toISOString();
      await this.store.update(course);
      await removeFile(file);
    }
    return course;
  }

  /** A lesson video's file on disk, for streaming. */
  async videoFile(id: string, lessonId: string, onlyActive: boolean, bp?: Bp) {
    const course = await this.get(id);
    if (onlyActive && (!course.active || !canSee(course.audience, bp))) throw new NotFoundException();
    const video = course.lessons.find((l) => l.id === lessonId)?.video;
    if (!video) throw new NotFoundException('This lesson has no video.');
    return { path: join(LESSON_DIR, basename(video.file)), mime: video.mime };
  }

  // ---------- brand promoter side ----------

  async listActive(bp?: Bp) {
    return (await this.store.all())
      .filter((c) => c.active && canSee(c.audience, bp))
      .map((c) => ({ id: c.id, title: c.title, description: c.description, lessonCount: c.lessons.length, questionCount: c.quiz.length, hasExam: c.exam.enabled, passMark: c.passMark, updatedAt: c.updatedAt }));
  }

  /** The course for learning. The right answers are not included. */
  async forLearner(id: string, bp?: Bp) {
    const c = await this.get(id);
    if (!c.active || !canSee(c.audience, bp)) throw new NotFoundException('This course is not available.');
    const read = bp ? await this.store.lessonsRead(bp.id, c.id) : [];
    return {
      read: read.filter((l) => c.lessons.some((x) => x.id === l)),
      id: c.id,
      title: c.title,
      description: c.description,
      passMark: c.passMark,
      practiceLimit: practiceLimitOf(c.practiceLimit),
      updatedAt: c.updatedAt,
      lessons: c.lessons.map((l) => ({
        id: l.id,
        title: l.title,
        body: l.body,
        youtubeId: l.youtubeId,
        videoUrl: l.video ? `/api/courses/${c.id}/lessons/${l.id}/video` : undefined,
      })),
      quiz: c.quiz.map((q) => ({ question: q.question, options: q.options })),
      exam: c.exam.enabled ? { task: c.exam.task, points: c.exam.points, passMark: c.exam.passMark, showResults: c.exam.showResults } : undefined,
    };
  }

  /** The BP finished a lesson. Kept on the server so the admin sees their progress. An admin previewing saves nothing. */
  async markRead(id: string, lessonId: string, bp?: Bp) {
    const c = await this.get(id);
    if (!c.active || !canSee(c.audience, bp)) throw new NotFoundException('This course is not available.');
    if (!c.lessons.some((l) => l.id === lessonId)) throw new NotFoundException('This lesson does not exist (any more).');
    if (bp) await this.store.markRead(bp.id, c.id, lessonId);
    return { ok: true };
  }

  /** Marks a quiz on the server, saves the result and says which answers were right. */
  async submit(id: string, bpName: unknown, answers: unknown, bpId?: string, bp?: Bp) {
    const c = await this.get(id);
    if (!c.active || !canSee(c.audience, bp)) throw new NotFoundException('This course is not available.');
    if (!c.quiz.length) throw new BadRequestException('This course has no quiz.');
    const name = text(bpName, 'your name', LIMITS.name, true);
    if (!Array.isArray(answers) || answers.length !== c.quiz.length) throw new BadRequestException('Answer every question.');
    const chosen = answers.map((a, i) => {
      const n = Number(a);
      if (!Number.isInteger(n) || n < 0 || n >= c.quiz[i].options.length) throw new BadRequestException(`Answer question ${i + 1}.`);
      return n;
    });
    const score = chosen.filter((a, i) => a === c.quiz[i].correct).length;
    const percent = Math.round((score / c.quiz.length) * 100);
    const attempt: Attempt = {
      id: randomUUID(),
      courseId: c.id,
      bpName: name,
      bpId,
      score,
      total: c.quiz.length,
      percent,
      passed: percent >= c.passMark,
      answers: chosen,
      createdAt: new Date().toISOString(),
    };
    await this.store.addAttempt(attempt);
    this.logger.log(`${name} scored ${score}/${c.quiz.length} on "${c.title}"`);
    return {
      score,
      total: attempt.total,
      percent,
      passed: attempt.passed,
      passMark: c.passMark,
      results: c.quiz.map((q, i) => ({ chosen: chosen[i], correct: q.correct, right: chosen[i] === q.correct })),
    };
  }

  async attempts(id: string) {
    await this.get(id);
    return this.store.attempts(id);
  }
}

function examConfig(value: unknown): ExamConfig {
  const e = (value ?? {}) as Record<string, unknown>;
  const enabled = e.enabled === true;
  const task = text(e.task ?? '', 'exam task', 2000, enabled);
  const points = list(e.points, 'exam points', 20).map((p, i) => text(p, `exam point ${i + 1}`, 300, true));
  const passMark = e.passMark === undefined ? 70 : Number(e.passMark);
  if (!Number.isInteger(passMark) || passMark < 1 || passMark > 100) throw new BadRequestException('The exam pass mark must be a whole number from 1 to 100.');
  const language = typeof e.language === 'string' && ['en', 'bn'].includes(e.language) ? e.language : undefined;
  return { enabled, task, points, passMark, showResults: e.showResults !== false, language };
}

function text(value: unknown, what: string, max: number, required = false): string {
  if (typeof value !== 'string') {
    if (required) throw new BadRequestException(`Fill in the ${what}.`);
    return '';
  }
  const v = value.replace(/\r\n/g, '\n').trim();
  if (required && !v) throw new BadRequestException(`Fill in the ${what}.`);
  if (v.length > max) throw new BadRequestException(`The ${what} can be at most ${max} characters.`);
  return v;
}

function list(value: unknown, what: string, max: number): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new BadRequestException(`The ${what} must be a list.`);
  if (value.length > max) throw new BadRequestException(`There can be at most ${max} ${what}.`);
  return value;
}

/** Accepts a YouTube link (watch, youtu.be, shorts, embed) or a bare video id. */
export function youtubeId(value: unknown, lesson: number): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const v = value.trim();
  if (/^[\w-]{11}$/.test(v)) return v;
  const m = /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/i.exec(v);
  if (!m) throw new BadRequestException(`Lesson ${lesson}: this does not look like a YouTube link.`);
  return m[1];
}

async function removeFile(file: string) {
  await unlink(join(LESSON_DIR, basename(file))).catch(() => undefined);
}
