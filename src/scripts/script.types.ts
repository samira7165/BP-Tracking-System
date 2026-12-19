export interface Script {
  id: string;
  title: string;
  text: string;
  /** ISO-639-1 code, e.g. "en" or "bn". Empty means auto-detect. */
  language?: string;
  /** Words or phrases the brand promoter must say */
  keywords: string[];
  /** What the AI listens for, shown to the BP as a checklist. Optional. */
  keyPoints?: string[];
  /** Only active scripts are shown on the recording page. */
  active: boolean;
  createdAt: string;
  updatedAt: string;
}
