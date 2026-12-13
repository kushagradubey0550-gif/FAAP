/** Date-of-birth rules shared by signup, PATCH /me, the admin panel and the mature-content gate. */
import { z } from 'zod';

/** Mature (18+) series need this age. */
export const ADULT_AGE = 18;
/** Youngest age that may create an account (keeps the app out of children's-privacy rules). */
export const MIN_SIGNUP_AGE = 13;
const MAX_AGE = 120;

/** UTC midnight of the latest birth date that is at least `years` old today. */
export function birthCutoff(years: number, now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate()));
}

export function isAdult(dob: Date | null | undefined, now = new Date()): boolean {
  return !!dob && dob.getTime() <= birthCutoff(ADULT_AGE, now).getTime();
}

/** Whole years old today. */
export function ageOf(dob: Date, now = new Date()): number {
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const beforeBirthday =
    now.getUTCMonth() < dob.getUTCMonth() ||
    (now.getUTCMonth() === dob.getUTCMonth() && now.getUTCDate() < dob.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age;
}

export const toIsoDate = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** `YYYY-MM-DD`, a real calendar date, not in the future and not absurdly old. Parses to UTC midnight. */
export const dateOfBirthSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .transform((v, ctx) => {
    const [y, m, d] = v.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
      ctx.addIssue({ code: 'custom', message: "That date doesn't exist" });
      return z.NEVER;
    }
    if (date.getTime() > Date.now()) {
      ctx.addIssue({ code: 'custom', message: "Date of birth can't be in the future" });
      return z.NEVER;
    }
    if (date.getTime() < birthCutoff(MAX_AGE).getTime()) {
      ctx.addIssue({ code: 'custom', message: 'Check the year of birth' });
      return z.NEVER;
    }
    return date;
  });
