import { BadRequestException } from '@nestjs/common';
import { Bp } from '../bps/bp.types';
import { DIVISIONS, isDistrictOf } from '../tests/regions';

/**
 * Who may see a course. No audience = everyone.
 * Otherwise a brand promoter sees it when their division, their district or they themselves are chosen.
 */
export interface CourseAudience {
  divisions: string[];
  /** "Division/District", so two districts with the same name cannot be mixed up */
  districts: string[];
  bpIds: string[];
}

const MAX = { divisions: 8, districts: 64, bpIds: 2000 };

/** May this person see a course with this audience? An admin previewing (no BP) sees everything. */
export function canSee(audience: CourseAudience | undefined, bp: Bp | undefined): boolean {
  if (!audience || !bp) return true;
  return audience.divisions.includes(bp.division) || audience.districts.includes(`${bp.division}/${bp.district}`) || audience.bpIds.includes(bp.id);
}

/** From the course editor: null/undefined or { everyone: true } = everyone; else the chosen places and people. */
export function parseAudience(input: unknown): CourseAudience | undefined {
  if (input === null || input === undefined) return undefined;
  if (typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException('Choose who can see this course.');
  const a = input as Record<string, unknown>;
  if (a.everyone === true) return undefined;
  const pick = (key: keyof typeof MAX) => {
    const v = a[key] ?? [];
    if (!Array.isArray(v) || v.length > MAX[key] || v.some((x) => typeof x !== 'string' || !x || x.length > 100)) throw new BadRequestException('Choose who can see this course.');
    return [...new Set(v as string[])];
  };
  const out: CourseAudience = { divisions: pick('divisions'), districts: pick('districts'), bpIds: pick('bpIds') };
  if (out.divisions.some((d) => !DIVISIONS[d])) throw new BadRequestException('One of the chosen divisions does not exist.');
  if (out.districts.some((x) => !isDistrictOf(x.split('/')[0], x.split('/')[1] ?? ''))) throw new BadRequestException('One of the chosen districts does not exist.');
  if (!out.divisions.length && !out.districts.length && !out.bpIds.length) {
    throw new BadRequestException('Choose at least one division, district or brand promoter, or let everyone see this course.');
  }
  return out;
}

/** The audience as stored: JSON, or NULL for everyone. */
export const audienceFromRow = (value: unknown): CourseAudience | undefined => {
  if (!value) return undefined;
  try {
    const a = JSON.parse(String(value));
    return { divisions: a.divisions ?? [], districts: a.districts ?? [], bpIds: a.bpIds ?? [] };
  } catch {
    return undefined;
  }
};
