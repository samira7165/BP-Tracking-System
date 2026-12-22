import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { randomUUID } from 'crypto';
import { Response } from 'express';
import { diskStorage } from 'multer';
import { extname } from 'path';
import { AdminGuard } from '../admin/admin.guard';
import { Bp } from '../bps/bp.types';
import { BpGuard, CurrentBp } from '../bps/bp.guard';
import { EXAM_DIR, ensureDirs } from '../common/paths';
import { ExamService } from './exam.service';

/** Exam videos go to uploads/exams, not to the lesson folder. */
const examUpload = FileInterceptor('video', {
  storage: diskStorage({
    destination: (_req, _file, cb) => {
      ensureDirs();
      cb(null, EXAM_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '') || (file.mimetype.includes('mp4') ? '.mp4' : '.webm');
      cb(null, `${randomUUID()}${ext}`);
    },
  }),
  // A getter: read when the app starts, because .env is loaded after this file
  get limits() {
    return { fileSize: (Number(process.env.MAX_UPLOAD_MB) || 200) * 1024 * 1024 };
  },
  fileFilter: (_req, file, cb) => {
    if (/^video\//.test(file.mimetype)) return cb(null, true);
    cb(new BadRequestException('Only video files can be sent: the exam checks your body language too.'), false);
  },
});

const send = (res: Response, f: { path: string; mime: string }) => {
  res.type(f.mime);
  res.sendFile(f.path, (e) => e && !res.headersSent && res.sendStatus(404));
};

@Controller('courses/:courseId/exam')
@UseGuards(BpGuard)
export class ExamController {
  constructor(private readonly exams: ExamService) {}

  @Post()
  @UseInterceptors(examUpload)
  submit(@Param('courseId') courseId: string, @UploadedFile() file: Express.Multer.File, @Body() body: { bpName?: unknown }, @CurrentBp() bp: Bp | undefined) {
    if (!file) throw new BadRequestException('Record or choose a video first.');
    return this.exams.create(courseId, bp?.name ?? body?.bpName, file, bp?.id, bp);
  }

  @Get(':id')
  status(@Param('courseId') courseId: string, @Param('id') id: string, @CurrentBp() bp: Bp | undefined) {
    return this.exams.forLearner(courseId, id, bp);
  }
}

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminExamController {
  constructor(private readonly exams: ExamService) {}

  @Get('courses/:courseId/exams')
  list(@Param('courseId') courseId: string) {
    return this.exams.list(courseId);
  }

  @Get('exams/:id')
  get(@Param('id') id: string) {
    return this.exams.get(id);
  }

  @Get('exams/:id/video')
  async video(@Param('id') id: string, @Res() res: Response) {
    send(res, await this.exams.file(id, 'video'));
  }

  @Get('exams/:id/snapshots/:n')
  async snapshot(@Param('id') id: string, @Param('n', ParseIntPipe) n: number, @Res() res: Response) {
    if (![1, 2, 3].includes(n)) throw new NotFoundException();
    send(res, await this.exams.file(id, n));
  }

  @Post('exams/:id/reprocess')
  @HttpCode(202)
  reprocess(@Param('id') id: string) {
    return this.exams.reprocess(id);
  }

  @Delete('exams/:id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    await this.exams.remove(id);
  }
}
