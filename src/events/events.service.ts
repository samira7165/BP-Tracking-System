import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Bp } from '../bps/bp.types';
import { DatabaseService, Row } from '../database/database.service';

/** assigned: not begun; the BP sets the other two */
export type TaskStatus = 'assigned' | 'started' | 'done';

const EVENT_COLUMNS = "e.id, e.title, e.place, e.description, DATE_FORMAT(e.starts_on, '%Y-%m-%d') AS starts_on, DATE_FORMAT(e.ends_on, '%Y-%m-%d') AS ends_on";
const MAX_PEOPLE = 500;

/** Events brand promoters work on: each assigned BP has one task and says how far it is. */
@Injectable()
export class EventsService {
  constructor(private readonly db: DatabaseService) {}

  // ---------- admin ----------
  async list() {
    const rows = await this.db.query(
      `SELECT ${EVENT_COLUMNS}, COUNT(t.id) AS people, COALESCE(SUM(t.status = 'started'), 0) AS started, COALESCE(SUM(t.status = 'done'), 0) AS done
       FROM events e LEFT JOIN event_tasks t ON t.event_id = e.id
       GROUP BY e.id, e.title, e.place, e.description, e.starts_on, e.ends_on ORDER BY e.starts_on DESC, e.id LIMIT 1000`,
    );
    return rows.map((r) => ({ ...toEvent(r), people: Number(r.people), started: Number(r.started), done: Number(r.done) }));
  }

  async get(id: string) {
    const [row] = await this.db.query(`SELECT ${EVENT_COLUMNS} FROM events e WHERE e.id = ?`, [id]);
    if (!row) throw new NotFoundException('This event does not exist (any more).');
    const tasks = await this.db.query(
      `SELECT t.*, b.name, b.phone, b.division, b.district, b.status AS account FROM event_tasks t JOIN bps b ON b.id = t.bp_id WHERE t.event_id = ? ORDER BY b.name, t.id`,
      [id],
    );
    return {
      ...toEvent(row),
      tasks: tasks.map((t) => ({ ...toTask(t), bpId: t.bp_id as string, bpName: t.name as string, phone: t.phone as string, division: t.division as string, district: t.district as string, blocked: t.account !== 'approved' })),
    };
  }

