import { Module } from '@nestjs/common';
import { BpsModule } from '../bps/bps.module';
import { SettingsModule } from '../settings/settings.module';
import { AudioExtractorService } from '../transcription/audio-extractor.service';
import { TranscriptionService } from '../transcription/transcription.service';
import { DashboardService } from './dashboard.service';
import { GradingService } from './grading.service';
import { OwnSubmissionGuard } from './own-submission.guard';
import { PracticeService } from './practice.service';
import { QuestionGeneratorService } from './question-generator.service';
import { AdminTestsController, PracticeController, RegionsController, TestSubmissionsController, TestsController } from './tests.controller';
import { TestsService } from './tests.service';
import { TestsStore } from './tests.store';

/** Standalone exams (multiple choice, written and video questions) and the admin dashboard. */
@Module({
  imports: [BpsModule, SettingsModule],
  controllers: [RegionsController, TestsController, PracticeController, TestSubmissionsController, AdminTestsController],
  providers: [TestsStore, TestsService, PracticeService, OwnSubmissionGuard, GradingService, QuestionGeneratorService, DashboardService, AudioExtractorService, TranscriptionService],
})
export class TestsModule {}
