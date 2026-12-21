import { Module } from '@nestjs/common';
import { BpsModule } from '../bps/bps.module';
import { AdminScriptsController, ScriptsController } from './scripts.controller';
import { ScriptsService } from './scripts.service';
import { ScriptsStore } from './scripts.store';

@Module({
  imports: [BpsModule],
  controllers: [ScriptsController, AdminScriptsController],
  providers: [ScriptsStore, ScriptsService],
  exports: [ScriptsService],
})
export class ScriptsModule {}
