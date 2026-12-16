import type { Account } from '@prisma/client';

export interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  account?: Account;
}
