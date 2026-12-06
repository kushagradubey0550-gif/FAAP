/**
 * Basic profanity filter for comments: masks common English swear words (keeps first letter).
 * Deliberately small; moderation (reports + admin) handles the rest.
 */
const WORDS = [
  'fuck', 'fucking', 'fucker', 'motherfucker', 'shit', 'bullshit', 'bitch', 'bastard', 'asshole',
  'dick', 'cunt', 'piss', 'slut', 'whore', 'fag', 'faggot', 'nigger', 'nigga', 'retard',
];
const PATTERN = new RegExp(`\\b(${WORDS.join('|')})s?\\b`, 'gi');

export function maskProfanity(text: string): string {
  return text.replace(PATTERN, (w) => w[0] + '*'.repeat(w.length - 1));
}

/** Trims, normalises line breaks, removes control characters and collapses long blank runs. */
export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200F\u202A-\u202E]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
