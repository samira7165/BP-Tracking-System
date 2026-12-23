import { Injectable } from '@nestjs/common';
import { basename } from 'path';
import { DatabaseService, Row } from '../database/database.service';
import { audienceFromRow, CourseAudience } from '../courses/course-audience';
import { Test, TestAnswer, TestSubmission } from './test.types';

const num = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));
const iso = (v: Date | null | undefined) => (v ? v.toISOString() : undefined);

/** All SQL for standalone exams, their attempts and answers. */
@Injectable()
export class TestsStore {
  constructor(private readonly db: DatabaseService) {}

  // ---------- exams ----------
  async listTests(activeOnly = false): Promise<Test[]> {
    const rows = await this.db.query(`SELECT * FROM tests WHERE practice_for IS NULL ${activeOnly ? 'AND active = 1' : ''} ORDER BY created_at DESC, id`);
    return rows.map(toTest);
  }

  async getTest(id: string): Promise<Test | undefined> {
    const [row] = await this.db.query('SELECT * FROM tests WHERE id = ?', [id]);
    return row && toTest(row);
  }

  async saveTest(t: Test, isNew: boolean) {
    const row = {
      title: t.title,
      description: t.description,
      active: t.active ? 1 : 0,
      pass_mark: t.passMark,
      max_attempts: t.maxAttempts,
      course_id: t.courseId ?? null,
      lesson_id: t.lessonId ?? null,
      course_final: t.courseFinal ? 1 : 0,
      practice_for: t.practiceFor ?? null,
      study_text: t.studyText || null,
      study_file: t.studyFile?.file ?? null,
      study_file_name: t.studyFile?.name ?? null,
      show_results: t.showResults,
      questions: JSON.stringify(t.questions),
      updated_at: new Date(t.updatedAt),
    };
    if (isNew) await this.db.query('INSERT INTO tests SET ?', [{ ...row, id: t.id, created_at: new Date(t.createdAt) }]);
    else await this.db.query('UPDATE tests SET ? WHERE id = ?', [row, t.id]);
  }

  /** Titles of courses and their lessons, to say which lesson a test belongs to. */
  async courseOutlines(): Promise<Map<string, { title: string; active: boolean; audience?: CourseAudience; lessons: { id: string; title: string }[] }>> {
    const rows = await this.db.query('SELECT id, title, active, audience, lessons FROM courses');
    return new Map(rows.map((r) => [r.id as string, { title: r.title as string, active: !!r.active, audience: audienceFromRow(r.audience), lessons: (JSON.parse(r.lessons || '[]') as { id: string; title: string }[]).map(({ id, title }) => ({ id, title })) }]));
  }

  /** A shown course with everything there is to read in it, for the AI to make practice questions with. */
  async courseMaterial(id: string): Promise<{ id: string; title: string; lessonCount: number; text: string; audience?: CourseAudience; practiceLimit?: number } | undefined> {
    const [[course], scripts] = await Promise.all([
      this.db.query('SELECT id, title, description, audience, practice_limit, lessons FROM courses WHERE id = ? AND active = 1', [id]),
      this.db.query('SELECT lesson_id, study_text FROM tests WHERE course_id = ? AND active = 1 AND practice_for IS NULL AND study_text IS NOT NULL', [id]),
    ]);
    if (!course) return undefined;
    const lessons = JSON.parse(course.lessons || '[]') as { id: string; title: string; body?: string }[];
    const text = [
      `# ${course.title}\n${course.description ?? ''}`,
      ...lessons.map((l) => [`## ${l.title}`, l.body ?? '', ...scripts.filter((s) => s.lesson_id === l.id).map((s) => s.study_text as string)].join('\n')),
    ].map((t) => t.trim()).join('\n\n');
    return { id: course.id as string, title: course.title as string, lessonCount: lessons.length, text, audience: audienceFromRow(course.audience), practiceLimit: course.practice_limit ?? undefined };
  }

