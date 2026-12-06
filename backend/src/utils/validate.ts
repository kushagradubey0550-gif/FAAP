import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import { AppError } from './AppError';

/** Parses `input` with `schema`, throwing a 400 AppError with field details on failure. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw AppError.badRequest('Validation failed', details);
  }
  return result.data;
}

/** Returns the id unchanged, or throws 404 if it is not a valid ObjectId (avoids CastErrors). */
export function assertObjectId(id: string | undefined, what = 'Resource'): string {
  if (!id || !isValidObjectId(id)) throw AppError.notFound(`${what} not found`);
  return id;
}

/** Shared pagination query schema. */
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
