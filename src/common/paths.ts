import { mkdirSync } from 'fs';
import { join } from 'path';

/** Where videos and the API key are kept. On a host such as Render, point STORAGE_DIR at a permanent disk. */
const STORAGE_DIR = process.env.STORAGE_DIR || process.cwd();

export const UPLOADS_DIR = join(STORAGE_DIR, 'uploads');
export const AUDIO_DIR = join(UPLOADS_DIR, 'audio');
export const SNAPSHOT_DIR = join(UPLOADS_DIR, 'snapshots');
export const LESSON_DIR = join(UPLOADS_DIR, 'lessons');
export const EXAM_DIR = join(UPLOADS_DIR, 'exams');
/** Video answers to standalone exams */
export const ANSWER_DIR = join(UPLOADS_DIR, 'answers');
/** Reference scripts (PDF) brand promoters read for a test */
export const STUDY_DIR = join(UPLOADS_DIR, 'study');
export const FRAME_DIR = join(UPLOADS_DIR, 'frames');
/** Brand promoters' profile pictures */
export const PHOTO_DIR = join(UPLOADS_DIR, 'photos');
export const DATA_DIR = join(STORAGE_DIR, 'data');

export function ensureDirs() {
  for (const dir of [UPLOADS_DIR, AUDIO_DIR, SNAPSHOT_DIR, LESSON_DIR, EXAM_DIR, ANSWER_DIR, STUDY_DIR, FRAME_DIR, PHOTO_DIR, DATA_DIR]) {
    mkdirSync(dir, { recursive: true });
  }
}