  /** One BP's practice exams in a course, newest first, with how they went. */
  async practicesOf(bpId: string, courseId: string) {
    const [tests, attempts] = await Promise.all([this.db.query('SELECT * FROM tests WHERE practice_for = ? AND course_id = ? ORDER BY created_at DESC, id', [bpId, courseId]), this.attemptsOfBp(bpId)]);
    return tests.map(toTest).map((t) => {
      const last = attempts.filter((a) => a.testId === t.id).at(-1);
      return { id: t.id, title: t.title, createdAt: t.createdAt, types: [...new Set(t.questions.map((q) => q.type))], prompts: t.questions.map((q) => q.prompt), lastId: last?.id, lastStatus: last?.status, percent: last?.percent };
    });
  }

  /** One BP's attempts at any exam, oldest first. */
  async attemptsOfBp(bpId: string) {
    const rows = await this.db.query('SELECT id, test_id, status, percent, passed FROM test_submissions WHERE bp_id = ? ORDER BY attempt_no, id', [bpId]);
    return rows.map((r) => ({ id: r.id as string, testId: r.test_id as string, status: r.status as string, percent: num(r.percent), passed: !!r.passed }));
  }

  async removeTest(id: string) {
    await this.db.query('DELETE FROM tests WHERE id = ?', [id]);
  }

  /** Video files of every answer to an exam, so they can be deleted with it. */
  videoFilesOfTest(testId: string): Promise<{ id: string; file: string }[]> {
    return this.db.query(
      'SELECT a.id, a.video_file AS file FROM test_answers a JOIN test_submissions s ON s.id = a.submission_id WHERE s.test_id = ? AND a.video_file IS NOT NULL',
      [testId],
    );
  }

  async attemptCounts(): Promise<Map<string, number>> {
    const rows = await this.db.query('SELECT test_id, COUNT(*) AS n FROM test_submissions GROUP BY test_id');
    return new Map(rows.map((r) => [r.test_id as string, Number(r.n)]));
  }

  // ---------- attempts ----------
  async attemptsOf(testId: string, bpKey: string): Promise<{ id: string; status: string; attemptNo: number }[]> {
    const rows = await this.db.query('SELECT id, status, attempt_no FROM test_submissions WHERE test_id = ? AND bp_key = ? ORDER BY attempt_no', [testId, bpKey]);
    return rows.map((r) => ({ id: r.id, status: r.status, attemptNo: r.attempt_no }));
  }

  /** The attempt and an empty answer per question, together or not at all. */
  async createSubmission(s: TestSubmission, bpKey: string, answers: TestAnswer[]) {
    await this.db.transaction(async (q) => {
      await q('INSERT INTO test_submissions SET ?', [
        {
          id: s.id,
          test_id: s.testId,
          test_title: s.testTitle,
          bp_name: s.bpName,
          bp_key: bpKey,
          bp_id: s.bpId ?? null,
          practice: s.practice ? 1 : 0,
          division: s.division,
          district: s.district,
          attempt_no: s.attemptNo,
          status: s.status,
          pass_mark: s.passMark,
          total_marks: 0,
          max_marks: s.maxMarks,
          questions: JSON.stringify(s.questions),
          created_at: new Date(s.createdAt),
          updated_at: new Date(s.createdAt),
        },
      ]);
      for (const a of answers) {
        await q('INSERT INTO test_answers SET ?', [{ id: a.id, submission_id: s.id, question_id: a.questionId, type: a.type, status: a.status, max_marks: a.maxMarks }]);
      }
    });
  }

  async getSubmission(id: string): Promise<TestSubmission | undefined> {
    const [row] = await this.db.query('SELECT * FROM test_submissions WHERE id = ?', [id]);
    return row && toSubmission(row);
  }

  /** Whose attempt this is: null when it has no account, undefined when there is no such attempt. */
  async ownerOf(id: string): Promise<string | null | undefined> {
    const [row] = await this.db.query('SELECT bp_id FROM test_submissions WHERE id = ?', [id]);
    return row && (row.bp_id ?? null);
  }

