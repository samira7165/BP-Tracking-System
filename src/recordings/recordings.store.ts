import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { RecordingSummary, recordingToRow, rowToRecording, rowToSummary } from './recording.row';
import { Recording } from './recording.types';

@Injectable()
export class RecordingsStore {
  constructor(private readonly db: DatabaseService) {}

  /** Newest first, without the long texts; of one event or one BP if asked. */
  async list(filter: { eventId?: string; bpId?: string } = {}): Promise<RecordingSummary[]> {
    const where = [filter.eventId && 'r.event_id = ?', filter.bpId && 'r.bp_id = ?'].filter(Boolean).join(' AND ');
    const rows = await this.db.query(
      `SELECT r.id, r.script_title, r.bp_name, r.event_id, r.purpose, e.title AS event_title, r.duration_sec, r.created_at, r.status, r.verdict, r.overall_score, r.appearance_score, r.keywords_said, r.keywords_total, r.error, r.needs_retake, r.media
       FROM recordings r LEFT JOIN events e ON e.id = r.event_id ${where && `WHERE ${where}`} ORDER BY r.created_at DESC, r.id`,
      [filter.eventId, filter.bpId].filter(Boolean),
    );
    return rows.map(rowToSummary);
  }

  async get(id: string): Promise<Recording | undefined> {
    const [row] = await this.db.query('SELECT r.*, e.title AS event_title FROM recordings r LEFT JOIN events e ON e.id = r.event_id WHERE r.id = ?', [id]);
    return row && rowToRecording(row);
  }

  async isOnEvent(bpId: string, eventId: string): Promise<boolean> {
    return (await this.db.query('SELECT 1 FROM event_tasks WHERE event_id = ? AND bp_id = ?', [eventId, bpId])).length > 0;
  }

  /** Waiting or interrupted, in the order they joined the line. */
  unfinished(): Promise<{ id: string; attempts: number }[]> {
    return this.db.query(`SELECT id, attempts FROM recordings WHERE status NOT IN ('done', 'failed') ORDER BY COALESCE(queued_at, created_at), id`);
  }

  async insert(rec: Recording) {
    await this.db.query('INSERT INTO recordings SET ?', [
      { ...recordingToRow(rec), id: rec.id, created_at: new Date(rec.createdAt), updated_at: new Date(rec.updatedAt) },
    ]);
  }

  async update(id: string, patch: Partial<Recording>) {
    await this.db.query('UPDATE recordings SET ? WHERE id = ?', [{ ...recordingToRow(patch), updated_at: new Date() }, id]);
  }

  async remove(id: string) {
    await this.db.query('DELETE FROM recordings WHERE id = ?', [id]);
  }
}
