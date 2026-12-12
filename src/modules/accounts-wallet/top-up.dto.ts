import type { TopUpMethod } from '@prisma/client';

export interface TopUpRequestDto {
  amount: string;
  method: TopUpMethod;
  targetAccountId?: string;
}
