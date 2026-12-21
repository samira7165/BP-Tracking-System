import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { isDistrictOf } from '../tests/regions';
import { Bp, BP_STATUSES, BpStatus } from './bp.types';
import { BpsStore, BpWithHash } from './bps.store';
import { checkPassword, hashPassword, temporaryPassword } from './password';
import { normalisePhone } from './phone';

export const BP_COOKIE = 'sc_bp';
export const BP_SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_PASSWORD = 6;
/** Wrong passwords allowed per phone number before a break. */
const MAX_WRONG = 8;
const BREAK_MS = 15 * 60 * 1000;
/** Not a number anyone can sign up with, so it is never a real person's account. */
const TEST_PHONE = '01000000000';

/** Brand promoters' accounts: they sign up, an admin approves, then they can sign in. */
@Injectable()
export class BpsService {
  private readonly logger = new Logger(BpsService.name);
  private readonly wrong = new Map<string, { count: number; until: number }>();

  constructor(private readonly store: BpsStore) {}

  // ---------- brand promoters ----------
  async signUp(body: Record<string, unknown>) {
    const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
    if (!name) throw new BadRequestException('Enter your full name.');
    if (name.length > 80) throw new BadRequestException('Your name can be at most 80 characters.');
    const phone = phoneOrFail(body.phone);
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < MIN_PASSWORD) throw new BadRequestException(`Choose a password with at least ${MIN_PASSWORD} characters.`);
    if (password.length > 200) throw new BadRequestException('The password is too long.');
    const division = String(body.division ?? '');
    const district = String(body.district ?? '');
    if (!isDistrictOf(division, district)) throw new BadRequestException('Choose your division and district from the lists.');
    const bp: BpWithHash = { id: randomUUID(), name, phone, division, district, status: 'pending', createdAt: new Date().toISOString(), passwordHash: await hashPassword(password) };
    try {
      await this.store.insert(bp);
    } catch (e) {
      if ((e as { code?: string }).code === 'ER_DUP_ENTRY') throw new ConflictException('This phone number already has an account. Sign in instead, or ask your admin for a new password.');
      throw e;
    }
    this.logger.log(`New brand promoter account waiting for approval: ${bp.id}`);
    return { status: bp.status };
  }

  /** Gives the account and a session token. The same message for a wrong phone and a wrong password. */
  async signIn(body: Record<string, unknown>): Promise<{ bp: Bp; token: string }> {
    const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
    const test = this.testUser();
    if (test && String(body.phone ?? '').trim().toLowerCase() === test.name) {
      this.checkBreak(TEST_PHONE);
      if (!sameText(password, test.password)) {
        this.countWrong(TEST_PHONE);
        throw new UnauthorizedException('Wrong user name or password.');
      }
      this.wrong.delete(TEST_PHONE);
      return this.signInTest();
    }
    const phone = phoneOrFail(body.phone);
    this.checkBreak(phone);
    const found = await this.store.byPhone(phone);
    // The hash is also worked out for unknown numbers, so both take equally long
    const right = await checkPassword(password, found?.passwordHash ?? `${'0'.repeat(32)}:${'0'.repeat(64)}`);
    if (!found || !right) {
      this.countWrong(phone);
      throw new UnauthorizedException('Wrong phone number or password.');
    }
    this.wrong.delete(phone);
    return this.open(found);
  }

  /** TEST_USER and TEST_PASSWORD in the environment: a user name for trying the site out. Off unless both are set. */
  testUser(): { name: string; password: string } | undefined {
    const name = process.env.TEST_USER?.trim().toLowerCase();
    const password = process.env.TEST_PASSWORD?.trim();
    return name && password && password.length >= MIN_PASSWORD ? { name, password } : undefined;
  }

  /** Signs in "Test BP" without a password; made on first use. The controller decides if this is allowed. */
  async signInTest(): Promise<{ bp: Bp; token: string }> {
    if (!(await this.store.byPhone(TEST_PHONE))) {
      await this.store
        .insert({ id: randomUUID(), name: 'Test BP', phone: TEST_PHONE, division: 'Dhaka', district: 'Dhaka', status: 'approved', createdAt: new Date().toISOString(), passwordHash: await hashPassword(randomUUID()) })
        .catch((e) => {
          if (e?.code !== 'ER_DUP_ENTRY') throw e; // two clicks at once
        });
    }
    return this.open((await this.store.byPhone(TEST_PHONE))!);
  }

  private async open(found: BpWithHash): Promise<{ bp: Bp; token: string }> {
    if (found.status === 'pending') throw new ForbiddenException('Your account is waiting for approval. You can sign in after an admin approves it.');
    if (found.status === 'blocked') throw new ForbiddenException('Your account is blocked. Ask your admin.');
    await this.store.signedIn(found.id);
    const expires = String(Date.now() + BP_SESSION_MS);
    return { bp: withoutHash(found), token: `${found.id}.${expires}.${sign(found, expires)}` };
  }

  /** The signed-in account, or undefined. Reads the account each time, so a blocked BP is out at once. */
  async fromToken(token: string | undefined): Promise<Bp | undefined> {
    const [id, expires, signature] = (token ?? '').split('.');
    if (!id || !expires || !signature || !(Number(expires) > Date.now())) return undefined;
    const bp = await this.store.get(id);
    if (!bp || bp.status !== 'approved') return undefined;
    const expected = Buffer.from(sign(bp, expires));
    const given = Buffer.from(signature);
    return given.length === expected.length && timingSafeEqual(given, expected) ? withoutHash(bp) : undefined;
  }

  private checkBreak(phone: string) {
    const w = this.wrong.get(phone);
    if (!w) return;
    if (w.until < Date.now()) this.wrong.delete(phone);
    else if (w.count >= MAX_WRONG) throw new HttpException('Too many wrong passwords. Wait 15 minutes, then try again.', HttpStatus.TOO_MANY_REQUESTS);
  }

  private countWrong(phone: string) {
    if (this.wrong.size > 10000) this.wrong.clear(); // keeps memory small when someone tries many numbers
    this.wrong.set(phone, { count: (this.wrong.get(phone)?.count ?? 0) + 1, until: Date.now() + BREAK_MS });
  }

  // ---------- admin ----------
  list() {
    return this.store.list();
  }

  async get(id: string): Promise<Bp> {
    const bp = await this.store.get(id);
    if (!bp) throw new NotFoundException('This brand promoter does not exist (any more).');
    return withoutHash(bp);
  }

  async setStatus(id: string, status: unknown) {
    if (!BP_STATUSES.includes(status as BpStatus)) throw new BadRequestException('Choose approved, blocked or pending.');
    await this.get(id);
    await this.store.setStatus(id, status as BpStatus);
    return this.get(id);
  }

  /** A new password for a BP who forgot theirs. Shown to the admin once; also signs the BP out everywhere. */
  async resetPassword(id: string) {
    const bp = await this.get(id);
    const password = temporaryPassword();
    await this.store.setPassword(id, await hashPassword(password));
    this.wrong.delete(bp.phone);
    return { password };
  }

  /** Removes the account. Recordings and exam results stay, under the name. */
  async remove(id: string) {
    await this.get(id);
    await this.store.remove(id);
  }
}

/** Signed with the BP's own password hash: a new password ends all sessions, and no server secret is needed. */
const sign = (bp: BpWithHash, expires: string) => createHmac('sha256', `bp-session:${bp.passwordHash}`).update(`${bp.id}.${expires}`).digest('hex');

/** Hashed first: timingSafeEqual needs equal lengths. */
const sameText = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

const withoutHash = ({ passwordHash: _hash, ...bp }: BpWithHash): Bp => bp;

function phoneOrFail(value: unknown): string {
  const phone = normalisePhone(value);
  if (!phone) throw new BadRequestException('Enter an 11-digit mobile number, for example 01712345678.');
  return phone;
}
