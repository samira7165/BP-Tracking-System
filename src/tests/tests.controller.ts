import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { randomUUID } from 'crypto';
import { Response } from 'express';
import { diskStorage, memoryStorage } from 'multer';
import { unlink } from 'fs/promises';
import { extname } from 'path';
import { AdminGuard } from '../admin/admin.guard';
import { Bp } from '../bps/bp.types';
import { BpGuard, CurrentBp } from '../bps/bp.guard';
import { ANSWER_DIR, ensureDirs } from '../common/paths';
import { DashboardService } from './dashboard.service';
import { PracticeService } from './practice.service';
import { QuestionGeneratorService } from './question-generator.service';
import { DIVISIONS } from './regions';
import { OwnSubmissionGuard } from './own-submission.guard';
import { TestsService } from './tests.service';

/** Read when a request comes in, so a value from .env is used (it is loaded after this file). */
const maxBytes = () => (Number(process.env.MAX_UPLOAD_MB) || 200) * 1024 * 1024;

const answerUpload = FileInterceptor('video', {
  storage: diskStorage({
    destination: (_req, _file, cb) => {
      ensureDirs();
      cb(null, ANSWER_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '') || (file.mimetype.includes('mp4') ? '.mp4' : '.webm');
      cb(null, `${randomUUID()}${ext}`);
    },
  }),
  // Hard cap; the MAX_UPLOAD_MB limit is checked per request below
  limits: { fileSize: 4 * 1024 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (Number(req.headers['content-length']) > maxBytes() + 1024 * 1024) return cb(new BadRequestException(`The video is too big. The limit is ${maxBytes() / 1024 / 1024} MB.`), false);
    if (/^video\//.test(file.mimetype)) return cb(null, true);
    cb(new BadRequestException('Only video files can be sent: the AI checks how you present too.'), false);
  },
});

/** A PDF, Word or text file to make questions from. Kept in memory: it is read once and never stored. */
const SOURCE_MAX_MB = 15;
const sourceUpload = FileInterceptor('file', {
  storage: memoryStorage(),
  limits: { fileSize: SOURCE_MAX_MB * 1024 * 1024, files: 1 },
});

const send = (res: Response, f: { path: string; mime: string }) => {
  res.type(f.mime);
  res.sendFile(f.path, (e) => e && !res.headersSent && res.sendStatus(404));
};

/** Divisions and districts, for the lists on the sign-up page (open to everyone). */
@Controller('regions')
export class RegionsController {
  @Get()
  list() {
    return DIVISIONS;
  }
}

@Controller('tests')
@UseGuards(BpGuard)
export class TestsController {
  constructor(private readonly tests: TestsService) {}

  @Get()
  list(@CurrentBp() bp: Bp | undefined, @Query('courseId') courseId?: string) {
    return this.tests.activeTests(typeof courseId === 'string' ? courseId : undefined, bp);
  }

  @Get(':id')
  get(@Param('id') id: string, @CurrentBp() bp: Bp | undefined) {
    return this.tests.forStart(id, bp);
  }

  /** The reference script as a PDF, to read. */
  @Get(':id/script-file')
  async scriptFile(@Param('id') id: string, @Res() res: Response) {
    send(res, await this.tests.studyFilePath(id, true));
  }

  @Post(':id/start')
  start(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentBp() bp: Bp | undefined) {
    return this.tests.start(id, body ?? {}, bp);
  }
}

/** Exams the AI makes about what a brand promoter wants to practise. Answered through /api/test-submissions. */
@Controller('practice')
@UseGuards(BpGuard)
export class PracticeController {
  constructor(private readonly practice: PracticeService) {}

  @Get()
  list(@CurrentBp() bp: Bp | undefined) {
    return this.practice.list(own(bp));
  }

  @Post()
  create(@Body() body: Record<string, unknown>, @CurrentBp() bp: Bp | undefined) {
    return this.practice.create(own(bp), body ?? {});
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string, @CurrentBp() bp: Bp | undefined) {
    await this.practice.remove(own(bp), id);
  }
}

/** Practice belongs to an account, so an admin looking at the page cannot make one. */
function own(bp: Bp | undefined): Bp {
  if (!bp) throw new ForbiddenException('Sign in as a brand promoter to practise.');
  return bp;
}

@Controller('test-submissions')
@UseGuards(BpGuard, OwnSubmissionGuard)
export class TestSubmissionsController {
  constructor(private readonly tests: TestsService) {}

  @Get(':id')
  get(@Param('id') id: string) {
    return this.tests.forLearner(id);
  }

  @Put(':id/answers/:questionId')
  save(@Param('id') id: string, @Param('questionId') questionId: string, @Body() body: { choice?: unknown; text?: unknown }) {
    return body && 'choice' in body ? this.tests.saveChoice(id, questionId, body.choice) : this.tests.saveText(id, questionId, body?.text);
  }

  @Post(':id/answers/:questionId/video')
  @UseInterceptors(answerUpload)
  video(@Param('id') id: string, @Param('questionId') questionId: string, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Record or choose a video first.');
    if (file.size > maxBytes()) {
      void unlink(file.path).catch(() => undefined);
      throw new BadRequestException(`The video is too big. The limit is ${maxBytes() / 1024 / 1024} MB.`);
    }
    return this.tests.saveVideo(id, questionId, file);
  }

  /** Practice only: lets the AI try again when it could not mark an answer. */
  @Post(':id/retry')
  retry(@Param('id') id: string) {
    return this.tests.retryPractice(id);
  }

  @Post(':id/submit')
  submit(@Param('id') id: string) {
    return this.tests.submit(id);
  }
}

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminTestsController {
  constructor(
    private readonly tests: TestsService,
    private readonly dashboard: DashboardService,
    private readonly generator: QuestionGeneratorService,
  ) {}

  @Get('dashboard')
  stats(@Query() query: Record<string, unknown>) {
    return this.dashboard.get(query);
  }

  @Get('tests')
  list() {
    return this.tests.listTests();
  }

  @Post('tests')
  create(@Body() body: Record<string, unknown>) {
    return this.tests.saveTest(undefined, body ?? {});
  }

  /** Drafts questions from a file. Returns them without saving: the admin checks them and saves the exam. */
  @Post('tests/generate-questions')
  @HttpCode(200)
  @UseInterceptors(sourceUpload)
  generate(@UploadedFile() file: Express.Multer.File, @Body() body: Record<string, unknown>) {
    if (!file) throw new BadRequestException('Choose a PDF, Word (.docx) or text file first.');
    return this.generator.generate(file, QuestionGeneratorService.options(body ?? {}));
  }

  /** Text of an uploaded script, for the script box of a video question. Nothing is stored. */
  @Post('tests/read-script')
  @HttpCode(200)
  @UseInterceptors(sourceUpload)
  readScript(@UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Choose a PDF, Word (.docx) or text file first.');
    return this.generator.scriptText(file);
  }

  @Get('tests/:id')
  get(@Param('id') id: string) {
    return this.tests.getTest(id);
  }

  @Put('tests/:id')
  update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.tests.saveTest(id, body ?? {});
  }

  @Delete('tests/:id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    await this.tests.removeTest(id);
  }

  /** The reference script brand promoters read for this test. */
  @Post('tests/:id/script-file')
  @HttpCode(200)
  @UseInterceptors(sourceUpload)
  setScriptFile(@Param('id') id: string, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Choose a PDF, Word (.docx) or text file first.');
    return this.tests.setStudyFile(id, file);
  }

  @Delete('tests/:id/script-file')
  removeScriptFile(@Param('id') id: string) {
    return this.tests.removeStudyFile(id);
  }

  @Get('tests/:id/script-file')
  async scriptFile(@Param('id') id: string, @Res() res: Response) {
    send(res, await this.tests.studyFilePath(id, false));
  }

  @Get('test-submissions')
  submissions(@Query() query: Record<string, unknown>) {
    return this.tests.listSubmissions(query);
  }

  @Get('test-submissions/:id')
  submission(@Param('id') id: string) {
    return this.tests.getSubmission(id);
  }

  @Delete('test-submissions/:id')
  @HttpCode(204)
  async removeSubmission(@Param('id') id: string) {
    await this.tests.removeSubmission(id);
  }

  @Get('test-answers/review')
  review() {
    return this.tests.reviewQueue();
  }

  @Get('test-answers/:id/video')
  async answerVideo(@Param('id') id: string, @Res() res: Response) {
    send(res, await this.tests.answerFile(id, 'video'));
  }

  @Get('test-answers/:id/frames/:n')
  async frame(@Param('id') id: string, @Param('n', ParseIntPipe) n: number, @Res() res: Response) {
    send(res, await this.tests.answerFile(id, n));
  }

  @Post('test-answers/:id/override')
  override(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.tests.override(id, body ?? {});
  }

  @Delete('test-answers/:id/override')
  clearOverride(@Param('id') id: string) {
    return this.tests.clearOverride(id);
  }

  @Post('test-answers/:id/rerun')
  @HttpCode(202)
  rerun(@Param('id') id: string) {
    return this.tests.rerun(id);
  }
}
