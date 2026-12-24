import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../admin/admin.guard';
import { PromoterProfileService } from './promoter-profile.service';

@Controller('admin/bps')
@UseGuards(AdminGuard)
export class PromoterProfileController {
  constructor(private readonly profiles: PromoterProfileService) {}

  /** One brand promoter's profile with their courses, exams, recordings and events. */
  @Get(':id/profile')
  profile(@Param('id') id: string) {
    return this.profiles.profile(id);
  }
}
