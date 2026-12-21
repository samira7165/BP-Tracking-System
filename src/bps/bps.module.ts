import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { BpGuard } from './bp.guard';
import { AdminBpsController, BpController } from './bps.controller';
import { BpsService } from './bps.service';
import { BpsStore } from './bps.store';

/** Brand promoter accounts. Modules with BP pages import this for BpGuard. */
@Module({
  imports: [AdminModule],
  controllers: [BpController, AdminBpsController],
  providers: [BpsStore, BpsService, BpGuard],
  exports: [AdminModule, BpsService, BpGuard],
})
export class BpsModule {}
