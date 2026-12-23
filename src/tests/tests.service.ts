import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { unlink, writeFile } from 'fs/promises';
import { basename, join } from 'path';
import { ANSWER_DIR, STUDY_DIR } from '../common/paths';
import { Bp } from '../bps/bp.types';
import { FRAME_COUNT, GradingService, framePath } from './grading.service';
import { readSource } from '../common/read-source';
import { canSee } from '../courses/course-audience';
import { isDistrictOf } from './regions';
import { CameraChecks, QuestionType, ShowResults, Test, TestAnswer, TestQuestion, TestSubmission, VIDEO_CHECKS, VideoCheck } from './test.types';
import { TestsStore } from './tests.store';

const MAX_QUESTIONS = 50;
const MAX_TEXT = 20000;
/** The script brand promoters read */
const MAX_STUDY = 50000;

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
    const [tests, counts, courses] = await Promise.all([this.store.listTests(), this.store.attemptCounts(), this.store.courseOutlines()]);
    return tests.map((t) => {
      const course = courses.get(t.courseId ?? '');
      return { ...summary(t), attempts: counts.get(t.id) ?? 0, courseTitle: course?.title, lessonTitle: course?.lessons.find((l) => l.id === t.lessonId)?.title };
    });
  }

  async getTest(id: string) {
    const t = await this.store.getTest(id);
    if (!t) throw new NotFoundException('This exam does not exist (any more).');
    return t;
  }

  async saveTest(id: string | undefined, body: Record<string, unknown>) {
    const existing = id ? await this.getTest(id) : undefined;
    const now = new Date().toISOString();
    const studyText = body.studyText === undefined ? existing?.studyText : str(body.studyText, MAX_STUDY, 'Reference script');
    const lessonId = typeof body.lessonId === 'string' && body.lessonId ? body.lessonId : undefined;
    // A lesson deleted later must not stop the admin from saving its test
    if (lessonId && lessonId !== existing?.lessonId && !(await this.store.courseOutlines()).get(String(body.courseId))?.lessons.some((l) => l.id === lessonId)) {
      throw new BadRequestException('Save the course first: this lesson does not exist yet.');
    }
    const courseId = typeof body.courseId === 'string' && body.courseId ? body.courseId : undefined;
    // The final exam of a course: stays one once made; one per course
    const courseFinal = existing ? !!existing.courseFinal : body.courseFinal === true;
    if (courseFinal) {
      if (!courseId || lessonId) throw new BadRequestException('A course exam belongs to a course, not to a lesson.');
      if (!(await this.store.courseOutlines()).get(courseId)) throw new BadRequestException('The linked course does not exist (any more).');
      const other = (await this.store.listTests(false)).find((t) => t.courseFinal && t.courseId === courseId && t.id !== existing?.id);
      if (other) throw new BadRequestException('This course has a course exam already. Open it from the course.');
    }
    const test: Test = {
      id: existing?.id ?? randomUUID(),
      title: str(body.title, 200, 'Title', true),
      description: str(body.description, 5000, 'Description'),
      active: body.active === true,
      passMark: int(body.passMark, 0, 100, 'Pass mark', 60),
      maxAttempts: int(body.maxAttempts, 0, 100, 'Attempts allowed', 0),
      courseId,
      lessonId,
      courseFinal: courseFinal || undefined,
      practiceFor: existing?.practiceFor,
      studyText,
      studyFile: existing?.studyFile, // only changed by the upload
      showResults: (['none', 'score', 'full'] as ShowResults[]).includes(body.showResults as ShowResults) ? (body.showResults as ShowResults) : 'full',
      questions: validateQuestions(body.questions, !!studyText),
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
    const test = await this.getTest(id);
    const files = await this.store.videoFilesOfTest(id);
    await this.store.removeTest(id); // attempts and answers go with it
    for (const f of files) await removeAnswerFiles(f.id, f.file, this.grading);
    if (test.studyFile) await removeStudy(test.studyFile.file);
  }

  /** The reference script brand promoters read. Word and text files become text (easy to read on a phone); a PDF is kept as it is. */
  async setStudyFile(id: string, file: Express.Multer.File) {
    const test = await this.getTest(id);
    const source = readSource(file, 10);
    if (source.kind === 'pdf') {
      const name = `${randomUUID()}.pdf`;
      await writeFile(join(STUDY_DIR, name), file.buffer);
      const old = test.studyFile;
      // Multer reads file names as latin1; browsers send them as UTF-8
      test.studyFile = { file: name, name: Buffer.from(file.originalname || 'Script.pdf', 'latin1').toString('utf8').slice(0, 200) };
      await this.store.saveTest(test, false);
      if (old) await removeStudy(old.file);
    } else {
      if (source.cut || source.text.length > MAX_STUDY) throw new BadRequestException(`This script is too long. The limit is ${MAX_STUDY} characters. Upload it as a PDF instead.`);
      test.studyText = source.text.trim();
      await this.store.saveTest(test, false);
    }
    return test;
  }

  async removeStudyFile(id: string) {
    const test = await this.getTest(id);
    const old = test.studyFile;
    test.studyFile = undefined;
    await this.store.saveTest(test, false);
    if (old) await removeStudy(old.file);
    return test;
  }

  async studyFilePath(id: string, onlyOpen: boolean, bp?: Bp) {
    const test = onlyOpen ? await this.openTest(id, bp) : await this.getTest(id);
    if (!test.studyFile) throw new NotFoundException('This test has no script file.');
    return { path: join(STUDY_DIR, test.studyFile.file), mime: 'application/pdf' };
  }

  // ---------- brand promoters ----------
  /** The open exams; or, with a course, the open tests of its lessons and how this BP did in them. */
  async activeTests(courseId?: string, bp?: Bp) {
    const tests = await this.store.listTests(true);
    const [courses, attempts] = await Promise.all([courseId ? this.store.courseOutlines() : undefined, this.store.attemptsOfBp(bp?.id ?? '')]);
    const withMine = (t: (typeof tests)[number]) => {
      const own = attempts.filter((a) => a.testId === t.id);
      const last = own.at(-1);
      // The score is only told when the exam shows it
      const scores = t.showResults === 'none' ? [] : own.filter((a) => a.status === 'done');
      return {
        ...summary(t),
        mine: { attempts: own.length, lastId: last?.id, lastStatus: last?.status, best: scores.length ? Math.max(...scores.map((a) => a.percent ?? 0)) : undefined, passed: scores.some((a) => a.passed) },
      };
    };
    if (!courseId) return tests.filter((t) => !t.lessonId && !t.courseFinal).map(withMine);
    const course = courses?.get(courseId);
    if (!course?.active || !canSee(course.audience, bp)) return [];
    return tests.filter((t) => t.courseId === courseId && (t.courseFinal || course.lessons.some((l) => l.id === t.lessonId))).map(withMine);
  }

  /** One exam before it is started, with the script to read. */
  async forStart(id: string, bp?: Bp) {
    const test = await this.openTest(id, bp);
    return { ...summary(test), script: studyFor(test), practice: !!test.practiceFor };
  }

  /** Open to brand promoters: turned on and, for a lesson's test, still part of a shown course. Practice: only for its owner. */
  private async openTest(id: string, bp?: Bp): Promise<Test> {
    const test = await this.store.getTest(id);
    let open = test?.practiceFor ? test.practiceFor === bp?.id : !!test?.active;
    if (test?.active && (test.lessonId || test.courseFinal)) {
      const course = (await this.store.courseOutlines()).get(test.courseId ?? '');
      open = !!course?.active && canSee(course.audience, bp) && (!!test.courseFinal || course.lessons.some((l) => l.id === test.lessonId));
    }
    if (!test || !open) throw new NotFoundException('This exam is not open (any more).');
    return test;
  }

  /** Starts an attempt, or goes on with the one that was not sent yet. Without an account (admin preview) the name comes from the body. */
  async start(testId: string, body: Record<string, unknown>, bp?: Bp) {
    const test = await this.openTest(testId, bp);
    const from = bp ? { bpName: bp.name, division: bp.division, district: bp.district } : body;
    const bpName = str(from.bpName, 80, 'Your name', true).replace(/\s+/g, ' ');
    const division = str(from.division, 40, 'Division', true);
    const district = str(from.district, 40, 'District', true);
    if (!isDistrictOf(division, district)) throw new BadRequestException('Choose your division and district from the lists.');
    const bpKey = bp ? `bp:${bp.id}` : `${bpName.toLowerCase()}|${district.toLowerCase()}`.slice(0, 100);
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
      bpId: bp?.id,
      practice: !!test.practiceFor,
      division,
      district,
      attemptNo: (attempts.at(-1)?.attemptNo ?? 0) + 1,
      status: 'in_progress',
      passMark: test.passMark,
      totalMarks: 0,
      maxMarks: test.questions.reduce((n, q) => n + q.marks, 0),
      // A script question without its own reference is marked against the script the BP reads
      questions: test.questions.map((q) => ((q.videoCheck === 'script' || q.checkMarks?.script) && !q.referenceScript && test.studyText ? { ...q, referenceScript: test.studyText } : q)),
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

  async saveVideo(id: string, questionId: string, file: Express.Multer.File, checks?: unknown) {
    try {
      const { answer } = await this.openAnswer(id, questionId, 'video');
      await this.store.updateAnswer(answer.id, { video: { file: file.filename, mime: file.mimetype, size: file.size }, camera: cameraChecks(checks) });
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
    let manual = 0;
    for (const a of answers) {
      const q = sub.questions.find((x) => x.id === a.questionId);
      if (!q) continue;
      if (q.type === 'mcq') {
        await this.store.updateAnswer(a.id, { status: 'done', marks: a.choice !== undefined && a.choice === q.correct ? a.maxMarks : 0 });
      } else if ((q.type === 'written' && a.text?.trim()) || (q.type === 'video' && a.video)) {
        if (q.review === 'manual') {
          manual++;
          await this.store.updateAnswer(a.id, { status: 'needs_review' }); // straight to the Review page, no AI
          continue;
        }
        await this.store.updateAnswer(a.id, { status: 'queued', queuedAt: new Date(), jobAttempts: 0 });
        toGrade.push(a.id);
      } else {
        await this.store.updateAnswer(a.id, { status: 'done', marks: 0 });
      }
    }
    await this.store.setSubmissionStatus(id, 'grading', true);
    await this.store.recomputeTotals(id);
    for (const answerId of toGrade) this.grading.queue(answerId);
    this.logger.log(`${sub.bpName} sent "${sub.testTitle}": ${toGrade.length} answer(s) for the AI, ${manual} for a trainer`);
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
      courseId: test?.lessonId || test?.practiceFor || test?.courseFinal ? test.courseId : undefined,
      lessonId: test?.lessonId,
      courseFinal: test?.courseFinal || undefined,
      practice: sub.practice || undefined,
    };
    const questions = sub.questions.map((q) => {
      const a = byQuestion.get(q.id);
      return { id: q.id, type: q.type, prompt: q.prompt, marks: q.marks, videoCheck: q.videoCheck, checks: q.checkMarks ? VIDEO_CHECKS.filter((c) => q.checkMarks?.[c]) : undefined, options: q.type === 'mcq' ? q.options : undefined, choice: a?.choice, text: a?.text, hasVideo: !!a?.video };
    });
    if (sub.status === 'in_progress') return { ...base, questions: questions.map((q, i) => ({ ...q, script: sub.questions[i].showScript ? sub.questions[i].referenceScript : undefined })), script: test && studyFor(test) };
    if (sub.status === 'grading') {
      const waiting = answers.map((a) => this.grading.position(a.id)?.ahead).filter((n): n is number => n !== undefined && n !== null);
      return { ...base, questions, queue: waiting.length ? Math.min(...waiting) : undefined };
    }
    // No trainer looks at practice: the BP can let the AI try again
    if (sub.status === 'needs_review' && sub.practice) return { ...base, questions, unmarked: answers.filter((a) => a.status === 'needs_review').length };
    if (sub.status === 'needs_review' || show === 'none') return { ...base, status: sub.status === 'done' ? 'received' : sub.status, questions };
    const result = { percent: sub.percent, passed: sub.passed, totalMarks: sub.totalMarks, maxMarks: sub.maxMarks };
    if (show === 'score') return { ...base, questions, result };
    return {
      ...base,
      result,
      questions: questions.map((q) => {
        const a = byQuestion.get(q.id);
        const e = a?.evaluation;
        const full = sub.questions.find((x) => x.id === q.id);
        const manual = full?.review === 'manual';
        return {
          ...q,
          awarded: a ? (a.override?.marks ?? a.marks ?? 0) : 0,
          correct: q.type === 'mcq' ? a?.choice !== undefined && a.marks === a.maxMarks : undefined,
          // A trainer who marks by hand writes to the BP; the reason for changing AI marks stays with the admin
          feedback: manual && a?.override ? a.override.reason || undefined : (e?.studentFeedback ?? (sub.practice ? a?.error : undefined)),
          // Practice also shows what a good answer is
          ideal: sub.practice ? (q.type === 'mcq' ? full?.options?.[full.correct ?? 0] : full?.modelAnswer || full?.referenceScript) || undefined : undefined,
          skills: e?.skills,
          checkScores: e?.checkScores,
          keyPoints: e?.keyPoints?.map(({ point, covered }) => ({ point, covered })),
          metrics: e?.metrics && { wordsPerMinute: e.metrics.wordsPerMinute, fillerCount: e.metrics.fillerCount, longPauses: e.metrics.longPauses },
        };
      }),
    };
  }

  /** Practice only: sends the answers the AI could not mark to it once more. */
  async retryPractice(id: string) {
    const sub = await this.store.getSubmission(id);
    if (!sub?.practice) throw new NotFoundException('This practice exam does not exist (any more).');
    const waiting = (await this.store.answersOf(id)).filter((a) => a.status === 'needs_review');
    for (const a of waiting) await this.store.updateAnswer(a.id, { status: 'queued', queuedAt: new Date(), jobAttempts: 0, error: undefined });
    await this.store.recomputeTotals(id);
    for (const a of waiting) this.grading.queue(a.id);
    return this.forLearner(id);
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
    const question = (await this.store.getSubmission(a.submissionId))?.questions.find((q) => q.id === a.questionId);
    const reason = str(body.reason, 1000, 'Reason', question?.review !== 'manual');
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

/** The script to read, as a brand promoter gets it. */
const studyFor = (t: Test) => (t.studyText || t.studyFile ? { text: t.studyText, fileName: t.studyFile?.name, fileUrl: t.studyFile && `/api/tests/${t.id}/script-file` } : undefined);

const removeStudy = (file: string) => unlink(join(STUDY_DIR, basename(file))).catch(() => undefined);

/** The camera counts sent with a video answer, cleaned up; a file without them was uploaded, not recorded here. */
function cameraChecks(raw: unknown): CameraChecks {
  let c: Record<string, unknown> = {};
  try {
    c = typeof raw === 'string' && raw.length < 2000 ? JSON.parse(raw) : {};
  } catch {}
  if (!c || typeof c !== 'object' || c.uploaded === true || !Number.isFinite(Number(c.seconds))) return { uploaded: true, seconds: 0, noFaceSec: 0, twoFacesSec: 0, darkSec: 0, noisySec: 0 };
  const sec = (v: unknown) => Math.max(0, Math.min(36000, Math.round(Number(v) || 0)));
  return { faceChecked: c.faceChecked !== false, seconds: sec(c.seconds), noFaceSec: sec(c.noFaceSec), twoFacesSec: sec(c.twoFacesSec), darkSec: sec(c.darkSec), noisySec: sec(c.noisySec) };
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
    lessonId: t.lessonId,
    courseFinal: t.courseFinal || undefined,
    hasScript: !!(t.studyText || t.studyFile),
    questionCount: t.questions.length,
    totalMarks: t.questions.reduce((n, q) => n + q.marks, 0),
    types,
    updatedAt: t.updatedAt,
  };
}

/** `hasScript`: the test has a script to read, which script questions can be marked against. */
export function validateQuestions(v: unknown, hasScript = false): TestQuestion[] {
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
        if (raw.showScript === true && q.referenceScript) q.showScript = true;
        q.keywords = list(raw.keywords, `${n}: keywords`);
        q.bannedWords = list(raw.bannedWords, `${n}: banned words`);
      }
      if (type === 'video' && raw.videoCheck) {
        if (!VIDEO_CHECKS.includes(raw.videoCheck as VideoCheck)) throw new BadRequestException(`${n}: choose posture, voice or script.`);
        q.videoCheck = raw.videoCheck as VideoCheck;
      }
      // Two or three checks, each with its own marks; one check is saved as videoCheck like before
      if (type === 'video' && raw.checkMarks !== undefined && raw.checkMarks !== null) {
        const cm = raw.checkMarks as Record<string, unknown>;
        if (typeof cm !== 'object' || Array.isArray(cm) || Object.keys(cm).some((k) => !VIDEO_CHECKS.includes(k as VideoCheck))) throw new BadRequestException(`${n}: choose posture, voice or script.`);
        const picked = VIDEO_CHECKS.filter((c) => cm[c] !== undefined);
        const marks = Object.fromEntries(picked.map((c) => [c, int(cm[c], 1, 100, `${n}: marks for ${c}`, 1)])) as Partial<Record<VideoCheck, number>>;
        const total = picked.reduce((s, c) => s + (marks[c] ?? 0), 0);
        if (total > 100) throw new BadRequestException(`${n}: the marks of the checks add up to more than 100.`);
        if (picked.length === 1) {
          q.videoCheck = picked[0];
          q.marks = total;
        } else if (picked.length > 1) {
          delete q.videoCheck;
          q.checkMarks = marks;
          q.marks = total;
        }
      }
      if (raw.review !== undefined && !['ai', 'manual'].includes(raw.review as string)) throw new BadRequestException(`${n}: choose AI or manual review.`);
      if (raw.review === 'manual') q.review = 'manual';
      const scriptChecked = q.checkMarks ? !!q.checkMarks.script : q.videoCheck === 'script';
      const onlyLooks = q.checkMarks ? !q.checkMarks.script : q.videoCheck === 'posture' || q.videoCheck === 'voice';
      const needsReference = q.review !== 'manual' && !onlyLooks && !(scriptChecked && hasScript);
      if (needsReference && !q.keyPoints.length && !(q.modelAnswer || q.referenceScript)) throw new BadRequestException(`${n}: add a ${type === 'written' ? 'model answer' : 'reference script'} or key points, so the AI knows what a good answer is.`);
    }
    return q;
  });
}

async function removeAnswerFiles(id: string, video: string | undefined, grading: GradingService) {
  grading.unqueue(id);
  if (video) await unlink(join(ANSWER_DIR, basename(video))).catch(() => undefined);
  for (let n = 1; n <= FRAME_COUNT; n++) await unlink(framePath(id, n)).catch(() => undefined);
}
