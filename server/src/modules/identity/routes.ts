import { Router, type CookieOptions, type Request, type RequestHandler, type Response } from 'express';
import { db } from '../../shared/db';
import { userIdOf, type AuthedRequest } from '../../shared/http';
import { checkEmail, checkPassword } from './domain';
import * as service from './service';

export const COOKIE = 'kalender_session';

const cookieOptions = (): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax', // the browser does not send it on cross-site POSTs, which blocks CSRF on our JSON API
  secure: process.env.VERCEL === '1',
  path: '/',
});

function readToken(req: Request): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === COOKIE) return rest.join('=') || undefined;
  }
  return undefined;
}

function sendSession(res: Response, status: number, session: service.Session) {
  res.cookie(COOKIE, session.token, { ...cookieOptions(), expires: session.expiresAt });
  res.status(status).json({ email: session.email });
}

/** Mounted before requireUser(): the only /api routes a signed-out person can use. */
export const publicRouter = Router();

publicRouter.post('/auth/register', async (req, res) => {
  const email = checkEmail(req.body?.email);
  const password = checkPassword(req.body?.password);
  if (!email.ok || !password.ok) {
    res.status(400).json({
      error: 'invalid',
      fields: { ...(!email.ok && { email: email.error }), ...(!password.ok && { password: password.error }) },
    });
    return;
  }
  const result = await service.registerAccount(db(), email.value, password.value, verifyLink(req));
  if (result.kind === 'taken') {
    res.status(409).json({
      error: 'email_taken',
      fields: { email: 'An account with this email already exists. Sign in instead.' },
    });
    return;
  }
  if (result.kind === 'verify') {
    res.status(201).json({ email: result.email, verify: result.sent ? 'sent' : 'failed' }); // S16: no session until the link is opened
    return;
  }
  sendSession(res, 201, result.session);
});

publicRouter.post('/auth/sign-in', async (req, res) => {
  const email = checkEmail(req.body?.email);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const session = email.ok && password ? await service.signIn(db(), email.value, password) : undefined;
  if (session === 'unverified') {
    res.status(403).json({
      error: 'email_not_verified',
      message: 'Confirm your email first. Open the link we emailed you (check Spam too), then sign in.',
    });
    return;
  }
  if (!session) {
    res.status(401).json({ error: 'wrong_credentials', message: 'Email or password is wrong.' });
    return;
  }
  sendSession(res, 200, session);
});

/** S16: the link is built from Vercel's own host names, never from the request's Host header. Local runs use the request. */
function verifyLink(req: Request) {
  const host = process.env.VERCEL_ENV === 'production' ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL;
  const origin = host ? `https://${host}` : `${req.protocol}://${req.get('host')}`;
  return (token: string) => `${origin}/api/auth/verify-email?token=${token}`;
}

/** S16 "Send again": the same answer whether or not the account exists or needs a link. */
publicRouter.post('/auth/resend-verification', async (req, res) => {
  const email = checkEmail(req.body?.email);
  if (email.ok) await service.resendConfirmation(db(), email.value, verifyLink(req));
  res.status(202).json({ message: 'If this account still needs confirming, a new link is on its way. Check Spam too. You can ask again after a minute.' });
});

/** S16: the link in the email. Opens the sign-in screen with a notice either way. */
publicRouter.get('/auth/verify-email', async (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const ok = token.length > 0 && token.length <= 64 && (await service.confirmEmail(db(), token));
  res.redirect(303, `/sign-in?verified=${ok ? '1' : '0'}`);
});

// Public so that signing out always works, even with an expired session.
publicRouter.post('/auth/sign-out', async (req, res) => {
  const token = readToken(req);
  if (token) await service.signOut(db(), token);
  res.clearCookie(COOKIE, cookieOptions());
  res.status(204).end();
});

/** Sets req.userId from the session cookie, or answers 401. Mounted once on /api by the composition root. */
export function requireUser(): RequestHandler {
  return async (req, res, next) => {
    const token = readToken(req);
    const userId = token ? await service.userIdForToken(db(), token) : undefined;
    if (!userId) {
      res.status(401).json({ error: 'not_signed_in' });
      return;
    }
    (req as AuthedRequest).userId = userId;
    next();
  };
}

/** Mounted after requireUser(). */
export const router = Router();

/** FR-13, MF-07: the password is asked again (S09 Gate 1). Afterwards the cookie is cleared and the session no longer works. */
router.delete('/account', async (req, res) => {
  if ((await service.deleteAccount(db(), userIdOf(req), req.body?.password, new Date())) === 'wrong_password') {
    res.status(403).json({ error: 'wrong_password', fields: { password: 'This password is wrong. Your account is not deleted.' } });
    return;
  }
  res.clearCookie(COOKIE, cookieOptions());
  res.status(204).end();
});

router.get('/me', async (req, res) => {
  const me = await service.me(db(), userIdOf(req));
  if (!me) {
    res.status(401).json({ error: 'not_signed_in' });
    return;
  }
  res.json(me);
});
