import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { SettingsModule } from '../settings/settings.module';
import { AudioExtractorService } from '../transcription/audio-extractor.service';
import { TranscriptionService } from '../transcription/transcription.service';
import { DashboardService } from './dashboard.service';
import { GradingService } from './grading.service';
import { QuestionGeneratorService } from './question-generator.service';
import { AdminTestsController, RegionsController, TestSubmissionsController, TestsController } from './tests.controller';
import { TestsService } from './tests.service';
import { TestsStore } from './tests.store';

/** Standalone exams (multiple choice, written and video questions) and the admin dashboard. */
@Module({
  imports: [AdminModule, SettingsModule],
  controllers: [RegionsController, TestsController, TestSubmissionsController, AdminTestsController],
  providers: [TestsStore, TestsService, GradingService, QuestionGeneratorService, DashboardService, AudioExtractorService, TranscriptionService],
})
export class TestsModule {}
