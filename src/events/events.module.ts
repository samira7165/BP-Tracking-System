import { Module } from '@nestjs/common';
import { BpsModule } from '../bps/bps.module';
import { AdminEventsController, EventsController } from './events.controller';
import { EventsService } from './events.service';

/** Events, and what each assigned brand promoter has to do there. */
@Module({
  imports: [BpsModule],
  controllers: [EventsController, AdminEventsController],
  providers: [EventsService],
  exports: [EventsService],
})
export class EventsModule {}
