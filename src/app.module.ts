import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AdminModule } from './admin/admin.module';
import { CoursesModule } from './courses/courses.module';
import { JobQueueModule } from './common/job-queue';
import { DatabaseModule } from './database/database.module';
import { RecordingsModule } from './recordings/recordings.module';
import { SettingsModule } from './settings/settings.module';
import { ScriptsModule } from './scripts/scripts.module';
import { TestsModule } from './tests/tests.module';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), DatabaseModule, JobQueueModule, AdminModule, SettingsModule, ScriptsModule, RecordingsModule, CoursesModule, TestsModule],
})
export class AppModule {}
