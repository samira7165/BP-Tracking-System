import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Bp } from '../bps/bp.types';
import { QuestionGeneratorService } from './question-generator.service';
import { canSee } from '../courses/course-audience';
import { Test } from './test.types';
import { TestsService } from './tests.service';
import { TestsStore } from './tests.store';

/** What a brand promoter can choose, with the number of questions */
const KINDS = {
  all: { mcq: 3, written: 1, video: 1 },
  mcq: { mcq: 5, written: 0, video: 0 },
  written: { mcq: 0, written: 3, video: 0 },
  video: { mcq: 0, written: 0, video: 2 },
};
const PASS_MARK = 60;
const DEFAULT_PER_COURSE = 3;
/** Course text given to the AI, roughly 20 pages */
const MAX_MATERIAL = 60_000;

/**
 * Practice: inside a course, the AI writes a short exam from the lessons of that course.
 * It is a normal exam that only its owner can open (practiceFor), so answering and marking are the same.
 */
@Injectable()
export class PracticeService {
  private readonly logger = new Logger(PracticeService.name);
  private readonly busy = new Set<string>();

  constructor(
    private readonly store: TestsStore,
    private readonly tests: TestsService,
    private readonly generator: QuestionGeneratorService,
  ) {}

  /** How many practice exams one person gets in one course. */
  private get limit() {
    const n = Number(process.env.PRACTICE_PER_COURSE);
    return Number.isInteger(n) && n > 0 ? n : DEFAULT_PER_COURSE;
  }

  private async course(id: unknown, bp: Bp) {
    const course = typeof id === 'string' && id ? await this.store.courseMaterial(id) : undefined;
    if (!course || !canSee(course.audience, bp)) throw new NotFoundException('This course is not open (any more).');
    return course;
  }

  async list(bp: Bp, courseId: unknown) {
    const course = await this.course(courseId, bp);
    const practices = await this.store.practicesOf(bp.id, course.id);
    return { limit: this.limit, left: Math.max(0, this.limit - practices.length), practices };
  }

  /** Lets the AI write the questions, then starts the attempt. One that was not sent yet is opened again instead. */
  async create(bp: Bp, courseId: unknown, kind: unknown = 'all') {
    if (typeof kind !== 'string' || !Object.keys(KINDS).includes(kind)) throw new BadRequestException('Choose multiple choice, written, video or all three.');
    const counts = KINDS[kind as keyof typeof KINDS];
    const course = await this.course(courseId, bp);
    if (!course.lessonCount) throw new BadRequestException('This course has no lessons to practise yet.');
    if (this.busy.has(bp.id)) throw new HttpException('Your questions are already being made. Wait a moment.', HttpStatus.TOO_MANY_REQUESTS);
    this.busy.add(bp.id);
    try {
      const earlier = await this.store.practicesOf(bp.id, course.id);
      const open = earlier.find((p) => !p.lastId || p.lastStatus === 'in_progress');
      if (open) return await this.tests.start(open.id, {}, bp);
      if (earlier.length >= this.limit) throw new ForbiddenException(`You have used all ${this.limit} practice exams of this course.`);

      const questions = await this.generator.practice({ counts, material: course.text.slice(0, MAX_MATERIAL), asked: earlier.flatMap((p) => p.prompts) });
      const now = new Date().toISOString();
      const test: Test = {
        id: randomUUID(),
        title: `${course.title.slice(0, 120)}: practice ${earlier.length + 1}`,
        description: '',
        active: false,
        passMark: PASS_MARK,
        maxAttempts: 1,
        showResults: 'full',
        questions,
        courseId: course.id,
        practiceFor: bp.id,
        createdAt: now,
        updatedAt: now,
      };
      await this.store.saveTest(test, true);
      this.logger.log(`Practice exam ${test.id} made: ${questions.length} question(s)`);
      return await this.tests.start(test.id, {}, bp);
    } finally {
      this.busy.delete(bp.id);
    }
  }
}
