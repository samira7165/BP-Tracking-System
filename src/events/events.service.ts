import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { Bp } from '../bps/bp.types';
import { DatabaseService, Row } from '../database/database.service';
import { DEFAULT_PASS_MARK, EARLY_MINUTES, MAX_ACCURACY_HELP_M, Purpose, StepRecording, distanceM, fromMinutes, localNow, testProgress, toMinutes } from './event-test';

/** assigned: not begun; the BP sets the other two */
export type TaskStatus = 'assigned' | 'started' | 'done';

const EVENT_COLUMNS =
  "e.id, e.title, e.place, e.description, DATE_FORMAT(e.starts_on, '%Y-%m-%d') AS starts_on, DATE_FORMAT(e.ends_on, '%Y-%m-%d') AS ends_on, TIME_FORMAT(e.starts_at, '%H:%i') AS starts_at, e.latitude, e.longitude, e.test_script_id, e.live_script_id, e.pass_mark";
const TASK_COLUMNS = 't.task, t.status, t.note, t.started_at, t.done_at, t.checked_in_at, t.check_in_distance_m, t.check_in_accuracy_m';
const MAX_PEOPLE = 500;

/** Events brand promoters work on: each assigned BP has one task and says how far it is. */
@Injectable()
export class EventsService {
  private readonly radiusM: number;
  private readonly timeZone: string;

  constructor(
    private readonly db: DatabaseService,
    config: ConfigService,
  ) {
    this.radiusM = Number(config.get('CHECKIN_RADIUS_M')) || 500;
    this.timeZone = config.get<string>('APP_TIMEZONE')?.trim() || 'Asia/Dhaka';
  }

  // ---------- admin ----------
  async list() {
    const rows = await this.db.query(
      `SELECT ${EVENT_COLUMNS}, COUNT(t.id) AS people, COALESCE(SUM(t.status = 'started'), 0) AS started, COALESCE(SUM(t.status = 'done'), 0) AS done, COUNT(t.checked_in_at) AS checked_in
       FROM events e LEFT JOIN event_tasks t ON t.event_id = e.id
       GROUP BY e.id, e.title, e.place, e.description, e.starts_on, e.ends_on, e.starts_at, e.latitude, e.longitude, e.test_script_id, e.live_script_id, e.pass_mark
       ORDER BY e.starts_on DESC, e.id LIMIT 1000`,
    );
    return rows.map((r) => ({ ...toEvent(r), people: Number(r.people), started: Number(r.started), done: Number(r.done), checkedIn: Number(r.checked_in) }));
  }

  async get(id: string) {
    const [row] = await this.db.query(`SELECT ${EVENT_COLUMNS} FROM events e WHERE e.id = ?`, [id]);
    if (!row) throw new NotFoundException('This event does not exist (any more).');
    const event = toEvent(row);
    const tasks = await this.db.query(
      `SELECT t.*, b.name, b.phone, b.division, b.district, b.status AS account FROM event_tasks t JOIN bps b ON b.id = t.bp_id WHERE t.event_id = ? ORDER BY b.name, t.id`,
      [id],
    );
    const recs = event.testScriptId ? await this.stepRecordings(id) : [];
    return {
      ...event,
      tasks: tasks.map((t) => ({
        ...toTask(t),
        bpId: t.bp_id as string,
        bpName: t.name as string,
        phone: t.phone as string,
        division: t.division as string,
        district: t.district as string,
        blocked: t.account !== 'approved',
        test: event.testScriptId ? this.progressOf(event, t, recs.filter((r) => r.bpId === t.bp_id)) : undefined,
      })),
    };
  }

