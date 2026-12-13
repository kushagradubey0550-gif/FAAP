/**
 * Static pages with built-in default texts. The defaults describe what the app really does with
 * data; the owner reviews and edits them in the admin panel (Pages) before release.
 */
import { Types } from 'mongoose';
import { env } from '../config/env';
import { PAGE_KEYS, StaticPage, type PageKey } from '../models/StaticPage';

export interface PageView {
  key: PageKey;
  title: string;
  body: string;
  contactEmail: string | null;
  /** null = never edited (default text). */
  updatedAt: Date | null;
}

const DEFAULT_TITLES: Record<PageKey, string> = {
  about: 'About',
  terms: 'Terms of Use',
  privacy: 'Privacy Policy',
  contact: 'Contact & feedback',
};

function defaultBody(key: PageKey, app: string): string {
  switch (key) {
    case 'about':
      return `${app} brings comics and video episodes together in one place.

- Read comics in vertical (webtoon) or page-by-page mode, with zoom
- Watch video episodes, with autoplay of the next one
- Download episodes to read or watch offline
- Sign in to keep your progress, favorites and settings in sync across devices
- Get notified when your favorite series have new episodes

Thanks for reading!`;

    case 'terms':
      return `By using ${app} you agree to these terms.

## Using the app
You can read and watch without an account. Some features (syncing, comments, likes, ratings and notifications about your favorites) need a free account. Keep your password private; you are responsible for what happens with your account.

## Content
The comics and videos in ${app} belong to their creators and are provided for personal viewing only. Don't copy, download outside the app, redistribute or scrape them.

## Comments and behaviour
Comments are visible to other readers together with your name. Don't post anything that is harassing, hateful, sexual, violent, illegal, spam, or that spoils a story without warning. Other readers can report and block you. We may hide or delete comments and suspend accounts that break these rules.

## Ending your account
You can delete your account at any time in Profile → Delete account. We may suspend or close accounts that break these terms.

## No warranty
The app is provided "as is". We work to keep it available and correct, but we can't promise it will always be available, error-free, or that content stays available.

## Changes
We may update these terms. The date of the last change is shown on this page. If you keep using the app after a change, the new terms apply.

## Contact
Questions about these terms? See the Contact page in the app.`;

    case 'privacy':
      return `This policy explains what ${app} collects, why, and the choices you have.

## Without an account
Your reading progress, favorites, settings and downloads stay on your device. Our server receives standard request information (such as IP address, app version and the time of the request) to deliver content and protect the service from abuse.

## With an account
When you create an account we store:
- your name, email address and password (the password only in hashed form)
- your date of birth, to check that you are old enough to use the app (13+) and to turn on mature (18+) series, and whether you turned mature content on
- your reading and watching progress and history, favorites and settings
- your likes, ratings, comments, the reports you send and the people you block
- your notification preferences and, if you allow notifications, a push token for your device
- your reading streak, badges and the last day you used the app

We use this to run the features you use: syncing between devices, comments, notifications and your statistics. Your name is shown next to your comments; your email address and date of birth are never shown to other readers.

## Crash reports
If the app or our server runs into an error, a crash report may be sent to our crash-reporting provider (Sentry). It contains technical details such as the error, device model, operating system and app version. It does not include your name or email address.

## Notifications
Push notifications are delivered through Firebase Cloud Messaging (Google). You can turn them off in Settings or in your phone's settings.

## Service providers
We use providers for hosting, the database, file storage, push notifications and crash reporting. They process data only on our behalf to run the app. We do not sell your data, show ads, or track you across other apps and websites.

## Keeping and deleting data
We keep your account data until you delete your account. You can delete it at any time in Profile → Delete account: your account and all data linked to it (progress, history, favorites, likes, ratings, comments and push tokens) are deleted immediately. Replies other readers wrote under your comments stay, under a "Comment deleted" placeholder. If you no longer have the app, email us from your account's email address (see Contact) and we delete it within 30 days. Anonymous totals, such as how many times an episode was read, are kept. Short-lived server logs are deleted by our hosting provider after a few days.

## Security
Connections to our server are encrypted, passwords are stored hashed, and access to data is limited to what is needed to run the app.

## Changes
We may update this policy. The date of the last change is shown on this page.

## Contact
Questions or requests about your data? See the Contact page in the app.`;

    case 'contact':
      return `Questions, ideas, or found a bug? Send us a message, we read everything.

For a bug, tell us what you were doing and which series or episode it happened on.`;
  }
}

export const isPageKey = (k: string): k is PageKey => (PAGE_KEYS as readonly string[]).includes(k);

export async function getPage(key: PageKey): Promise<PageView> {
  const doc = await StaticPage.findOne({ key }).lean();
  return {
    key,
    title: doc?.title ?? DEFAULT_TITLES[key],
    body: doc?.body ?? defaultBody(key, env.APP_NAME),
    contactEmail: key === 'contact' ? doc?.contactEmail || null : null,
    updatedAt: doc?.updatedAt ?? null,
  };
}

export async function listPages(): Promise<PageView[]> {
  return Promise.all(PAGE_KEYS.map(getPage));
}

export async function savePage(
  key: PageKey,
  input: { title: string; body: string; contactEmail?: string | null },
  adminId: string,
): Promise<PageView> {
  await StaticPage.updateOne(
    { key },
    {
      $set: {
        title: input.title,
        body: input.body,
        ...(Types.ObjectId.isValid(adminId) ? { updatedBy: adminId } : {}),
        ...(key === 'contact' ? { contactEmail: input.contactEmail ?? '' } : {}),
      },
    },
    { upsert: true, runValidators: true },
  );
  return getPage(key);
}

/** Back to the built-in text. */
export async function resetPage(key: PageKey): Promise<PageView> {
  const contact = key === 'contact' ? (await StaticPage.findOne({ key }).lean())?.contactEmail : undefined;
  await StaticPage.deleteOne({ key });
  // Keep the feedback address: it isn't part of the text.
  if (contact)
    await StaticPage.create({
      key,
      title: DEFAULT_TITLES[key],
      body: defaultBody(key, env.APP_NAME),
      contactEmail: contact,
    });
  return getPage(key);
}
