import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { AdminGuard } from '../admin/admin.guard';
import { Bp } from '../bps/bp.types';
import { BpGuard, CurrentBp, mayOpen } from '../bps/bp.guard';
import { CreateRecordingDto } from './dto/create-recording.dto';
import { RecordingsService } from './recordings.service';

/** Signed-in brand promoters send recordings and see whether they arrived, never the result. */
@Controller('recordings')
@UseGuards(BpGuard)
export class RecordingsController {
  constructor(private readonly recordings: RecordingsService) {}

  /**
   * Upload a video for one of the admin's scripts.
   * multipart/form-data fields: video (file), scriptId, scriptVersion?, speaker? (the account's name is used instead)
   */
  @Post()
  @UseInterceptors(FileInterceptor('video'))
  async create(@UploadedFile() file: Express.Multer.File, @Body() dto: CreateRecordingDto, @CurrentBp() bp: Bp | undefined) {
    if (!file) throw new BadRequestException('video file is required (field name: "video")');
    return this.recordings.toPromoter(await this.recordings.create(file, dto, bp));
  }

  /** The signed-in brand promoter's own recordings, newest first. An admin previewing has none. */
  @Get()
  mine(@CurrentBp() bp: Bp | undefined) {
    return bp ? this.recordings.mine(bp) : [];
  }

  @Get(':id')
  async get(@Param('id') id: string, @CurrentBp() bp: Bp | undefined) {
    const rec = await this.recordings.get(id);
    if (!mayOpen(bp, rec.bpId)) throw new NotFoundException(`Recording ${id} not found`);
    return this.recordings.toPromoter(rec);
  }
}

@Controller('admin/recordings')
@UseGuards(AdminGuard)
export class AdminRecordingsController {
  constructor(private readonly recordings: RecordingsService) {}

  @Get()
  list(@Query('eventId') eventId?: string) {
    return this.recordings.list(typeof eventId === 'string' && eventId ? eventId : undefined);
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    return this.recordings.toAdmin(await this.recordings.get(id));
  }

  /** Just the report JSON (handy for other apps). */
  @Get(':id/report')
  async report(@Param('id') id: string) {
    const rec = await this.recordings.get(id);
    if (!rec.report) throw new BadRequestException(`Report not ready yet (status: ${rec.status})`);
    return { id: rec.id, script: rec.script, transcript: rec.transcript?.text, report: rec.report };
  }

  /** Streams the saved video (supports seeking). */
  @Get(':id/video')
  async video(@Param('id') id: string, @Res() res: Response) {
    const rec = await this.recordings.get(id);
    res.type(rec.video.mimeType);
    res.sendFile(rec.video.path);
  }

  /** One of the 3 snapshots the AI looked at. */
  @Get(':id/snapshots/:n')
  async snapshot(@Param('id') id: string, @Param('n', ParseIntPipe) n: number, @Res() res: Response) {
    const rec = await this.recordings.get(id);
    if (![1, 2, 3].includes(n)) throw new NotFoundException();
    res.sendFile(this.recordings.snapshotPath(rec.id, n), (e) => e && !res.headersSent && res.sendStatus(404));
  }

  /** Run transcription + analysis again (e.g. after fixing the API key). */
  @Post(':id/reprocess')
  @HttpCode(202)
  async reprocess(@Param('id') id: string) {
    return this.recordings.toAdmin(await this.recordings.reprocess(id));
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    await this.recordings.remove(id);
  }
}
