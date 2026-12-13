/** Date-of-birth helpers (the server checks the same rules; see backend/src/utils/age.ts). */

export const ADULT_AGE = 18;
export const MIN_SIGNUP_AGE = 13;

export interface DobParts {
  day: string;
  month: string;
  year: string;
}

export const EMPTY_DOB: DobParts = { day: '', month: '', year: '' };

const pad = (n: number) => String(n).padStart(2, '0');

/** Today's date at UTC midnight (birthdays are compared by calendar date). */
function todayUtc(now = new Date()) {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Whole years between a YYYY-MM-DD birth date and today. */
export function ageFromIso(iso: string, now = new Date()): number {
  const [y, m, d] = iso.split('-').map(Number);
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age -= 1;
  return age;
}

/** Validates the three fields; returns the date as YYYY-MM-DD or a message for the reader. */
export function parseDob(p: DobParts): { iso: string } | { error: string } {
  if (!p.day.trim() || !p.month.trim() || !p.year.trim()) return { error: 'Enter your full date of birth.' };
  const day = Number(p.day);
  const month = Number(p.month);
  const year = Number(p.year);
  if (![day, month, year].every(Number.isInteger) || p.year.trim().length !== 4) {
    return { error: 'Enter the day, month and a 4-digit year.' };
  }
  const t = Date.UTC(year, month - 1, day);
  const d = new Date(t);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return { error: "That date doesn't exist." };
  }
  if (t > todayUtc()) return { error: "Your date of birth can't be in the future." };
  if (year < new Date().getFullYear() - 120) return { error: 'Check the year of birth.' };
  return { iso: `${year}-${pad(month)}-${pad(day)}` };
}
