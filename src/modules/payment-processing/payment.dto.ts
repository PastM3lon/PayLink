import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentState } from '@prisma/client';

export class CreatePaymentDto {
  @ApiProperty({ format: 'uuid' })
  billerServiceId!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  inquiryId?: string;

  @ApiProperty({
    example: '100.00',
    pattern: '^[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)$',
  })
  amount!: string;

  @ApiProperty({ type: Object, additionalProperties: true })
  billInput!: Record<string, unknown>;
}

export class CreateAgentPaymentDto extends CreatePaymentDto {
  @ApiProperty({ format: 'uuid' })
  customerId!: string;
}

export class PaymentResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  reference!: string;

  @ApiProperty({ enum: PaymentState })
  state!: PaymentState;

  @ApiProperty({ example: '100.00' })
  amount!: string;

  @ApiProperty({ example: '2.50' })
  fee!: string;

  @ApiProperty({ example: '102.50' })
  total!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}
