import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Bp } from '../bps/bp.types';
import { QuestionGeneratorService } from './question-generator.service';
import { QuestionType, Test } from './test.types';
import { TestsService } from './tests.service';
import { TestsStore } from './tests.store';

const MAX: Record<QuestionType, number> = { mcq: 10, written: 5, video: 3 };
const NAMES: Record<QuestionType, string> = { mcq: 'Multiple choice', written: 'Written', video: 'Video' };
const PASS_MARK = 60;
const DEFAULT_DAILY_LIMIT = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Training text given to the AI, roughly 20 pages */
const MAX_MATERIAL = 60_000;

/**
 * Practice: a brand promoter says what they want to practise and the AI writes a short exam about it.
 * It is a normal exam that only its owner can open (practiceFor), so answering and marking are the same.
 */
@Injectable()
export class PracticeService {
  private readonly logger = new Logger(PracticeService.name);
  private readonly busy = new Set<string>();
  /** When deleted practice exams were made: deleting one does not give a new one the same day. */
  private readonly deleted = new Map<string, number[]>();

  constructor(
    private readonly store: TestsStore,
    private readonly tests: TestsService,
    private readonly generator: QuestionGeneratorService,
  ) {}

  /** Every practice exam costs AI calls, so there is a limit per person. */
  private get limit() {
    const n = Number(process.env.PRACTICE_DAILY_LIMIT);
    return Number.isInteger(n) && n > 0 ? n : DEFAULT_DAILY_LIMIT;
  }

  private async usedToday(bpId: string) {
    const recent = (this.deleted.get(bpId) ?? []).filter((at) => at > Date.now() - DAY_MS);
    if (recent.length) this.deleted.set(bpId, recent);
    else this.deleted.delete(bpId);
    return recent.length + (await this.store.practicesSince(bpId, new Date(Date.now() - DAY_MS)));
  }

  async list(bp: Bp) {
    const [practices, used] = await Promise.all([this.store.practicesOf(bp.id), this.usedToday(bp.id)]);
    return { left: Math.max(0, this.limit - used), limit: this.limit, practices };
  }

  /** Lets the AI write the questions, then starts the attempt. */
  async create(bp: Bp, body: Record<string, unknown>) {
    const topic = typeof body.topic === 'string' ? body.topic.trim().replace(/\s+/g, ' ') : '';
    if (topic.length < 3) throw new BadRequestException('Tell what you want to practise.');
    if (topic.length > 500) throw new BadRequestException('What you want to practise can be at most 500 characters.');
    const counts = { mcq: 0, written: 0, video: 0 };
    for (const t of Object.keys(MAX) as QuestionType[]) {
      const n = body[t] === undefined || body[t] === '' ? 0 : Number(body[t]);
      if (!Number.isInteger(n) || n < 0 || n > MAX[t]) throw new BadRequestException(`${NAMES[t]}: choose 0 to ${MAX[t]} questions.`);
      counts[t] = n;
    }
    if (!counts.mcq && !counts.written && !counts.video) throw new BadRequestException('Choose at least one question.');
    const language = body.language === 'bn' || body.language === 'en' ? body.language : 'auto';

    if (this.busy.has(bp.id)) throw new HttpException('Your questions are already being made. Wait a moment.', HttpStatus.TOO_MANY_REQUESTS);
    this.busy.add(bp.id);
    try {
      if ((await this.usedToday(bp.id)) >= this.limit) {
        throw new HttpException(`You can make ${this.limit} practice exams a day. Try again tomorrow, or practise an earlier one again.`, HttpStatus.TOO_MANY_REQUESTS);
      }
      const { title, questions } = await this.generator.practice({ topic, counts, language, material: pickMaterial(await this.store.trainingTexts(), topic) });
      const now = new Date().toISOString();
      const test: Test = { id: randomUUID(), title, description: topic, active: false, passMark: PASS_MARK, maxAttempts: 0, showResults: 'full', questions, practiceFor: bp.id, createdAt: now, updatedAt: now };
      await this.store.saveTest(test, true);
      this.logger.log(`Practice exam ${test.id} made: ${questions.length} question(s)`);
      return await this.tests.start(test.id, {}, bp);
    } finally {
      this.busy.delete(bp.id);
    }
  }

  async remove(bp: Bp, id: string) {
    const test = await this.store.getTest(id);
    if (!test || test.practiceFor !== bp.id) throw new NotFoundException('This practice exam does not exist (any more).');
    await this.tests.removeTest(id);
    this.deleted.set(bp.id, [...(this.deleted.get(bp.id) ?? []), Date.parse(test.createdAt)]);
  }
}

/** The texts that fit the topic best, as many as fit in the request. */
export function pickMaterial(texts: { title: string; text: string }[], topic: string): string {
  const words = [...new Set(topic.toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? [])];
  const scored = texts
    .filter((t) => t.text.trim())
    .map((t, i) => {
      const title = t.title.toLowerCase();
      const text = t.text.toLowerCase();
      return { ...t, i, score: words.reduce((n, w) => n + (title.includes(w) ? 3 : 0) + (text.includes(w) ? 1 : 0), 0) };
    })
    .sort((a, b) => b.score - a.score || a.i - b.i);
  let out = '';
  for (const t of scored) {
    const part = `## ${t.title}\n${t.text.trim()}\n\n`;
    if (out.length + part.length > MAX_MATERIAL) {
      if (!out) out = part.slice(0, MAX_MATERIAL);
      continue;
    }
    out += part;
  }
  return out.trim();
}
