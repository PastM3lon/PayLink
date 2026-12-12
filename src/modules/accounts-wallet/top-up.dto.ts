import type { TopUpMethod } from '@prisma/client';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class TopUpRequestDto {
  @ApiProperty({
    description: 'Positive top-up amount, represented as an exact decimal string',
    example: '200.00',
    pattern: '^[+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)$',
  })
  amount!: string;

  @ApiProperty({
    description: 'Funding method',
    enum: ['SIMULATED_CARD', 'AGENT_CASH'],
    example: 'SIMULATED_CARD',
  })
  method!: TopUpMethod;

  @ApiPropertyOptional({
    description: 'Required for AGENT_CASH; the customer receiving the funds',
    example: '7f1e2d3c-4b5a-6789-0123-456789abcdef',
    format: 'uuid',
  })
  targetAccountId?: string;
}

export class TopUpResponseDto {
  @ApiProperty({ format: 'uuid' })
  topUpId!: string;

  @ApiProperty({ format: 'uuid' })
  ledgerEntryId!: string;

  @ApiProperty({ format: 'uuid' })
  walletId!: string;

  @ApiProperty({ example: '200.00', type: String })
  amount!: string;

  @ApiProperty({ enum: ['SIMULATED_CARD', 'AGENT_CASH'] })
  method!: TopUpMethod;

  @ApiProperty({ nullable: true, format: 'uuid' })
  agentId!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}
