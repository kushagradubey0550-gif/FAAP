/**
 * Outgoing email. Uses SMTP when SMTP_HOST is set; otherwise (development) prints the
 * message to the log so flows like password reset can be tested without a mail account.
 */
import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/** Messages "sent" during tests, for assertions. */
export const testOutbox: Mail[] = [];

let transporter: Transporter | null = null;
function transport(): Transporter | null {
  if (!env.SMTP_HOST) return null;
  transporter ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
  return transporter;
}

export async function sendMail(mail: Mail): Promise<void> {
  if (env.isTest) {
    testOutbox.push(mail);
    return;
  }
  const t = transport();
  if (!t) {
    if (env.isProd) {
      console.error(`[mail] SMTP is not configured; could not send "${mail.subject}" to ${mail.to}`);
    } else {
      console.log(`\n[mail] (SMTP not configured — printing instead)\nTo: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
    }
    return;
  }
  await t.sendMail({ from: env.MAIL_FROM ?? env.SMTP_USER, ...mail });
}
