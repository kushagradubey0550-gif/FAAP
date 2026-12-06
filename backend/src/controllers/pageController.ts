/** Static pages: About, Terms, Privacy, Contact (app, admin editor, and public web pages). */
import type { Request, Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import type { PageKey } from '../models/StaticPage';
import { getPage, isPageKey, listPages, resetPage, savePage } from '../services/staticPages';
import { AppError } from '../utils/AppError';
import { ok } from '../utils/response';
import { toHtml } from '../utils/simpleText';
import { parse } from '../utils/validate';

const saveSchema = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().max(50_000),
  contactEmail: z
    .union([z.string().trim().toLowerCase().email().max(200), z.literal('')])
    .nullable()
    .optional(),
});

function keyOf(req: Request): PageKey {
  const key = String(req.params.key);
  if (!isPageKey(key)) throw AppError.notFound('Page not found');
  return key;
}

/** GET /api/pages/:key */
export async function get(req: Request, res: Response) {
  return ok(res, await getPage(keyOf(req)));
}

/** GET /api/admin/pages */
export async function adminList(_req: Request, res: Response) {
  return ok(res, await listPages());
}

/** PUT /api/admin/pages/:key {title, body, contactEmail?} */
export async function adminSave(req: Request, res: Response) {
  const key = keyOf(req);
  return ok(res, await savePage(key, parse(saveSchema, req.body), req.user!.id));
}

/** POST /api/admin/pages/:key/reset — back to the built-in text. */
export async function adminReset(req: Request, res: Response) {
  return ok(res, await resetPage(keyOf(req)));
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The small standalone web page used by /p/:key and /p/delete-account. */
function sendWebPage(res: Response, title: string, inner: string) {
  res
    .status(200)
    .set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'")
    .set('Cache-Control', 'public, max-age=300')
    .type('html').send(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · ${esc(env.APP_NAME)}</title>
<style>
body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#fff;color:#1b1e26;line-height:1.6}
main{max-width:720px;margin:0 auto;padding:32px 20px 64px}
h1{font-size:28px;margin:0 0 4px}h2{font-size:20px;margin:28px 0 8px}h3{font-size:17px;margin:20px 0 6px}
.muted{color:#6b7385;font-size:14px;margin-top:0}a{color:#d9472a}
a.btn{display:inline-block;background:#ff6b4a;color:#fff;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:999px}
</style></head><body><main>
<h1>${esc(title)}</h1>
<p class="muted">${esc(env.APP_NAME)}</p>
${inner}
</main></body></html>`);
}

/** GET /p/:key — public web version (e.g. the privacy-policy URL for the Play Store listing). */
export async function publicPage(req: Request, res: Response) {
  const key = String(req.params.key);
  if (key === 'delete-account') return deleteAccountPage(res);
  if (!isPageKey(key)) {
    res.status(404).type('text').send('Not found');
    return;
  }
  const p = await getPage(key);
  const updated = p.updatedAt ? `<p class="muted">Last updated ${p.updatedAt.toISOString().slice(0, 10)}</p>` : '';
  const contact = p.contactEmail
    ? `<p><a class="btn" href="mailto:${esc(p.contactEmail)}">Email ${esc(p.contactEmail)}</a></p>`
    : '';
  sendWebPage(
    res,
    p.title,
    `${updated}
${toHtml(p.body)}
${contact}`,
  );
}

/**
 * GET /p/delete-account — the "delete your account" web page Google Play asks for (readers who no longer
 * have the app). Built from the app name and the Contact page's feedback email set in the admin panel.
 */
async function deleteAccountPage(res: Response) {
  const app = esc(env.APP_NAME);
  const email = (await getPage('contact')).contactEmail;
  const subject = encodeURIComponent(`Delete my ${env.APP_NAME} account`);
  const byEmail = email
    ? `<h2>Without the app</h2>
<p>Email <a href="mailto:${esc(email)}?subject=${subject}">${esc(email)}</a> <strong>from the email address of your account</strong> with the subject "Delete my ${app} account". We delete the account and its data within 30 days and reply to confirm.</p>
<p><a class="btn" href="mailto:${esc(email)}?subject=${subject}">Request deletion by email</a></p>`
    : `<h2>Without the app</h2>
<p>Reinstall ${app}, sign in, and follow the steps above. (Email requests open once a contact address is published on our Contact page.)</p>`;
  sendWebPage(
    res,
    'Delete your account',
    `<h2>In the app</h2>
<ol><li>Open ${app} and sign in.</li><li>Go to <strong>Profile → Delete account</strong>.</li><li>Enter your password and confirm.</li></ol>
<p>Your account is deleted immediately.</p>
${byEmail}
<h2>What is deleted</h2>
<ul><li>Your account, name and email address</li><li>Reading and watching progress, history and favorites</li><li>Likes, ratings, comments, reports and blocked users</li><li>Your streak, badges, settings and push notification tokens</li></ul>
<h2>What is kept</h2>
<ul><li>Replies other readers wrote under your comments stay, under a "Comment deleted" placeholder without your name.</li><li>Anonymous totals, such as how many times an episode was read.</li></ul>
<p class="muted">Downloads and settings stored on your phone are removed when you uninstall the app.</p>`,
  );
}
