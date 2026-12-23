/**
 * The event test, step by step:
 * 1. check in at the event place (location and time),
 * 2. the readiness test: record the script; the AI says whether the score reaches the pass mark,
 * 3. the live presentation: recorded once, opens when ready or after the last readiness try.
 */
export const READINESS_TRIES = 3;
export const DEFAULT_PASS_MARK = 60;
/** Check-in opens this long before the start time. */
export const EARLY_MINUTES = 30;
/** A phone's location can be off by this much; more than this is not counted in the BP's favour. */
export const MAX_ACCURACY_HELP_M = 100;

/** practice: any time before the event ends, as often as the BP likes; it never counts for the event test. */
export type Purpose = 'practice' | 'readiness' | 'live';
export const PURPOSES: Purpose[] = ['practice', 'readiness', 'live'];
export const isPurpose = (v: unknown): v is Purpose => PURPOSES.includes(v as Purpose);

/** Metres between two points on the earth. */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(a))));
}

/** Today's date and the minutes since midnight where the events are (APP_TIMEZONE). */
export function localNow(timeZone: string, now = new Date()): { date: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** "09:30" -> 570 */
export const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const fromMinutes = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** One recording made for a step, as far as the rules need it. */
export interface StepRecording {
  id: string;
  purpose: Purpose;
  status: string;
  score?: number;
  needsRetake: boolean;
  error?: string;
  createdAt: string;
}

/** What the BP may do next, from the check-in and the recordings so far. */
export function testProgress(checkedIn: boolean, passMark: number, recs: StepRecording[]) {
  const finished = (r: StepRecording) => r.status === 'done' || r.status === 'failed';
  const readiness = recs.filter((r) => r.purpose === 'readiness');
  // A recording the AI could not check does not use up a try
  const tries = readiness.filter((r) => r.status !== 'failed');
  const checking = readiness.some((r) => !finished(r));
  const ready = readiness.some((r) => r.status === 'done' && (r.score ?? 0) >= passMark);
  const live = recs.filter((r) => r.purpose === 'live' && r.status !== 'failed');
  const liveSent = live.length > 0;
  const triesUsed = tries.length;
  const out = !ready && !checking && triesUsed >= READINESS_TRIES;
  return {
    ready,
    checking,
    triesLeft: Math.max(0, READINESS_TRIES - triesUsed),
    canTest: checkedIn && !ready && !checking && triesUsed < READINESS_TRIES && !liveSent,
    canLive: checkedIn && !checking && (ready || out) && !liveSent,
    notReady: out,
    liveSent,
  };
}
