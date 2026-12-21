import { Transcript } from '../recordings/recording.types';

/** The spoken exam of a course, set by the admin. */
export interface ExamConfig {
  enabled: boolean;
  /** What the brand promoter has to do, e.g. "Explain the cashback offer to a customer" */
  task: string;
  /** Points the answer must cover */
  points: string[];
  passMark: number;
  /** Let the brand promoter see the AI's score and feedback */
  showResults: boolean;
  /** "en", "bn" or empty for both */
  language?: string;
}

export type Rating = { rating: 'good' | 'fair' | 'poor'; note: string };

export interface ExamReport {
  score: number;
  passed: boolean;
  summary: string;
  content: { score: number; points: { point: string; covered: boolean; note?: string }[] };
  delivery: { clarity: Rating; confidence: Rating; pace: Rating; fillerWords: Rating };
  bodyLanguage: { gestures: Rating; expression: Rating; posture: Rating; eyeContact: Rating };
  strengths: string[];
  improvements: string[];
  /** Measured by code, not by the AI */
  stats: { words: number; durationSec?: number; wordsPerMinute?: number; fillerCount: number };
  snapshots: { n: number; atSec: number }[];
  model: string;
  generatedAt: string;
}

export type ExamStatus = 'queued' | 'extracting_audio' | 'transcribing' | 'analyzing' | 'done' | 'failed';

export interface ExamAttempt {
  id: string;
  courseId: string;
  courseTitle: string;
  bpName: string;
  /** The account; empty for exams from before there were accounts */
  bpId?: string;
  status: ExamStatus;
  /** The exam as it was when the BP took it */
  exam: ExamConfig;
  video: { file: string; mime: string; size: number };
  transcript?: Transcript;
  report?: ExamReport;
  error?: string;
  needsRetake?: boolean;
  attempts: number;
  queuedAt: string;
  createdAt: string;
  updatedAt: string;
}
