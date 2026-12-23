/** Standalone exams ("tests" in code, so they do not clash with the course spoken exam routes). */

export type QuestionType = 'mcq' | 'written' | 'video';

/** What one video question is marked on. Without it (older exams) all four skills count. */
export type VideoCheck = 'posture' | 'voice' | 'script';
export const VIDEO_CHECKS: VideoCheck[] = ['posture', 'voice', 'script'];

/** Who marks a written or video answer */
export type Reviewer = 'ai' | 'manual';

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
  /** video: the script or ideal pitch the AI compares with. The BP sees it only with showScript. */
  referenceScript?: string;
  /** video: the BP can read the script while answering */
  showScript?: boolean;
  /** video and written: points that must be covered */
  keyPoints?: string[];
  /** video: brand words that should be used, and words that must not be */
  keywords?: string[];
  bannedWords?: string[];
  videoCheck?: VideoCheck;
  /** video with two or three checks: the marks of each; marks is their sum and videoCheck is left out */
  checkMarks?: Partial<Record<VideoCheck, number>>;
  /** written and video; the AI when left out */
  review?: Reviewer;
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
  /** The lesson of courseId this is the test of. Shown there, not in the list of exams. */
  lessonId?: string;
  /** The final exam of courseId (one per course) */
  courseFinal?: boolean;
  /** Practice made by the AI for this account; nobody else can open it */
  practiceFor?: string;
  /** The reference script brand promoters may read, typed or taken from a Word or text file */
  studyText?: string;
  /** The same as a PDF */
  studyFile?: { file: string; name: string };
  showResults: ShowResults;
  questions: TestQuestion[];
  createdAt: string;
  updatedAt: string;
}

export type SubmissionStatus = 'in_progress' | 'grading' | 'needs_review' | 'done';
export type AnswerStatus = 'pending' | 'queued' | 'processing' | 'done' | 'needs_review';

export type Rating = 'good' | 'fair' | 'poor';

export type Skill = 'accuracy' | 'vocabulary' | 'talkingStyle' | 'presentation';

/** What the AI (and the code) found for one written or video answer. */
export interface Evaluation {
  rubricVersion: string;
  model: string;
  /** 0-100 for the answer as a whole */
  percent: number;
  /** video only: 0-100 per skill. A posture, voice or script question only has the skills it checks. */
  skills?: Partial<Record<Skill, number>>;
  /** a question with several checks: 0-100 for each */
  checkScores?: Partial<Record<VideoCheck, number>>;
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

/** What the page saw while the BP recorded a video answer, in seconds. uploaded: a file was chosen, nothing was watched. */
export interface CameraChecks {
  uploaded?: boolean;
  /** false: the face model could not run on this phone, so face counts are missing */
  faceChecked?: boolean;
  seconds: number;
  noFaceSec: number;
  twoFacesSec: number;
  darkSec: number;
  noisySec: number;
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
  camera?: CameraChecks;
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
  /** The account; empty for attempts from before there were accounts */
  bpId?: string;
  /** An attempt at a practice exam */
  practice?: boolean;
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
