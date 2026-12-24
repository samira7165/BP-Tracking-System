import { Injectable } from '@nestjs/common';
import { DatabaseService, Row } from '../database/database.service';
import { Attempt, Course } from './course.types';
import { audienceFromRow } from './course-audience';
import { ExamConfig } from './exam.types';

export const NO_EXAM: ExamConfig = { enabled: false, task: '', points: [], passMark: 70, showResults: true };

@Injectable()
export class CoursesStore {
  constructor(private readonly db: DatabaseService) {}

  /** Newest first. */
  /** Lessons of this course the BP finished. */
  async lessonsRead(bpId: string, courseId: string): Promise<string[]> {
    return (await this.db.query('SELECT lesson_id FROM lesson_reads WHERE bp_id = ? AND course_id = ?', [bpId, courseId])).map((r) => r.lesson_id as string);
  }

  async markRead(bpId: string, courseId: string, lessonId: string) {
    await this.db.query('INSERT IGNORE INTO lesson_reads (bp_id, course_id, lesson_id) VALUES (?, ?, ?)', [bpId, courseId, lessonId]);
  }

  async all(): Promise<Course[]> {
    return (await this.db.query('SELECT * FROM courses ORDER BY created_at DESC, id')).map(toCourse);
  }

  async get(id: string): Promise<Course | undefined> {
    const [row] = await this.db.query('SELECT * FROM courses WHERE id = ?', [id]);
    return row && toCourse(row);
  }

  async insert(c: Course) {
    await this.db.query('INSERT INTO courses SET ?', [{ ...toRow(c), id: c.id, created_at: new Date(c.createdAt) }]);
  }

  async update(c: Course) {
    await this.db.query('UPDATE courses SET ? WHERE id = ?', [toRow(c), c.id]);
  }

  async remove(id: string) {
    await this.db.query('DELETE FROM courses WHERE id = ?', [id]);
  }

  async addAttempt(a: Attempt) {
    await this.db.query('INSERT INTO course_attempts SET ?', [
      {
        id: a.id,
        course_id: a.courseId,
        bp_name: a.bpName,
        bp_id: a.bpId ?? null,
        score: a.score,
        total: a.total,
        percent: a.percent,
        passed: a.passed ? 1 : 0,
        answers: JSON.stringify(a.answers),
        created_at: new Date(a.createdAt),
      },
    ]);
  }

  async attempts(courseId: string): Promise<Attempt[]> {
    const rows = await this.db.query('SELECT * FROM course_attempts WHERE course_id = ? ORDER BY created_at DESC, id', [courseId]);
    return rows.map((r) => ({
      id: r.id,
      courseId: r.course_id,
      bpName: r.bp_name,
      bpId: r.bp_id ?? undefined,
      score: r.score,
      total: r.total,
      percent: r.percent,
      passed: !!r.passed,
      answers: JSON.parse(r.answers),
      createdAt: r.created_at.toISOString(),
    }));
  }

  /** Per course: how many quiz attempts, and how many different BPs passed. */
  async attemptCounts(): Promise<Map<string, { attempts: number; passedBps: number }>> {
    const rows = await this.db.query(
      'SELECT course_id, COUNT(*) attempts, COUNT(DISTINCT CASE WHEN passed = 1 THEN COALESCE(bp_id, LOWER(bp_name)) END) passed_bps FROM course_attempts GROUP BY course_id',
    );
    return new Map(rows.map((r) => [r.course_id, { attempts: Number(r.attempts), passedBps: Number(r.passed_bps) }]));
  }
}

const toRow = (c: Course): Row => ({
  title: c.title,
  description: c.description,
  active: c.active ? 1 : 0,
  audience: c.audience ? JSON.stringify(c.audience) : null,
  pass_mark: c.passMark,
  practice_limit: c.practiceLimit ?? null,
  lessons: JSON.stringify(c.lessons),
  quiz: JSON.stringify(c.quiz),
  exam: JSON.stringify(c.exam),
  updated_at: new Date(c.updatedAt),
});

const toCourse = (row: Row): Course => ({
  id: row.id,
  title: row.title,
  description: row.description ?? '',
  active: !!row.active,
  audience: audienceFromRow(row.audience),
  passMark: row.pass_mark,
  practiceLimit: row.practice_limit ?? undefined,
  lessons: JSON.parse(row.lessons || '[]'),
  quiz: JSON.parse(row.quiz || '[]'),
  exam: { ...NO_EXAM, ...(row.exam ? JSON.parse(row.exam) : {}) },
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});
