import { Module } from '@nestjs/common';
import { BpsModule } from '../bps/bps.module';
import { EventsModule } from '../events/events.module';
import { PromoterProfileController } from './promoters.controller';
import { PromoterProfileService } from './promoter-profile.service';

/** The admin's view of one brand promoter. */
@Module({
  imports: [BpsModule, EventsModule],
  controllers: [PromoterProfileController],
  providers: [PromoterProfileService],
})
export class PromotersModule {}
