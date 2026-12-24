import { Injectable } from '@nestjs/common';
import { BpsService } from '../bps/bps.service';
import { audienceFromRow, canSee } from '../courses/course-audience';
import { DatabaseService, Row } from '../database/database.service';
import { EventsService } from '../events/events.service';

const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : undefined);
const num = (v: unknown) => (v == null ? undefined : Number(v));
const json = <T>(v: unknown, empty: T): T => {
  try {
    return v ? (JSON.parse(String(v)) as T) : empty;
  } catch {
    return empty;
  }
};

/** Everything about one brand promoter, for the admin: account, courses, exams, recordings and events. Read only. */
@Injectable()
export class PromoterProfileService {
  constructor(
    private readonly db: DatabaseService,
    private readonly bps: BpsService,
    private readonly events: EventsService,
  ) {}

  async profile(id: string) {
    const bp = await this.bps.get(id);
    const q = (sql: string) => this.db.query(sql, [id]);
    const [courseRows, testRows, subRows, quizRows, spokenRows, readRows, recRows, events] = await Promise.all([
      this.db.query('SELECT id, title, active, audience, lessons, quiz, exam FROM courses ORDER BY created_at DESC, id'),
      this.db.query('SELECT id, course_id, lesson_id, course_final, active FROM tests WHERE course_id IS NOT NULL AND practice_for IS NULL'),
      q(`SELECT s.id, s.test_id, s.test_title, s.attempt_no, s.status, s.percent, s.passed, s.practice, s.submitted_at, s.created_at, t.course_id, t.lesson_id, t.course_final
         FROM test_submissions s LEFT JOIN tests t ON t.id = s.test_id WHERE s.bp_id = ? ORDER BY s.created_at DESC, s.id LIMIT 1000`),
      q('SELECT course_id, percent, passed FROM course_attempts WHERE bp_id = ?'),
      q('SELECT id, course_id, course_title, status, score, passed, created_at FROM exam_attempts WHERE bp_id = ? ORDER BY created_at DESC, id LIMIT 500'),
      q('SELECT course_id, lesson_id, read_at FROM lesson_reads WHERE bp_id = ?'),
      q(`SELECT r.id, r.script_title, r.event_id, e.title AS event_title, r.purpose, r.media, r.duration_sec, r.status, r.verdict, r.overall_score, r.appearance_score, r.needs_retake, r.created_at
         FROM recordings r LEFT JOIN events e ON e.id = r.event_id WHERE r.bp_id = ? ORDER BY r.created_at DESC, r.id LIMIT 1000`),
      this.events.mine(bp),
    ]);

    const subs = subRows.map((s) => ({
      id: s.id as string,
      testId: s.test_id as string,
      title: s.test_title as string,
      attemptNo: s.attempt_no as number,
      status: s.status as string,
      percent: num(s.percent),
      passed: s.passed == null ? undefined : !!s.passed,
      kind: s.practice ? 'practice' : s.course_final ? 'course' : s.lesson_id ? 'lesson' : 'exam',
      courseId: (s.course_id ?? undefined) as string | undefined,
      submittedAt: iso(s.submitted_at),
      createdAt: iso(s.created_at)!,
    }));
    const marked = (testId: string) => subs.filter((s) => s.testId === testId && s.kind !== 'practice' && s.status === 'done');
    const best = (list: { percent?: number }[]) => (list.length ? Math.max(...list.map((x) => x.percent ?? 0)) : undefined);

    const courses = courseRows
      .map((c) => {
        const lessons = json<{ id: string; title: string }[]>(c.lessons, []);
        const read = new Set(readRows.filter((r) => r.course_id === c.id).map((r) => r.lesson_id as string));
        const lessonsRead = lessons.filter((l) => read.has(l.id)).length;
        const lessonTests = testRows.filter((t) => t.course_id === c.id && t.active && !t.course_final && lessons.some((l) => l.id === t.lesson_id));
        const testsPassed = lessonTests.filter((t) => marked(t.id).some((s) => s.passed)).length;
        const finalTest = testRows.find((t) => t.course_id === c.id && t.active && t.course_final);
        const finalDone = finalTest ? marked(finalTest.id) : [];
        const final = finalTest ? { attempts: subs.filter((s) => s.testId === finalTest.id).length, best: best(finalDone), passed: finalDone.some((s) => s.passed) } : undefined;
        const quizCount = json<unknown[]>(c.quiz, []).length;
        const quizOwn = quizRows.filter((r) => r.course_id === c.id);
        const quiz = quizCount ? { attempts: quizOwn.length, best: best(quizOwn.map((r) => ({ percent: Number(r.percent) }))), passed: quizOwn.some((r) => !!r.passed) } : undefined;
        const spokenOn = !!json<{ enabled?: boolean }>(c.exam, {}).enabled;
        const spokenOwn = spokenRows.filter((r) => r.course_id === c.id && r.score != null);
        const spoken = spokenOn ? { attempts: spokenRows.filter((r) => r.course_id === c.id).length, best: best(spokenOwn.map((r) => ({ percent: Number(r.score) }))), passed: spokenOwn.some((r) => !!r.passed) } : undefined;
        const practice = subs.filter((s) => s.kind === 'practice' && s.courseId === c.id).length;
        // Progress: each lesson, lesson test and exam is one step
        const total = lessons.length + lessonTests.length + (final ? 1 : 0) + (quiz ? 1 : 0) + (spoken ? 1 : 0);
        const done = lessonsRead + testsPassed + (final?.passed ? 1 : 0) + (quiz?.passed ? 1 : 0) + (spoken?.passed ? 1 : 0);
        // Finished: the course exam passed; without one, the quiz and spoken exam; without those, every step
        const complete = final ? final.passed : quiz || spoken ? (!quiz || quiz.passed) && (!spoken || spoken.passed) : total > 0 && done === total;
        const touched = done > 0 || practice > 0 || !!final?.attempts || !!quiz?.attempts || !!spoken?.attempts;
        const visible = !!c.active && canSee(audienceFromRow(c.audience), bp);
        if (!visible && !touched) return undefined;
        return {
          id: c.id as string,
          title: c.title as string,
          shown: visible,
          lessons: lessons.length,
          lessonsRead,
          lessonTests: lessonTests.length,
          testsPassed,
          final,
          quiz,
          spoken,
          practice,
          percent: total ? Math.round((done / total) * 100) : 0,
          state: complete ? 'done' : touched ? 'progress' : 'new',
        };
      })
      .filter((c): c is NonNullable<typeof c> => !!c);

    const recordings = recRows.map((r: Row) => ({
      id: r.id as string,
      title: r.script_title as string,
      eventId: (r.event_id ?? undefined) as string | undefined,
      eventTitle: (r.event_title ?? undefined) as string | undefined,
      purpose: (r.purpose ?? undefined) as string | undefined,
      mode: (r.media || 'video') as string,
      durationSec: num(r.duration_sec),
      status: r.status as string,
      verdict: (r.verdict ?? undefined) as string | undefined,
      score: num(r.overall_score),
      appearance: num(r.appearance_score),
      needsRetake: !!r.needs_retake,
      createdAt: iso(r.created_at)!,
    }));

    const spokenExams = spokenRows.map((r) => ({ id: r.id as string, courseId: r.course_id as string, title: r.course_title as string, status: r.status as string, score: num(r.score), passed: r.passed == null ? undefined : !!r.passed, createdAt: iso(r.created_at)! }));

    // Everything they did, with when: for the activity charts
    const activity = [
      ...recordings.map((r) => ({ at: r.createdAt, kind: 'recording' })),
      ...subs.map((s) => ({ at: s.submittedAt || s.createdAt, kind: 'exam' })),
      ...spokenExams.map((e) => ({ at: e.createdAt, kind: 'exam' })),
      ...readRows.map((r) => ({ at: iso(r.read_at), kind: 'lesson' })),
      ...events.flatMap((e) => [e.task.checkedInAt, e.task.startedAt, e.task.doneAt].map((at) => ({ at, kind: 'task' }))),
    ].filter((a): a is { at: string; kind: string } => !!a.at);

    const counted = subs.filter((s) => s.kind !== 'practice' && s.status === 'done');
    const scored = recordings.filter((r) => r.status === 'done' && r.score != null);
    const avg = (list: number[]) => (list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : undefined);
    return {
      bp,
      summary: {
        courses: courses.length,
        coursesDone: courses.filter((c) => c.state === 'done').length,
        courseProgress: avg(courses.map((c) => c.percent)),
        exams: counted.length,
        examsPassed: counted.filter((s) => s.passed).length,
        examAverage: avg(counted.map((s) => s.percent ?? 0)),
        recordings: recordings.length,
        recordingAverage: avg(scored.map((r) => r.score!)),
        events: events.length,
        tasksDone: events.filter((e) => e.task.status === 'done').length,
      },
      activity,
      courses,
      exams: subs,
      spokenExams,
      recordings,
      events: events.map((e) => ({ id: e.id, title: e.title, place: e.place, startsOn: e.startsOn, endsOn: e.endsOn, task: e.task, test: e.test && { passMark: e.test.passMark, ready: e.test.ready, notReady: e.test.notReady, triesLeft: e.test.triesLeft, liveSent: e.test.liveSent, recordings: e.test.recordings } })),
    };
  }
}
