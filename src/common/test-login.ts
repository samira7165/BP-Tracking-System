import { Request } from 'express';

/**
 * TEST_LOGIN=true in .env: the sign-in buttons work with an empty password, for trying things out.
 * Only for a browser on the same computer, and never on a hosted server, even if the setting gets there by mistake.
 */
export function testLoginAllowed(req: Request): boolean {
  if (process.env.TEST_LOGIN?.trim() !== 'true' || process.env.RENDER || process.env.NODE_ENV === 'production') return false;
  if (req.headers['x-forwarded-for'] || req.headers.forwarded) return false;
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
}
