import { ApiProperty } from '@nestjs/swagger';
import { AuditActorType } from '@prisma/client';

export class AuditRecordResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: AuditActorType })
  actorType!: AuditActorType;

  @ApiProperty({ format: 'uuid', nullable: true })
  actorId!: string | null;

  @ApiProperty()
  action!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty()
  subjectType!: string;

  @ApiProperty({ format: 'uuid' })
  subjectId!: string;

  @ApiProperty({ format: 'uuid', nullable: true })
  ownerAccountId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  amount!: string | null;

  @ApiProperty({ nullable: true })
  oldValue!: string | null;

  @ApiProperty({ nullable: true })
  newValue!: string | null;

  @ApiProperty({ format: 'date-time' })
  occurredAt!: Date;
}
