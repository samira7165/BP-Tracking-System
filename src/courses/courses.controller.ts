import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { AdminGuard } from '../admin/admin.guard';
import { Bp } from '../bps/bp.types';
import { BpGuard, CurrentBp } from '../bps/bp.guard';
import { CourseInput, CoursesService } from './courses.service';

/** Signed-in brand promoters: active courses, lessons, and the quiz (without the right answers). */
@Controller('courses')
@UseGuards(BpGuard)
export class CoursesController {
  constructor(private readonly courses: CoursesService) {}

  @Get()
  list(@CurrentBp() bp: Bp | undefined) {
    return this.courses.listActive(bp);
  }

  @Get(':id')
  get(@Param('id') id: string, @CurrentBp() bp: Bp | undefined) {
    return this.courses.forLearner(id, bp);
  }

  @Get(':id/lessons/:lessonId/video')
  async video(@Param('id') id: string, @Param('lessonId') lessonId: string, @Res() res: Response, @CurrentBp() bp: Bp | undefined) {
    const v = await this.courses.videoFile(id, lessonId, true, bp);
    res.type(v.mime);
    res.sendFile(v.path, (e) => e && !res.headersSent && res.sendStatus(404));
  }

  /** The BP finished this lesson. */
  @Post(':id/lessons/:lessonId/read')
  @HttpCode(200)
  read(@Param('id') id: string, @Param('lessonId') lessonId: string, @CurrentBp() bp: Bp | undefined) {
    return this.courses.markRead(id, lessonId, bp);
  }

  @Post(':id/attempts')
  submit(@Param('id') id: string, @Body() body: { bpName?: unknown; answers?: unknown }, @CurrentBp() bp: Bp | undefined) {
    return this.courses.submit(id, bp?.name ?? body?.bpName, body?.answers, bp?.id, bp);
  }
}

@Controller('admin/courses')
@UseGuards(AdminGuard)
export class AdminCoursesController {
  constructor(private readonly courses: CoursesService) {}

  @Get()
  list() {
    return this.courses.list();
  }

  @Post()
  create(@Body() body: CourseInput) {
    return this.courses.create(body ?? {});
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.courses.get(id);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: CourseInput) {
    return this.courses.update(id, body ?? {});
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    await this.courses.remove(id);
  }

  @Post(':id/lessons/:lessonId/video')
  @UseInterceptors(FileInterceptor('video'))
  setVideo(@Param('id') id: string, @Param('lessonId') lessonId: string, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Choose a video file.');
    return this.courses.setVideo(id, lessonId, file);
  }

  @Delete(':id/lessons/:lessonId/video')
  removeVideo(@Param('id') id: string, @Param('lessonId') lessonId: string) {
    return this.courses.removeVideo(id, lessonId);
  }

  /** Admins can watch lesson videos of hidden courses too. */
  @Get(':id/lessons/:lessonId/video')
  async video(@Param('id') id: string, @Param('lessonId') lessonId: string, @Res() res: Response) {
    const v = await this.courses.videoFile(id, lessonId, false);
    res.type(v.mime);
    res.sendFile(v.path, (e) => e && !res.headersSent && res.sendStatus(404));
  }

  @Get(':id/attempts')
  attempts(@Param('id') id: string) {
    return this.courses.attempts(id);
  }
}
