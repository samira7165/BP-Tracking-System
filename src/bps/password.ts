import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'crypto';

const KEY_LENGTH = 32;

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password.normalize('NFC'), salt, KEY_LENGTH, (e, key) => (e ? reject(e) : resolve(key))));

/** "salt:key" in hex. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt)).toString('hex')}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt, key] = stored.split(':').map((x) => Buffer.from(x ?? '', 'hex'));
  if (!key || key.length !== KEY_LENGTH) return false;
  return timingSafeEqual(await derive(password, salt), key);
}

/** Easy to read out over the phone: no 0/O or 1/l. */
export function temporaryPassword(length = 8): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length }, () => letters[randomInt(letters.length)]).join('');
}
