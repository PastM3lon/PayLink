import { ApiProperty } from '@nestjs/swagger';

export class ApiErrorResponseDto {
  @ApiProperty({ example: 'DUPLICATE_EMAIL' })
  code!: string;

  @ApiProperty({ example: 'An account with this email already exists' })
  message!: string;

  @ApiProperty({
    additionalProperties: true,
    example: { field: 'email' },
    nullable: true,
    type: 'object',
  })
  details!: Record<string, unknown> | null;
}
