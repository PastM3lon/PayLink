import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class UploadSettlementFileDto {
  @ApiProperty({ format: 'uuid', description: 'The biller that sent the file' })
  billerId!: string;

  @ApiProperty({
    example: '2026-12-10',
    description: 'Date D: the Egypt calendar day the biller processed the payments',
  })
  fileDate!: string;

  @ApiProperty({
    example: 'payment_reference,amount,status\nPAY-123,350.00,PAID',
    description: 'The CSV text of the settlement file, header line included',
  })
  content!: string;
}

export class ReconciliationDifferenceResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    enum: [
      'FAILED_BUT_PAID_IN_FILE',
      'REFUNDED_BUT_PAID_IN_FILE',
      'MISSING_IN_FILE',
      'UNKNOWN_IN_PAYLINK',
      'AMOUNT_MISMATCH',
      'UNKNOWN_REFERENCE_IN_FILE',
    ],
  })
  type!: string;

  @ApiProperty({ format: 'uuid', nullable: true })
  paymentId!: string | null;

  @ApiProperty()
  paymentReference!: string;

  @ApiProperty({ type: String, nullable: true, example: '350.00' })
  paylinkAmount!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '340.00' })
  fileAmount!: string | null;

  @ApiProperty({ type: String, nullable: true })
  paylinkState!: string | null;

  @ApiProperty({ example: 'PENDING_REVIEW' })
  reviewStatus!: string;
}

export class ReconciliationReportResponseDto {
  @ApiProperty({ format: 'uuid' })
  settlementFileId!: string;

  @ApiProperty({ format: 'uuid' })
  billerId!: string;

  @ApiProperty()
  billerName!: string;

  @ApiProperty({ example: '2026-12-10' })
  fileDate!: string;

  @ApiProperty()
  differenceCount!: number;

  @ApiProperty({ type: ReconciliationDifferenceResponseDto, isArray: true })
  differences!: ReconciliationDifferenceResponseDto[];
}

export class SettlementLineResponseDto {
  @ApiProperty()
  paymentReference!: string;

  @ApiProperty({ example: '350.00' })
  amount!: string;

  @ApiProperty({ example: 'PAID' })
  status!: string;
}

export class SettlementFileResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  billerId!: string;

  @ApiProperty()
  billerName!: string;

  @ApiProperty({ example: '2026-12-10' })
  fileDate!: string;

  @ApiProperty({ format: 'date-time' })
  receivedAt!: Date;

  @ApiProperty({ type: SettlementLineResponseDto, isArray: true })
  lines!: SettlementLineResponseDto[];
}

export class ReconciliationRunResponseDto {
  @ApiProperty({ format: 'uuid' })
  settlementFileId!: string;

  @ApiProperty()
  differenceCount!: number;

  @ApiProperty({ type: ReconciliationDifferenceResponseDto, isArray: true })
  differences!: Array<Omit<ReconciliationDifferenceResponseDto, 'id' | 'reviewStatus'>>;

  @ApiProperty({
    type: [String],
    description: 'Unknown payments that became Completed (AC-3)',
  })
  completed!: string[];

  @ApiProperty({
    type: [String],
    description: 'Unknown payments that became Failed, then Refunded (AC-4)',
  })
  refunded!: string[];
}

export class FileDateQueryDto {
  @ApiProperty({ example: '2026-12-10' })
  fileDate!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  billerId?: string;
}
