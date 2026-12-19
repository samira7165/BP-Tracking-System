import { BadRequestException, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { randomUUID } from 'crypto';
import { diskStorage } from 'multer';
import { extname } from 'path';
import { AdminModule } from '../admin/admin.module';
import { LESSON_DIR, ensureDirs } from '../common/paths';
import { AdminCoursesController, CoursesController } from './courses.controller';
import { CoursesService } from './courses.service';
import { CoursesStore } from './courses.store';

@Module({
  imports: [
    AdminModule,
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        ensureDirs();
        const maxMb = Number(config.get('MAX_UPLOAD_MB')) || 200;
        return {
          storage: diskStorage({
            destination: LESSON_DIR,
            filename: (_req, file, cb) => {
              const ext = extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '') || (file.mimetype.includes('mp4') ? '.mp4' : '.webm');
              cb(null, `${randomUUID()}${ext}`);
            },
          }),
          limits: { fileSize: maxMb * 1024 * 1024 },
          fileFilter: (_req, file, cb) => {
            if (/^video\//.test(file.mimetype)) return cb(null, true);
            cb(new BadRequestException('Only video files can be added to a lesson.'), false);
          },
        };
      },
    }),
  ],
  controllers: [CoursesController, AdminCoursesController],
  providers: [CoursesStore, CoursesService],
})
export class CoursesModule {}
