// S16 (D-31): email confirmation. A fake mailer stands in for Gmail, so no real email is sent.
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../app';
import { closePool, db } from '../../shared/db';
import { hasDb, uniqueEmail } from '../../../test/db';
import { setMailerForTests, type Mail } from './mail';
import { hashToken } from './service';

afterAll(closePool);

const PASSWORD = 'kal-5-baje-meeting';
let sent: Mail[] = [];
let failing = false;

beforeEach(() => {
  sent = [];
  failing = false;
  setMailerForTests(async (mail) => {
    if (failing) throw new Error('smtp down');
    sent.push(mail);
  });
});
afterEach(() => setMailerForTests(undefined));

const tokenOf = (mail: Mail) => {
  const match = /verify-email\?token=([\w-]+)/.exec(mail.text);
  if (!match) throw new Error('no link in the email');
  return match[1];
};
const signIn = (email: string, password = PASSWORD) => request(app).post('/api/auth/sign-in').send({ email, password });
const open = (token: string) => request(app).get(`/api/auth/verify-email?token=${token}`);
/** Moves the last send back, as if a minute had passed. */
const aMinuteLater = (email: string) => db().query("update users set verify_sent_at = now() - interval '2 minutes' where email = $1", [email]);

describe.skipIf(!hasDb)('S16 email confirmation', () => {
  it('S16-1 sign-up emails a link and starts no session; only the token hash is stored', async () => {
    const email = uniqueEmail();
    const res = await request(app).post('/api/auth/register').send({ email, password: PASSWORD });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ email, verify: 'sent' });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(email);
    expect(sent[0].subject).toBe('Confirm your email for Kalender');
    const token = tokenOf(sent[0]);
    expect(sent[0].html).toContain(token);
    const row = await db().query('select verify_token_hash, email_verified_at from users where email = $1', [email]);
    expect(row.rows[0]).toEqual({ verify_token_hash: hashToken(token), email_verified_at: null });
  });

  it('S16-2 sign-in before confirming is refused, but only with the right password', async () => {
    const email = uniqueEmail();
    await request(app).post('/api/auth/register').send({ email, password: PASSWORD });
    const right = await signIn(email);
    expect(right.status).toBe(403);
    expect(right.body.error).toBe('email_not_verified');
    expect(right.headers['set-cookie']).toBeUndefined();
    const wrong = await signIn(email, 'not-the-password');
    expect(wrong.status).toBe(401);
    expect(wrong.body.error).toBe('wrong_credentials');
  });

  it('S16-3 the link confirms the email once; then sign-in works', async () => {
    const email = uniqueEmail();
    await request(app).post('/api/auth/register').send({ email, password: PASSWORD });
    const token = tokenOf(sent[0]);
    const first = await open(token);
    expect(first.status).toBe(303);
    expect(first.headers.location).toBe('/sign-in?verified=1');
    expect((await signIn(email)).status).toBe(200);
    expect((await open(token)).headers.location).toBe('/sign-in?verified=0');
  });

  it('S16-4 a link older than 24 hours, or a made-up one, does not confirm', async () => {
    const email = uniqueEmail();
    await request(app).post('/api/auth/register').send({ email, password: PASSWORD });
    await db().query("update users set verify_expires_at = now() - interval '1 second' where email = $1", [email]);
    expect((await open(tokenOf(sent[0]))).headers.location).toBe('/sign-in?verified=0');
    expect((await open('made-up')).headers.location).toBe('/sign-in?verified=0');
    expect((await request(app).get('/api/auth/verify-email')).headers.location).toBe('/sign-in?verified=0');
    expect((await signIn(email)).status).toBe(403);
  });

  it('S16-5 Send again: same answer for any email, at most once a minute, and the old link stops working', async () => {
    const email = uniqueEmail();
    await request(app).post('/api/auth/register').send({ email, password: PASSWORD });
    const oldToken = tokenOf(sent[0]);

    const tooSoon = await request(app).post('/api/auth/resend-verification').send({ email });
    const unknown = await request(app).post('/api/auth/resend-verification').send({ email: uniqueEmail() });
    expect(tooSoon.status).toBe(202);
    expect(unknown.body).toEqual(tooSoon.body);
    expect(sent).toHaveLength(1);

    await aMinuteLater(email);
    await request(app).post('/api/auth/resend-verification').send({ email });
    expect(sent).toHaveLength(2);
    expect((await open(oldToken)).headers.location).toBe('/sign-in?verified=0');
    expect((await open(tokenOf(sent[1]))).headers.location).toBe('/sign-in?verified=1');

    await aMinuteLater(email);
    await request(app).post('/api/auth/resend-verification').send({ email });
    expect(sent).toHaveLength(2); // a confirmed account gets no more links
  });

  it('S16-6 signing up again: an unconfirmed email gets the new password and link; a confirmed one is taken', async () => {
    const email = uniqueEmail();
    await request(app).post('/api/auth/register').send({ email, password: 'first-password' });
    const soon = await request(app).post('/api/auth/register').send({ email, password: PASSWORD });
    expect(soon.body).toEqual({ email, verify: 'sent' });
    expect(sent).toHaveLength(1); // within a minute nothing changes

    await aMinuteLater(email);
    await request(app).post('/api/auth/register').send({ email, password: PASSWORD });
    expect(sent).toHaveLength(2);
    await open(tokenOf(sent[1]));
    expect((await signIn(email)).status).toBe(200);
    expect((await signIn(email, 'first-password')).status).toBe(401);

    const again = await request(app).post('/api/auth/register').send({ email, password: PASSWORD });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('email_taken');
  });

  it('S16-7 when the email cannot be sent, the account waits and Send again can try later', async () => {
    const email = uniqueEmail();
    failing = true;
    const res = await request(app).post('/api/auth/register').send({ email, password: PASSWORD });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ email, verify: 'failed' });
    expect((await signIn(email)).status).toBe(403);

    failing = false;
    await aMinuteLater(email);
    await request(app).post('/api/auth/resend-verification').send({ email });
    expect(sent).toHaveLength(1);
    await open(tokenOf(sent[0]));
    expect((await signIn(email)).status).toBe(200);
  });

  it('S16-8 without email configured, sign-up signs in at once as before (local runs, CI)', async () => {
    setMailerForTests(null);
    const email = uniqueEmail();
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/register').send({ email, password: PASSWORD });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ email });
    expect((await agent.get('/api/me')).body).toEqual({ email });
  });
});
