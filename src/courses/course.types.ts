import { CourseAudience } from './course-audience';
import { ExamConfig } from './exam.types';

export interface LessonVideo {
  file: string;
  mime: string;
  size: number;
}

export interface Lesson {
  id: string;
  title: string;
  /** Plain text; blank lines start a new paragraph */
  body: string;
  /** YouTube video id, when the lesson uses a YouTube video */
  youtubeId?: string;
  /** An uploaded video, kept in uploads/lessons */
  video?: LessonVideo;
}

export interface Question {
  question: string;
  options: string[];
  /** Index of the right option */
  correct: number;
}

export interface Course {
  id: string;
  title: string;
  description: string;
  /** Only active courses are shown to brand promoters */
  active: boolean;
  /** Who sees it; empty = everyone */
  audience?: CourseAudience;
  /** Percent needed to pass the quiz */
  passMark: number;
  /** AI practice exams each BP gets; 0 = no practice; empty = the default (PRACTICE_PER_COURSE) */
  practiceLimit?: number;
  lessons: Lesson[];
  quiz: Question[];
  /** Spoken exam checked by AI */
  exam: ExamConfig;
  createdAt: string;
  updatedAt: string;
}

export interface Attempt {
  id: string;
  courseId: string;
  bpName: string;
  /** The account; empty for attempts from before there were accounts */
  bpId?: string;
  score: number;
  total: number;
  percent: number;
  passed: boolean;
  answers: number[];
  createdAt: string;
}
