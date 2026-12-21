import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../admin/admin.guard';
import { BpGuard } from '../bps/bp.guard';
import { SaveScriptDto } from './dto/save-script.dto';
import { ScriptsService } from './scripts.service';

/** Signed-in brand promoters: what the recording page needs. */
@Controller('scripts')
@UseGuards(BpGuard)
export class ScriptsController {
  constructor(private readonly scripts: ScriptsService) {}

  @Get()
  async list() {
    return (await this.scripts.active()).map(({ id, title, text, language, keywords, keyPoints, recordingMode, updatedAt }) => ({ id, title, text, language, keywords, keyPoints: keyPoints ?? [], recordingMode: recordingMode ?? 'video', updatedAt }));
  }
}

@Controller('admin/scripts')
@UseGuards(AdminGuard)
export class AdminScriptsController {
  constructor(private readonly scripts: ScriptsService) {}

  @Get()
  list() {
    return this.scripts.all();
  }

  @Post()
  create(@Body() dto: SaveScriptDto) {
    return this.scripts.create(dto);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() dto: SaveScriptDto) {
    return this.scripts.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    await this.scripts.remove(id);
  }
}
