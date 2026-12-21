import { Injectable } from '@nestjs/common';
import { basename } from 'path';
import { DatabaseService, Row } from '../database/database.service';
import { ExamAttempt } from './exam.types';

@Injectable()
export class ExamStore {
  constructor(private readonly db: DatabaseService) {}

  async insert(a: ExamAttempt) {
    await this.db.query('INSERT INTO exam_attempts SET ?', [{ ...toRow(a), id: a.id, created_at: new Date(a.createdAt) }]);
  }

  async update(id: string, patch: Partial<ExamAttempt>) {
    const current = await this.get(id);
    if (!current) return;
    await this.db.query('UPDATE exam_attempts SET ? WHERE id = ?', [toRow({ ...current, ...patch, updatedAt: new Date().toISOString() }), id]);
  }

  async get(id: string): Promise<ExamAttempt | undefined> {
    const [row] = await this.db.query('SELECT * FROM exam_attempts WHERE id = ?', [id]);
    return row && toAttempt(row);
  }

  /** Without the long texts, newest first. */
  async forCourse(courseId: string) {
    const rows = await this.db.query(
      'SELECT id, bp_name, status, score, passed, error, needs_retake, created_at FROM exam_attempts WHERE course_id = ? ORDER BY created_at DESC, id',
      [courseId],
    );
    return rows.map((r) => ({
      id: r.id as string,
      bpName: r.bp_name as string,
      status: r.status as string,
      score: r.score ?? undefined,
      passed: r.passed === null ? undefined : !!r.passed,
      error: r.error ?? undefined,
      needsRetake: !!r.needs_retake,
      createdAt: r.created_at.toISOString() as string,
    }));
  }

  /** Video files of a course's attempts, for deleting with the course. */
  async videoFiles(courseId: string): Promise<{ id: string; file: string }[]> {
    return this.db.query('SELECT id, video_file AS file FROM exam_attempts WHERE course_id = ?', [courseId]);
  }

  unfinished(): Promise<{ id: string; attempts: number }[]> {
    return this.db.query("SELECT id, attempts FROM exam_attempts WHERE status NOT IN ('done', 'failed') ORDER BY queued_at, id");
  }

  async remove(id: string) {
    await this.db.query('DELETE FROM exam_attempts WHERE id = ?', [id]);
  }
}

const toRow = (a: ExamAttempt): Row => ({
  course_id: a.courseId,
  course_title: a.courseTitle,
  bp_name: a.bpName,
  bp_id: a.bpId ?? null,
  status: a.status,
  exam: JSON.stringify(a.exam),
  score: a.report?.score ?? null,
  passed: a.report ? (a.report.passed ? 1 : 0) : null,
  video_file: a.video.file,
  video_mime: a.video.mime,
  video_size: a.video.size,
  transcript: a.transcript ? JSON.stringify(a.transcript) : null,
  report: a.report ? JSON.stringify(a.report) : null,
  error: a.error ?? null,
  needs_retake: a.needsRetake ? 1 : 0,
  attempts: a.attempts,
  queued_at: new Date(a.queuedAt),
  updated_at: new Date(a.updatedAt),
});

const toAttempt = (r: Row): ExamAttempt => ({
  id: r.id,
  courseId: r.course_id,
  courseTitle: r.course_title,
  bpName: r.bp_name,
  bpId: r.bp_id ?? undefined,
  status: r.status,
  exam: JSON.parse(r.exam),
  // Only a file name: a path typed into the database must not reach outside the folder
  video: { file: basename(r.video_file), mime: r.video_mime, size: Number(r.video_size) },
  transcript: r.transcript ? JSON.parse(r.transcript) : undefined,
  report: r.report ? JSON.parse(r.report) : undefined,
  error: r.error ?? undefined,
  needsRetake: !!r.needs_retake,
  attempts: r.attempts,
  queuedAt: r.queued_at.toISOString(),
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});
