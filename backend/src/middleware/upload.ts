import crypto from 'node:crypto';
import fs from 'node:fs';
import multer from 'multer';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';

fs.mkdirSync(env.UPLOAD_TMP_DIR, { recursive: true });

/** PDF uploads stream to a temp file on disk (they can be up to PDF_MAX_SIZE_MB). */
export const pdfUpload = multer({
  storage: multer.diskStorage({
    destination: env.UPLOAD_TMP_DIR,
    filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}.pdf`),
  }),
  limits: { fileSize: env.PDF_MAX_SIZE_MB * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const isPdf = file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf');
    if (isPdf) cb(null, true);
    else cb(AppError.badRequest('Only PDF files are allowed'));
  },
}).single('pdf');

/** Small images (cover, banner, thumbnail) are kept in memory and normalized by sharp. */
export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok = file.mimetype.startsWith('image/');
    if (ok) cb(null, true);
    else cb(AppError.badRequest('Only image files are allowed'));
  },
}).single('image');
