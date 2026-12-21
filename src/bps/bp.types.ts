/** pending: signed up, waiting for an admin; approved: can sign in; blocked: switched off by an admin */
export type BpStatus = 'pending' | 'approved' | 'blocked';
export const BP_STATUSES: BpStatus[] = ['pending', 'approved', 'blocked'];

/** A brand promoter's account. */
export interface Bp {
  id: string;
  name: string;
  /** 11 digits, e.g. 01712345678. What the BP signs in with. */
  phone: string;
  division: string;
  district: string;
  status: BpStatus;
  createdAt: string;
  lastLoginAt?: string;
}
