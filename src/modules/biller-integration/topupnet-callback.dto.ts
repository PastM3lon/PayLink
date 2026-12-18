import { ApiProperty } from '@nestjs/swagger';

export enum TopUpNetCallbackStatus {
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

export class TopUpNetCallbackDto {
  @ApiProperty({ example: 'evt-123e4567-e89b-12d3-a456-426614174000' })
  eventId!: string;

  @ApiProperty({ example: 'PAY-abc123' })
  paymentReference!: string;

  @ApiProperty({ example: 'TOP-A1B2C3D4' })
  billerReference!: string;

  @ApiProperty({ enum: TopUpNetCallbackStatus, example: TopUpNetCallbackStatus.COMPLETED })
  status!: TopUpNetCallbackStatus;

  @ApiProperty({ example: 'TOPUP_FAILED', required: false, nullable: true })
  code!: string | null;

  @ApiProperty({ example: 'Top-up failed at TopUpNet', required: false })
  message!: string | null;

  @ApiProperty({ example: '2026-12-18T10:30:00.000Z' })
  occurredAt!: string;
}