  /** Saves the event and who is on it. People who stay keep their progress. */
  async save(id: string | undefined, body: Record<string, unknown>) {
    if (id) await this.get(id);
    const startsOn = day(body.startsOn, 'start');
    const endsOn = body.endsOn ? day(body.endsOn, 'end') : startsOn;
    if (endsOn < startsOn) throw new BadRequestException('The event cannot end before it starts.');
    const event = { title: text(body.title, 'title', 200, true), place: text(body.place, 'place', 300), description: text(body.description, 'description', 5000), starts_on: startsOn, ends_on: endsOn };
    if (body.tasks !== undefined && !Array.isArray(body.tasks)) throw new BadRequestException('The people must be a list.');
    const people = ((body.tasks as Row[]) ?? []).map((t) => ({ bpId: String(t?.bpId ?? ''), task: text(t?.task, 'task of every brand promoter', 2000, true) }));
    if (people.length > MAX_PEOPLE) throw new BadRequestException(`An event can have at most ${MAX_PEOPLE} brand promoters.`);
    if (new Set(people.map((p) => p.bpId)).size !== people.length) throw new BadRequestException('A brand promoter is on the list twice.');

    const eventId = id ?? randomUUID();
    await this.db.transaction(async (q) => {
      if (id) await q('UPDATE events SET ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [event, id]);
      else await q('INSERT INTO events SET ?', [{ id: eventId, ...event }]);
      if (body.tasks === undefined) return;
      const old = new Map((await q('SELECT id, bp_id, task FROM event_tasks WHERE event_id = ? FOR UPDATE', [eventId])).map((r) => [r.bp_id as string, r]));
      const added = people.filter((p) => !old.has(p.bpId));
      if (added.length) {
        const found = await q("SELECT id FROM bps WHERE status = 'approved' AND id IN (?)", [added.map((p) => p.bpId)]);
        if (found.length !== added.length) throw new BadRequestException('Only approved brand promoters can be put on an event. Reload the page and try again.');
      }
      const gone = [...old.values()].filter((r) => !people.some((p) => p.bpId === r.bp_id)).map((r) => r.id as string);
      if (gone.length) await q('DELETE FROM event_tasks WHERE id IN (?)', [gone]);
      for (const p of people) {
        const before = old.get(p.bpId);
        if (!before) await q('INSERT INTO event_tasks SET ?', [{ id: randomUUID(), event_id: eventId, bp_id: p.bpId, task: p.task, status: 'assigned' }]);
        else if (before.task !== p.task) await q('UPDATE event_tasks SET task = ? WHERE id = ?', [p.task, before.id]);
      }
    });
    return this.get(eventId);
  }

  async remove(id: string) {
    await this.get(id);
    await this.db.query('DELETE FROM events WHERE id = ?', [id]); // its tasks go with it
  }

  // ---------- brand promoters ----------
  /** Only the events this BP is on, with their own task. */
  async mine(bp: Bp) {
    const rows = await this.db.query(
      `SELECT ${EVENT_COLUMNS}, t.task, t.status, t.note, t.started_at, t.done_at FROM event_tasks t JOIN events e ON e.id = t.event_id WHERE t.bp_id = ? ORDER BY e.starts_on, e.id LIMIT 1000`,
      [bp.id],
    );
    return rows.map((r) => ({ ...toEvent(r), task: toTask(r) }));
  }

  /** The BP starts the task or says it is done, with a note if they like. Going back from done to started is allowed: people press wrong. */
  async setStatus(eventId: string, bp: Bp, body: Record<string, unknown>) {
    const status = body.status;
    if (status !== 'started' && status !== 'done') throw new BadRequestException('Choose started or done.');
    const [task] = await this.db.query('SELECT id, note FROM event_tasks WHERE event_id = ? AND bp_id = ?', [eventId, bp.id]);
    if (!task) throw new NotFoundException('You are not on this event (any more).');
    const note = body.note === undefined ? task.note : text(body.note, 'note', 1000) || null;
    await this.db.query(
      `UPDATE event_tasks SET status = ?, note = ?, started_at = COALESCE(started_at, CURRENT_TIMESTAMP(3)), done_at = ${status === 'done' ? 'CURRENT_TIMESTAMP(3)' : 'NULL'} WHERE id = ?`,
      [status, note, task.id],
    );
    return (await this.mine(bp)).find((e) => e.id === eventId);
  }
}

const toEvent = (r: Row) => ({ id: r.id as string, title: r.title as string, place: (r.place ?? '') as string, description: (r.description ?? '') as string, startsOn: r.starts_on as string, endsOn: r.ends_on as string });

const toTask = (r: Row) => ({
  task: r.task as string,
  status: r.status as TaskStatus,
  note: (r.note ?? undefined) as string | undefined,
  startedAt: r.started_at?.toISOString() as string | undefined,
  doneAt: r.done_at?.toISOString() as string | undefined,
});

function text(value: unknown, what: string, max: number, required = false): string {
  const v = typeof value === 'string' ? value.trim() : '';
  if (required && !v) throw new BadRequestException(`Fill in the ${what}.`);
  if (v.length > max) throw new BadRequestException(`The ${what} can be at most ${max} characters.`);
  return v;
}

/** "2026-12-31", and a day that exists. */
function day(value: unknown, what: string): string {
  const v = String(value ?? '');
  const date = /^(20\d\d)-\d\d-\d\d$/.test(v) ? new Date(`${v}T00:00:00Z`) : undefined;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== v) throw new BadRequestException(`Choose the ${what} date.`);
  return v;
}