  async setSubmissionStatus(id: string, status: TestSubmission['status'], submitted = false) {
    await this.db.query(`UPDATE test_submissions SET status = ?, ${submitted ? 'submitted_at = CURRENT_TIMESTAMP(3),' : ''} updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`, [status, id]);
  }

  async removeSubmission(id: string) {
    await this.db.query('DELETE FROM test_submissions WHERE id = ?', [id]);
  }

  /** Newest first, without the long texts. */
  async listSubmissions(f: { testId?: string; division?: string; status?: string; search?: string; limit?: number }) {
    const where: string[] = ['practice = 0'];
    const params: unknown[] = [];
    if (f.testId) {
      where.push('test_id = ?');
      params.push(f.testId);
    }
    if (f.division) {
      where.push('division = ?');
      params.push(f.division);
    }
    if (f.status) {
      where.push('status = ?');
      params.push(f.status);
    }
    if (f.search) {
      where.push('bp_name LIKE ?');
      params.push(`%${f.search.replace(/[\\%_]/g, '\\$&')}%`);
    }
    const rows = await this.db.query(
      `SELECT id, test_id, test_title, bp_name, division, district, attempt_no, status, total_marks, max_marks, percent, passed, created_at, submitted_at
       FROM test_submissions ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id LIMIT ?`,
      [...params, Math.min(f.limit || 200, 1000)],
    );
    return rows.map((r) => ({
      id: r.id as string,
      testId: r.test_id as string,
      testTitle: r.test_title as string,
      bpName: r.bp_name as string,
      division: r.division as string,
      district: r.district as string,
      attemptNo: r.attempt_no as number,
      status: r.status as string,
      totalMarks: Number(r.total_marks),
      maxMarks: Number(r.max_marks),
      percent: num(r.percent),
      passed: r.passed === null ? undefined : !!r.passed,
      createdAt: iso(r.created_at)!,
      submittedAt: iso(r.submitted_at),
    }));
  }

