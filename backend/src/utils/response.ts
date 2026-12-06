import type { Response } from 'express';

export interface Pagination {
  page: number;
  limit: number;
  total: number;
}

/** Sends the standard success envelope: { success, data, message, pagination? }. */
export function ok<T>(
  res: Response,
  data: T,
  opts: { message?: string; pagination?: Pagination; status?: number } = {},
) {
  const body: Record<string, unknown> = { success: true, data, message: opts.message ?? '' };
  if (opts.pagination) body.pagination = opts.pagination;
  return res.status(opts.status ?? 200).json(body);
}
