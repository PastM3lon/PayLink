import { ApiProperty } from '@nestjs/swagger';
import { LedgerEntryType } from '@prisma/client';

export class WalletBalanceResponseDto {
  @ApiProperty({
    description: 'Ledger-derived available amount, serialized as a decimal string',
    example: '647.50',
    type: String,
  })
  availableBalance!: string;

  @ApiProperty({
    description: 'Ledger-derived held amount, serialized as a decimal string',
    example: '352.50',
    type: String,
  })
  heldBalance!: string;
}

export class WalletTransactionEntryResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: LedgerEntryType })
  type!: LedgerEntryType;

  @ApiProperty({ description: 'Exact decimal amount serialized as a string', example: '25.00' })
  amount!: string;

  @ApiProperty({ example: 'Wallet top-up' })
  reason!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ nullable: true, format: 'uuid' })
  paymentId!: string | null;

  @ApiProperty({ nullable: true, format: 'uuid' })
  topUpId!: string | null;
}

export class WalletTransactionsResponseDto {
  @ApiProperty({ type: [WalletTransactionEntryResponseDto] })
  entries!: WalletTransactionEntryResponseDto[];

  @ApiProperty({ example: 1, minimum: 1 })
  page!: number;

  @ApiProperty({ example: 20, maximum: 100, minimum: 1 })
  limit!: number;

  @ApiProperty({ example: 42, minimum: 0 })
  total!: number;

  @ApiProperty({ example: 3, minimum: 0 })
  totalPages!: number;
}
