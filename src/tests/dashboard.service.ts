import { Injectable } from '@nestjs/common';
import { Row } from '../database/database.service';
import { DIVISIONS } from './regions';
import { TestsStore } from './tests.store';

const AT_RISK_DROP = 20; // points
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);

/** Numbers for the admin dashboard. Only finished (status done) attempts count towards scores. */
@Injectable()
export class DashboardService {
  constructor(private readonly store: TestsStore) {}

  async get(query: Record<string, unknown>) {
    const f = {
      testId: typeof query.testId === 'string' && query.testId ? query.testId : undefined,
      division: typeof query.division === 'string' && DIVISIONS[query.division] ? query.division : undefined,
    };
    const [rows, statuses, skills, activity, review] = await Promise.all([
      this.store.doneSubmissions(f),
      this.store.statusCounts(f),
      this.store.skillsByDivision(f),
      this.store.recentActivity(f),
      this.store.reviewQueue(),
    ]);
    const done = rows.map((r: Row) => ({
      testId: r.test_id as string,
      testTitle: r.test_title as string,
      bpKey: r.bp_key as string,
      bpName: r.bp_name as string,
      division: r.division as string,
      district: r.district as string,
      percent: Number(r.percent),
      passed: !!r.passed,
      passMark: Number(r.pass_mark),
      at: ((r.submitted_at ?? r.created_at) as Date).toISOString(),
    }));
    const count = (s: string) => Number(statuses.find((x: Row) => x.status === s)?.n ?? 0);

    // Each BP's attempts per exam, oldest first; the best one counts
    const perBpTest = new Map<string, typeof done>();
    for (const d of done) {
      const k = `${d.bpKey}\n${d.testId}`;
      perBpTest.set(k, [...(perBpTest.get(k) ?? []), d]);
    }
    const best = [...perBpTest.values()].map((attempts) => attempts.reduce((a, b) => (b.percent > a.percent ? b : a)));

    // Leaderboard: per BP, the average of their best score in each exam
    const perBp = new Map<string, typeof best>();
    for (const b of best) perBp.set(b.bpKey, [...(perBp.get(b.bpKey) ?? []), b]);
    const leaderboard = [...perBp.values()]
      .map((bs) => ({
        bpName: bs[0].bpName,
        division: bs[0].division,
        district: bs[0].district,
        exams: bs.length,
        passed: bs.filter((b) => b.passed).length,
        percent: round(avg(bs.map((b) => b.percent))!),
      }))
      .sort((a, b) => b.percent - a.percent || b.passed - a.passed || a.bpName.localeCompare(b.bpName))
      .slice(0, 20)
      .map((x, i) => ({ rank: i + 1, ...x }));

    // At risk: failed the last two tries, dropped 20 points or more, or average below the pass mark
    const atRisk = [...perBpTest.values()]
      .map((attempts) => {
        const last = attempts[attempts.length - 1];
        const prev = attempts[attempts.length - 2];
        const reasons: string[] = [];
        if (best.some((b) => b.bpKey === last.bpKey && b.testId === last.testId && b.passed)) return undefined; // passed this exam once: fine
        if (prev && !prev.passed && !last.passed) reasons.push('Failed the last 2 attempts');
        if (prev && prev.percent - last.percent >= AT_RISK_DROP) reasons.push(`Score dropped ${round(prev.percent - last.percent)} points (${round(prev.percent)}% → ${round(last.percent)}%)`);
        const mean = avg(attempts.map((a) => a.percent))!;
        if (attempts.length >= 2 && mean < last.passMark) reasons.push(`Average ${round(mean)}% is below the pass mark of ${last.passMark}%`);
        if (!reasons.length) return undefined;
        return { bpName: last.bpName, division: last.division, district: last.district, testTitle: last.testTitle, attempts: attempts.length, lastPercent: round(last.percent), reasons, lastAt: last.at };
      })
      .filter((x): x is NonNullable<typeof x> => !!x)
      .sort((a, b) => b.reasons.length - a.reasons.length || a.lastPercent - b.lastPercent)
      .slice(0, 50);

    // Pass rate per exam
    const perTest = new Map<string, typeof done>();
    for (const d of done) perTest.set(d.testId, [...(perTest.get(d.testId) ?? []), d]);
    const exams = [...perTest.entries()]
      .map(([testId, ds]) => {
        const bests = best.filter((b) => b.testId === testId);
        return {
          testId,
          title: ds[ds.length - 1].testTitle,
          attempts: ds.length,
          promoters: bests.length,
          averagePercent: round(avg(ds.map((d) => d.percent))!),
          passRate: round((ds.filter((d) => d.passed).length / ds.length) * 100),
          passedPromoters: bests.filter((b) => b.passed).length,
        };
      })
      .sort((a, b) => b.attempts - a.attempts);

    // Spread of best scores, in 10s
    const distribution = Array.from({ length: 10 }, (_, i) => ({ from: i * 10, to: i === 9 ? 100 : i * 10 + 9, count: 0 }));
    for (const b of best) distribution[Math.min(9, Math.floor(b.percent / 10))].count++;

    // Average skills per division, and the weakest one
    const SKILLS = ['accuracy', 'vocabulary', 'talkingStyle', 'presentation'] as const;
    const divisions = skills.map((r: Row) => {
      // A skill nobody was marked on yet is left out
      const values = Object.fromEntries(SKILLS.filter((k) => r[k] !== null).map((k) => [k, round(Number(r[k]))])) as Partial<Record<(typeof SKILLS)[number], number>>;
      const weakest = SKILLS.filter((k) => values[k] !== undefined).reduce((a, b) => (values[b]! < values[a]! ? b : a));
      const ds = done.filter((d) => d.division === r.division);
      return { division: r.division as string, answers: Number(r.answers), ...values, weakest, averagePercent: ds.length ? round(avg(ds.map((d) => d.percent))!) : undefined };
    });

    return {
      filters: f,
      totals: {
        attempts: done.length,
        promoters: perBp.size,
        averagePercent: done.length ? round(avg(done.map((d) => d.percent))!) : undefined,
        passRate: done.length ? round((done.filter((d) => d.passed).length / done.length) * 100) : undefined,
        inProgress: count('in_progress'),
        grading: count('grading'),
        needsReview: count('needs_review'),
        reviewAnswers: f.testId || f.division ? undefined : review.length,
      },
      exams,
      leaderboard,
      atRisk,
      distribution,
      divisions,
      activity: activity.map((r: Row) => ({
        id: r.id as string,
        bpName: r.bp_name as string,
        division: r.division as string,
        district: r.district as string,
        testTitle: r.test_title as string,
        status: r.status as string,
        percent: r.percent === null ? undefined : Number(r.percent),
        passed: r.passed === null ? undefined : !!r.passed,
        at: (r.updated_at as Date).toISOString(),
      })),
    };
  }
}
