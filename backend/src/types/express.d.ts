import type { UserRole } from '../models/User';

export interface AuthUser {
  id: string;
  role: UserRole;
  /** How the request authenticated (the ingest CLI uses a key instead of a user token). */
  via?: 'token' | 'ingest-key';
}

declare global {
  namespace Express {
    interface Request {
      /** Set by the auth middleware when a valid access token is present. */
      user?: AuthUser;
    }
  }
}
