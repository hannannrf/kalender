// S16: sends the confirmation email through Gmail SMTP with an App Password (SMTP_USER, SMTP_PASS).
import nodemailer, { type Transporter } from 'nodemailer';

export type Mail = { to: string; subject: string; text: string; html: string };
export type Mailer = (mail: Mail) => Promise<void>;

let override: Mailer | null | undefined;
let transport: Transporter | undefined;

/** Tests pass a fake mailer, or null for "not configured"; undefined goes back to the environment. */
export function setMailerForTests(mailer: Mailer | null | undefined): void {
  override = mailer;
}

/**
 * Null when email is not configured: local runs, CI and tests. New accounts are then confirmed at once,
 * so the test accounts keep working. On Vercel the two variables turn confirmation on.
 */
export function mailer(): Mailer | null {
  if (override !== undefined) return override;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass || process.env.VITEST) return null;
  transport ??= nodemailer.createTransport({ service: 'gmail', auth: { user, pass } });
  const t = transport;
  return async (mail) => {
    await t.sendMail({ from: `Kalender <${user}>`, ...mail });
  };
}

/** S16: for /api/health. Says only whether email confirmation is on, never the address. */
export const mailConfigured = (): boolean => mailer() !== null;

export function confirmationMail(to: string, link: string): Mail {
  return {
    to,
    subject: 'Confirm your email for Kalender',
    text: [
      'Open this link to confirm your email and finish creating your Kalender account:',
      '',
      link,
      '',
      'The link works for 24 hours. If you did not create a Kalender account, you can ignore this email.',
    ].join('\n'),
    html: `<p>Open this link to confirm your email and finish creating your Kalender account:</p>
<p><a href="${link}">Confirm my email</a></p>
<p>The link works for 24 hours. If you did not create a Kalender account, you can ignore this email.</p>`,
  };
}