  /** Saves the event and who is on it. People who stay keep their progress. */
  async save(id: string | undefined, body: Record<string, unknown>) {
    if (id) await this.get(id);
    const startsOn = day(body.startsOn, 'start');
    const endsOn = body.endsOn ? day(body.endsOn, 'end') : startsOn;
    if (endsOn < startsOn) throw new BadRequestException('The event cannot end before it starts.');
    const place = location(body.latitude, body.longitude);
    const testScriptId = text(body.testScriptId, 'test script', 36) || null;
    const liveScriptId = (testScriptId && text(body.liveScriptId, 'live script', 36)) || null;
    const ids = [testScriptId, liveScriptId].filter(Boolean);
    if (ids.length && (await this.db.query('SELECT id FROM scripts WHERE id IN (?)', [ids])).length !== new Set(ids).size) {
      throw new BadRequestException('A script chosen for the event test no longer exists. Choose it again.');
    }
    const event = {
      title: text(body.title, 'title', 200, true),
      place: text(body.place, 'place', 300),
      description: text(body.description, 'description', 5000),
      starts_on: startsOn,
      ends_on: endsOn,
      starts_at: time(body.startsAt),
      latitude: place?.lat ?? null,
      longitude: place?.lng ?? null,
      test_script_id: testScriptId,
      live_script_id: liveScriptId,
      pass_mark: testScriptId ? mark(body.passMark) : null,
    };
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
  /** Only the events this BP is on, with their own task, check-in and test. */
  async mine(bp: Bp) {
    const rows = await this.db.query(
      `SELECT ${EVENT_COLUMNS}, ${TASK_COLUMNS} FROM event_tasks t JOIN events e ON e.id = t.event_id WHERE t.bp_id = ? ORDER BY e.starts_on, e.id LIMIT 1000`,
      [bp.id],
    );
    const withTest = rows.filter((r) => r.test_script_id).map((r) => r.id as string);
    const recs = withTest.length ? await this.stepRecordings(withTest, bp.id) : [];
    const scripts = await this.scriptNames(rows.flatMap((r) => [r.test_script_id, r.live_script_id]).filter(Boolean));
    const today = localNow(this.timeZone);
    return rows.map((r) => {
      const event = toEvent(r);
      const test = event.testScriptId ? this.progressOf(event, r, recs.filter((x) => x.eventId === event.id)) : undefined;
      return {
        ...event,
        task: toTask(r),
        checkIn: this.checkInWindow(event, today),
        test: test && {
          ...test,
          script: scripts.get(event.testScriptId!),
          liveScript: scripts.get(event.liveScriptId || event.testScriptId!),
        },
        // Practise the event's script before and during the event; without one, any script
        practice: { open: today.date <= event.endsOn, script: scripts.get(event.liveScriptId || event.testScriptId || '') },
      };
    });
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

  /**
   * Attendance: the phone's location when the BP is at the event. Only on the event's days, from 30 minutes
   * before the start, and near the place when the admin set one. Once is enough; later presses change nothing.
   */
  async checkIn(eventId: string, bp: Bp, body: Record<string, unknown>) {
    const [row] = await this.db.query(`SELECT ${EVENT_COLUMNS}, t.id AS task_id, t.status, t.checked_in_at FROM event_tasks t JOIN events e ON e.id = t.event_id WHERE t.event_id = ? AND t.bp_id = ?`, [eventId, bp.id]);
    if (!row) throw new NotFoundException('You are not on this event (any more).');
    if (row.checked_in_at) return (await this.mine(bp)).find((e) => e.id === eventId);
    const event = toEvent(row);
    const window = this.checkInWindow(event, localNow(this.timeZone));
    if (!window.open) throw new BadRequestException(window.reason);

    const lat = Number(body.latitude), lng = Number(body.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      throw new BadRequestException('Your location could not be read. Turn on location for this site, then press Check in again.');
    }
    const accuracy = Number.isFinite(Number(body.accuracy)) && Number(body.accuracy) >= 0 ? Math.round(Number(body.accuracy)) : null;
    const distance = event.location ? distanceM(lat, lng, event.location.lat, event.location.lng) : null;
    if (distance !== null && distance - Math.min(accuracy ?? 0, MAX_ACCURACY_HELP_M) > this.radiusM) {
      throw new BadRequestException(`You are about ${km(distance)} from the event place. Check in when you are there (within ${km(this.radiusM)}).`);
    }
    await this.db.query(
      `UPDATE event_tasks SET checked_in_at = CURRENT_TIMESTAMP(3), check_in_lat = ?, check_in_lng = ?, check_in_accuracy_m = ?, check_in_distance_m = ?,
         status = IF(status = 'assigned', 'started', status), started_at = COALESCE(started_at, CURRENT_TIMESTAMP(3))
       WHERE id = ? AND checked_in_at IS NULL`,
      [lat, lng, accuracy, distance, row.task_id],
    );
    return (await this.mine(bp)).find((e) => e.id === eventId);
  }

  /**
   * Before a test recording is saved: is this step open for this BP, and is it the event's script?
   * Throws a message the BP can act on.
   */
  async assertStepOpen(bp: Bp, eventId: string, purpose: Purpose, scriptId: string) {
    const event = (await this.mine(bp)).find((e) => e.id === eventId);
    if (!event) throw new BadRequestException('You are not on this event (any more).');
    if (purpose === 'practice') {
      if (!event.practice.open) throw new BadRequestException('This event is over, so you cannot practise for it any more.');
      const want = event.liveScriptId || event.testScriptId;
      if (want && scriptId !== want) throw new BadRequestException('This is not the script for this event. Open Practise again from the Tasks page.');
      return;
    }
    const test = event.test;
    if (!test) throw new BadRequestException('This event has no test.');
    if (!event.task.checkedInAt) throw new BadRequestException('Check in at the event first, then take the test.');
    const want = purpose === 'readiness' ? event.testScriptId : event.liveScriptId || event.testScriptId;
    if (scriptId !== want) throw new BadRequestException('This is not the script for this step. Open the test again from Exams.');
    if (purpose === 'readiness' && !test.canTest) {
      throw new BadRequestException(test.checking ? 'Your last try is still being checked. Wait for the result.' : test.ready ? 'You are ready already. Record your live presentation now.' : 'You have used all your tries for the readiness test.');
    }
    if (purpose === 'live' && !test.canLive) {
      throw new BadRequestException(test.liveSent ? 'Your live presentation was sent already. Only one counts.' : test.checking ? 'Your readiness test is still being checked. Wait for the result.' : 'Pass the readiness test first.');
    }
  }

  // ---------- helpers ----------
  /** Today and from 30 minutes before the start time, or why not. */
  private checkInWindow(event: ReturnType<typeof toEvent>, now: { date: string; minutes: number }) {
    if (now.date < event.startsOn) return { open: false, reason: `Check-in opens on the day of the event.`, opensAt: event.startsAt ? fromMinutes(Math.max(0, toMinutes(event.startsAt) - EARLY_MINUTES)) : undefined };
    if (now.date > event.endsOn) return { open: false, reason: 'This event is over.' };
    if (event.startsAt && now.minutes < toMinutes(event.startsAt) - EARLY_MINUTES) {
      const opens = fromMinutes(toMinutes(event.startsAt) - EARLY_MINUTES);
      return { open: false, reason: `Check-in opens at ${opens}, 30 minutes before the start.`, opensAt: opens };
    }
    return { open: true, needsPlace: !!event.location, radiusM: event.location ? this.radiusM : undefined };
  }

  private progressOf(event: ReturnType<typeof toEvent>, task: Row, recs: (StepRecording & { bpId: string; eventId: string })[]) {
    const passMark = event.passMark ?? DEFAULT_PASS_MARK;
    return {
      passMark,
      ...testProgress(!!task.checked_in_at, passMark, recs),
      recordings: recs.map(({ id, purpose, status, score, needsRetake, error, createdAt }) => ({
        id,
        purpose,
        createdAt,
        status: status === 'done' ? 'done' : status === 'failed' ? (needsRetake ? 'retake' : 'failed') : 'checking',
        score: status === 'done' ? score : undefined,
        message: status === 'failed' && needsRetake ? error : undefined,
      })),
    };
  }

  /** Recordings made for test steps, oldest first. */
  private async stepRecordings(eventIds: string | string[], bpId?: string) {
    const rows = await this.db.query(
      `SELECT id, bp_id, event_id, purpose, status, overall_score, needs_retake, error, created_at FROM recordings
       WHERE event_id IN (?) AND purpose IS NOT NULL ${bpId ? 'AND bp_id = ?' : ''} ORDER BY created_at, id`,
      bpId ? [[eventIds].flat(), bpId] : [[eventIds].flat()],
    );
    return rows.map((r) => ({
      id: r.id as string,
      bpId: r.bp_id as string,
      eventId: r.event_id as string,
      purpose: r.purpose as Purpose,
      status: r.status as string,
      score: r.overall_score ?? undefined,
      needsRetake: !!r.needs_retake,
      error: r.error ?? undefined,
      createdAt: (r.created_at as Date).toISOString(),
    }));
  }

  private async scriptNames(ids: string[]) {
    const rows = ids.length ? await this.db.query('SELECT id, title, recording_mode FROM scripts WHERE id IN (?)', [[...new Set(ids)]]) : [];
    return new Map(rows.map((r) => [r.id as string, { id: r.id as string, title: r.title as string, mode: r.recording_mode === 'audio' ? 'audio' : 'video' }]));
  }
}

const toEvent = (r: Row) => ({
  id: r.id as string,
  title: r.title as string,
  place: (r.place ?? '') as string,
  description: (r.description ?? '') as string,
  startsOn: r.starts_on as string,
  endsOn: r.ends_on as string,
  startsAt: (r.starts_at ?? undefined) as string | undefined,
  location: r.latitude !== null && r.latitude !== undefined && r.longitude !== null ? { lat: Number(r.latitude), lng: Number(r.longitude) } : undefined,
  testScriptId: (r.test_script_id ?? undefined) as string | undefined,
  liveScriptId: (r.live_script_id ?? undefined) as string | undefined,
  passMark: (r.pass_mark ?? undefined) as number | undefined,
});

const toTask = (r: Row) => ({
  task: r.task as string,
  status: r.status as TaskStatus,
  note: (r.note ?? undefined) as string | undefined,
  startedAt: r.started_at?.toISOString() as string | undefined,
  doneAt: r.done_at?.toISOString() as string | undefined,
  checkedInAt: r.checked_in_at?.toISOString() as string | undefined,
  checkInDistanceM: (r.check_in_distance_m ?? undefined) as number | undefined,
  checkInAccuracyM: (r.check_in_accuracy_m ?? undefined) as number | undefined,
});

const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);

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

/** "09:30", or empty for no start time. */
function time(value: unknown): string | null {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new BadRequestException('Choose the start time like 09:30.');
  return v;
}

/** Both numbers or neither. */
function location(lat: unknown, lng: unknown): { lat: number; lng: number } | undefined {
  const empty = (v: unknown) => v === undefined || v === null || v === '';
  if (empty(lat) && empty(lng)) return undefined;
  const a = Number(lat), b = Number(lng);
  if (empty(lat) || empty(lng) || !Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180) throw new BadRequestException('The map place is not right. Paste a Google Maps link or two numbers like 23.7808, 90.4152.');
  return { lat: Math.round(a * 1e6) / 1e6, lng: Math.round(b * 1e6) / 1e6 };
}

function mark(value: unknown): number {
  if (value === undefined || value === null || value === '') return DEFAULT_PASS_MARK;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 100) throw new BadRequestException('The pass mark must be a whole number from 1 to 100.');
  return n;
}
