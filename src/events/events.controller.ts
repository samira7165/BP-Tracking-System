import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../admin/admin.guard';
import { BpGuard, CurrentBp } from '../bps/bp.guard';
import { Bp } from '../bps/bp.types';
import { EventsService } from './events.service';

/** The signed-in brand promoter's own events. An admin previewing the page has none. */
@Controller('events')
@UseGuards(BpGuard)
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  list(@CurrentBp() bp: Bp | undefined) {
    return bp ? this.events.mine(bp) : [];
  }

  /** Attendance at the event: the phone's location, sent as { latitude, longitude, accuracy }. */
  @Post(':id/check-in')
  @HttpCode(200)
  checkIn(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentBp() bp: Bp | undefined) {
    if (!bp) throw new ForbiddenException('Only a brand promoter can do this.');
    return this.events.checkIn(id, bp, body ?? {});
  }

  @Put(':id/status')
  setStatus(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentBp() bp: Bp | undefined) {
    if (!bp) throw new ForbiddenException('Only a brand promoter can do this.');
    return this.events.setStatus(id, bp, body ?? {});
  }
}

@Controller('admin/events')
@UseGuards(AdminGuard)
export class AdminEventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  list() {
    return this.events.list();
  }

  @Post()
  create(@Body() body: Record<string, unknown>) {
    return this.events.save(undefined, body ?? {});
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.events.get(id);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.events.save(id, body ?? {});
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    await this.events.remove(id);
  }
}