  /**
   * Adds up the marks in the database, inside one transaction with the attempt row locked,
   * so two answers finishing at the same moment can never lose each other's marks.
   */
  async recomputeTotals(submissionId: string) {
    await this.db.transaction(async (q) => {
      const [sub] = await q('SELECT status, pass_mark, max_marks FROM test_submissions WHERE id = ? FOR UPDATE', [submissionId]);
      if (!sub || sub.status === 'in_progress') return;
      const [t] = await q(
        `SELECT COALESCE(SUM(COALESCE(override_marks, marks)), 0) AS total,
                SUM(override_marks IS NULL AND status IN ('pending', 'queued', 'processing')) AS waiting,
                SUM(override_marks IS NULL AND status = 'needs_review') AS review
         FROM test_answers WHERE submission_id = ?`,
        [submissionId],
      );
      const total = Math.round(Number(t.total) * 100) / 100;
      const max = Number(sub.max_marks);
      const percent = max > 0 ? Math.round((total / max) * 10000) / 100 : 0;
      const status = Number(t.waiting) > 0 ? 'grading' : Number(t.review) > 0 ? 'needs_review' : 'done';
      await q('UPDATE test_submissions SET total_marks = ?, percent = ?, passed = ?, status = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [
        total,
        status === 'done' ? percent : null,
        status === 'done' ? (percent >= Number(sub.pass_mark) ? 1 : 0) : null,
        status,
        submissionId,
      ]);
    });
  }

  // ---------- answers ----------
  async answersOf(submissionId: string): Promise<TestAnswer[]> {
    const rows = await this.db.query('SELECT * FROM test_answers WHERE submission_id = ?', [submissionId]);
    return rows.map(toAnswer);
  }

  async getAnswer(id: string): Promise<TestAnswer | undefined> {
    const [row] = await this.db.query('SELECT * FROM test_answers WHERE id = ?', [id]);
    return row && toAnswer(row);
  }

  async getAnswerFor(submissionId: string, questionId: string): Promise<TestAnswer | undefined> {
    const [row] = await this.db.query('SELECT * FROM test_answers WHERE submission_id = ? AND question_id = ?', [submissionId, questionId]);
    return row && toAnswer(row);
  }

  async updateAnswer(id: string, patch: Partial<TestAnswer> & { queuedAt?: Date }) {
    const row: Row = {};
    if ('status' in patch) row.status = patch.status;
    if ('choice' in patch) row.choice = patch.choice ?? null;
    if ('text' in patch) row.answer_text = patch.text ?? null;
    if ('video' in patch) {
      row.video_file = patch.video?.file ?? null;
      row.video_mime = patch.video?.mime ?? null;
      row.video_size = patch.video?.size ?? null;
    }
    if ('camera' in patch) row.camera_checks = patch.camera ? JSON.stringify(patch.camera) : null;
    if ('transcript' in patch) row.transcript = patch.transcript ?? null;
    if ('evaluation' in patch) {
      const e = patch.evaluation;
      row.evaluation = e ? JSON.stringify(e) : null;
      row.skill_accuracy = e?.skills?.accuracy ?? null;
      row.skill_vocabulary = e?.skills?.vocabulary ?? null;
      row.skill_style = e?.skills?.talkingStyle ?? null;
      row.skill_presentation = e?.skills?.presentation ?? null;
    }
    if ('marks' in patch) row.marks = patch.marks ?? null;
    if ('override' in patch) {
      row.override_marks = patch.override?.marks ?? null;
      row.override_info = patch.override ? JSON.stringify(patch.override) : null;
    }
    if ('error' in patch) row.error = patch.error ?? null;
    if ('jobAttempts' in patch) row.job_attempts = patch.jobAttempts;
    if ('queuedAt' in patch) row.queued_at = patch.queuedAt ?? null;
    row.updated_at = new Date();
    await this.db.query('UPDATE test_answers SET ? WHERE id = ?', [row, id]);
  }

  unfinishedAnswers(): Promise<{ id: string; jobAttempts: number }[]> {
    return this.db.query("SELECT id, job_attempts AS jobAttempts FROM test_answers WHERE status IN ('queued', 'processing') ORDER BY queued_at, id");
  }

  /** Answers a trainer has to look at, oldest first. */
  async reviewQueue() {
    const rows = await this.db.query(
      `SELECT a.id, a.submission_id, a.question_id, a.type, a.error, a.updated_at, s.test_title, s.bp_name, s.division, s.district
       FROM test_answers a JOIN test_submissions s ON s.id = a.submission_id
       WHERE s.practice = 0 AND a.status = 'needs_review' AND a.override_marks IS NULL ORDER BY a.updated_at, a.id LIMIT 500`,
    );
    return rows.map((r) => ({
      id: r.id as string,
      submissionId: r.submission_id as string,
      questionId: r.question_id as string,
      type: r.type as string,
      error: r.error ?? undefined,
      testTitle: r.test_title as string,
      bpName: r.bp_name as string,
      division: r.division as string,
      district: r.district as string,
      updatedAt: iso(r.updated_at)!,
    }));
  }

  // ---------- dashboard ----------
  /** Finished attempts, oldest first, for the numbers on the dashboard. */
  doneSubmissions(f: { testId?: string; division?: string }) {
    const where = ["status = 'done'", 'practice = 0'];
    const params: unknown[] = [];
    if (f.testId) {
      where.push('test_id = ?');
      params.push(f.testId);
    }
    if (f.division) {
      where.push('division = ?');
      params.push(f.division);
    }
    return this.db.query(
      `SELECT id, test_id, test_title, bp_key, bp_name, division, district, attempt_no, percent, passed, pass_mark, submitted_at, created_at
       FROM test_submissions WHERE ${where.join(' AND ')} ORDER BY created_at, id LIMIT 20000`,
      params,
    );
  }

  statusCounts(f: { testId?: string; division?: string }) {
    const where: string[] = ['practice = 0'];
    const params: unknown[] = [];
    if (f.testId) {
      where.push('test_id = ?');
      params.push(f.testId);
    }
    if (f.division) {
      where.push('division = ?');
      params.push(f.division);
    }
    return this.db.query(`SELECT status, COUNT(*) AS n FROM test_submissions ${where.length ? `WHERE ${where.join(' AND ')}` : ''} GROUP BY status`, params);
  }

  skillsByDivision(f: { testId?: string; division?: string }) {
    // A question that checks one thing only fills that skill; AVG skips the empty ones
    const where = ['s.practice = 0', "a.type = 'video'", "a.status = 'done'", 'COALESCE(a.skill_accuracy, a.skill_vocabulary, a.skill_style, a.skill_presentation) IS NOT NULL'];
    const params: unknown[] = [];
    if (f.testId) {
      where.push('s.test_id = ?');
      params.push(f.testId);
    }
    if (f.division) {
      where.push('s.division = ?');
      params.push(f.division);
    }
    return this.db.query(
      `SELECT s.division, COUNT(*) AS answers, AVG(a.skill_accuracy) AS accuracy, AVG(a.skill_vocabulary) AS vocabulary,
              AVG(a.skill_style) AS talkingStyle, AVG(a.skill_presentation) AS presentation
       FROM test_answers a JOIN test_submissions s ON s.id = a.submission_id
       WHERE ${where.join(' AND ')} GROUP BY s.division ORDER BY s.division`,
      params,
    );
  }

  recentActivity(f: { testId?: string; division?: string }) {
    const where: string[] = ['practice = 0'];
    const params: unknown[] = [];
    if (f.testId) {
      where.push('test_id = ?');
      params.push(f.testId);
    }
    if (f.division) {
      where.push('division = ?');
      params.push(f.division);
    }
    return this.db.query(
      `SELECT id, test_title, bp_name, division, district, status, percent, passed, created_at, submitted_at, updated_at
       FROM test_submissions ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC, id LIMIT 20`,
      params,
    );
  }
}

