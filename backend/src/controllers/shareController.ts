/**
 * Public share pages: /s/series/:id, /s/read/:episodeId, /s/watch/:episodeId.
 * Small HTML pages with link-preview tags (title, description, cover) and an "Open in the app"
 * button. On Android the button is an intent link: it opens the installed app, or falls back to
 * the store link (APP_STORE_URL) / this page. No JavaScript.
 */
import type { Request, Response } from 'express';
import { isValidObjectId } from 'mongoose';
import { env } from '../config/env';
import { Episode, VISIBLE_EPISODE } from '../models/Episode';
import { Series } from '../models/Series';
import { publicUrl } from '../services/storage';
import { baseUrlOf } from '../utils/serializers';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function page(opts: { title: string; description: string; image: string | null; appPath: string; pageUrl: string }) {
  const fallback = env.APP_STORE_URL ?? opts.pageUrl;
  const intent = `intent://${opts.appPath}#Intent;scheme=fap;package=${env.ANDROID_PACKAGE};S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
  const t = esc(opts.title);
  const d = esc(opts.description);
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t} · ${esc(env.APP_NAME)}</title>
<meta name="description" content="${d}">
<meta property="og:type" content="website"><meta property="og:site_name" content="${esc(env.APP_NAME)}">
<meta property="og:title" content="${t}"><meta property="og:description" content="${d}">
<meta property="og:url" content="${esc(opts.pageUrl)}">
${opts.image ? `<meta property="og:image" content="${esc(opts.image)}"><meta name="twitter:card" content="summary_large_image">` : ''}
<style>
body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0d0f14;color:#eef0f5;display:flex;min-height:100vh;align-items:center;justify-content:center}
main{max-width:420px;padding:32px 24px;text-align:center}
img{width:180px;aspect-ratio:2/3;object-fit:cover;border-radius:12px;box-shadow:0 8px 30px #0008}
h1{font-size:22px;margin:20px 0 8px}p{color:#9099ab;line-height:1.5;margin:0 0 24px}
a.btn{display:block;background:#ff6b4a;color:#fff;text-decoration:none;font-weight:700;padding:14px;border-radius:999px;margin-bottom:12px}
a.alt{color:#9099ab;font-size:14px}
</style></head><body><main>
${opts.image ? `<img src="${esc(opts.image)}" alt="">` : ''}
<h1>${t}</h1><p>${d}</p>
<a class="btn" href="${esc(intent)}">Open in the ${esc(env.APP_NAME)} app</a>
<a class="alt" href="fap://${esc(opts.appPath)}">Already installed? Tap here</a>
${env.APP_STORE_URL ? `<p style="margin-top:20px"><a class="alt" href="${esc(env.APP_STORE_URL)}">Get the app</a></p>` : ''}
</main></body></html>`;
}

function send(res: Response, status: number, html: string) {
  res
    .status(status)
    .set('Content-Security-Policy', "default-src 'none'; img-src * data:; style-src 'unsafe-inline'")
    .set('Cache-Control', 'public, max-age=300')
    .type('html')
    .send(html);
}

const notFound = (res: Response) =>
  send(
    res,
    404,
    page({
      title: 'Not found',
      description: "This link doesn't point to anything anymore.",
      image: null,
      appPath: 'home',
      pageUrl: '',
    }),
  );

/** Link previews never show a mature series' title, cover or text; the app checks age and settings. */
const maturePage = (appPath: string, pageUrl: string) =>
  page({
    title: 'Mature content (18+)',
    description: 'Open this link in the app. Adults can turn on "Show mature content" in Settings.',
    image: null,
    appPath,
    pageUrl,
  });

export async function seriesPage(req: Request, res: Response) {
  const id = String(req.params.id);
  if (!isValidObjectId(id)) return notFound(res);
  const s = await Series.findOne({ _id: id, isPublished: true }).lean();
  if (!s) return notFound(res);
  const base = baseUrlOf(req);
  if (s.isMature) return send(res, 200, maturePage(`series/${s._id}`, `${base}/s/series/${s._id}`));
  send(
    res,
    200,
    page({
      title: s.title,
      description: s.description?.slice(0, 200) || `${s.episodeCount} episodes`,
      image: await publicUrl(s.coverKey, base),
      appPath: `series/${s._id}`,
      pageUrl: `${base}/s/series/${s._id}`,
    }),
  );
}

export function episodePage(kind: 'read' | 'watch') {
  return async (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!isValidObjectId(id)) return notFound(res);
    const e = await Episode.findOne({ _id: id, ...VISIBLE_EPISODE }).lean();
    const s = e && (await Series.findOne({ _id: e.seriesId, isPublished: true }).lean());
    if (!e || !s) return notFound(res);
    const base = baseUrlOf(req);
    if (s.isMature) return send(res, 200, maturePage(`${kind}/${e._id}`, `${base}/s/${kind}/${e._id}`));
    send(
      res,
      200,
      page({
        title: `${s.title} · Ep ${e.number}`,
        description: e.title,
        image: (await publicUrl(e.thumbnailKey, base)) ?? (await publicUrl(s.coverKey, base)),
        appPath: `${kind}/${e._id}`,
        pageUrl: `${base}/s/${kind}/${e._id}`,
      }),
    );
  };
}
