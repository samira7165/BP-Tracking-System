/** Standalone exams ("tests" in code, so they do not clash with the course spoken exam routes). */

export type QuestionType = 'mcq' | 'written' | 'video';

export interface TestQuestion {
  id: string;
  type: QuestionType;
  /** What the brand promoter sees */
  prompt: string;
  marks: number;
  /** mcq */
  options?: string[];
  correct?: number;
  /** written: the model answer the AI compares with (never shown to the BP) */
  modelAnswer?: string;
  /** video: the ideal pitch the AI compares with (never shown to the BP) */
  referenceScript?: string;
  /** video and written: points that must be covered */
  keyPoints?: string[];
  /** video: brand words that should be used, and words that must not be */
  keywords?: string[];
  bannedWords?: string[];
}

/** none: BP only sees "submitted"; score: total and pass; full: also marks and feedback per question */
export type ShowResults = 'none' | 'score' | 'full';

export interface Test {
  id: string;
  title: string;
  description: string;
  active: boolean;
  passMark: number;
  /** 0 = no limit */
  maxAttempts: number;
  courseId?: string;
  showResults: ShowResults;
  questions: TestQuestion[];
  createdAt: string;
  updatedAt: string;
}

export type SubmissionStatus = 'in_progress' | 'grading' | 'needs_review' | 'done';
export type AnswerStatus = 'pending' | 'queued' | 'processing' | 'done' | 'needs_review';

export type Rating = 'good' | 'fair' | 'poor';

/** What the AI (and the code) found for one written or video answer. */
export interface Evaluation {
  rubricVersion: string;
  model: string;
  /** 0-100 for the answer as a whole */
  percent: number;
  /** video only: 0-100 per skill */
  skills?: { accuracy: number; vocabulary: number; talkingStyle: number; presentation: number };
  keyPoints?: { point: string; covered: boolean; note?: string }[];
  wrongClaims?: string[];
  /** Measured by code */
  metrics?: {
    words: number;
    durationSec?: number;
    wordsPerMinute?: number;
    fillerCount: number;
    fillers: string[];
    longPauses?: number;
    talkRatio?: number;
    keywordHits?: { keyword: string; said: boolean }[];
    bannedFound?: string[];
  };
  notes?: Record<string, string>;
  presentation?: { eyeContact: Rating; posture: Rating; expression: Rating; grooming: Rating; productVisible: boolean };
  frames?: { n: number; atSec: number }[];
  studentFeedback: string;
  adminFeedback: string;
  generatedAt: string;
}

export interface Override {
  marks: number;
  by: string;
  at: string;
  reason: string;
}

export interface TestAnswer {
  id: string;
  submissionId: string;
  questionId: string;
  type: QuestionType;
  maxMarks: number;
  status: AnswerStatus;
  choice?: number;
  text?: string;
  video?: { file: string; mime: string; size: number };
  transcript?: string;
  evaluation?: Evaluation;
  marks?: number;
  override?: Override;
  error?: string;
  jobAttempts: number;
}

export interface TestSubmission {
  id: string;
  testId: string;
  testTitle: string;
  bpName: string;
  division: string;
  district: string;
  attemptNo: number;
  status: SubmissionStatus;
  passMark: number;
  totalMarks: number;
  maxMarks: number;
  percent?: number;
  passed?: boolean;
  /** The questions as they were when the attempt started */
  questions: TestQuestion[];
  createdAt: string;
  submittedAt?: string;
}