const toTest = (r: Row): Test => ({
  id: r.id,
  title: r.title,
  description: r.description ?? '',
  active: !!r.active,
  passMark: r.pass_mark,
  maxAttempts: r.max_attempts,
  courseId: r.course_id ?? undefined,
  lessonId: r.lesson_id ?? undefined,
  courseFinal: r.course_final ? true : undefined,
  practiceFor: r.practice_for ?? undefined,
  studyText: r.study_text ?? undefined,
  studyFile: r.study_file ? { file: basename(r.study_file), name: r.study_file_name ?? 'Script.pdf' } : undefined,
  showResults: r.show_results,
  questions: JSON.parse(r.questions),
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
});

const toSubmission = (r: Row): TestSubmission => ({
  id: r.id,
  testId: r.test_id,
  testTitle: r.test_title,
  bpName: r.bp_name,
  bpId: r.bp_id ?? undefined,
  practice: !!r.practice,
  division: r.division,
  district: r.district,
  attemptNo: r.attempt_no,
  status: r.status,
  passMark: r.pass_mark,
  totalMarks: Number(r.total_marks),
  maxMarks: Number(r.max_marks),
  percent: num(r.percent),
  passed: r.passed === null ? undefined : !!r.passed,
  questions: JSON.parse(r.questions),
  createdAt: iso(r.created_at)!,
  submittedAt: iso(r.submitted_at),
});

const toAnswer = (r: Row): TestAnswer => ({
  id: r.id,
  submissionId: r.submission_id,
  questionId: r.question_id,
  type: r.type,
  maxMarks: Number(r.max_marks),
  status: r.status,
  choice: num(r.choice),
  text: r.answer_text ?? undefined,
  // Only a file name: a path typed into the database must not reach outside the folder
  video: r.video_file ? { file: basename(r.video_file), mime: r.video_mime, size: Number(r.video_size) } : undefined,
  camera: r.camera_checks ? JSON.parse(r.camera_checks) : undefined,
  transcript: r.transcript ?? undefined,
  evaluation: r.evaluation ? JSON.parse(r.evaluation) : undefined,
  marks: num(r.marks),
  override: r.override_info ? JSON.parse(r.override_info) : undefined,
  error: r.error ?? undefined,
  jobAttempts: r.job_attempts,
});
