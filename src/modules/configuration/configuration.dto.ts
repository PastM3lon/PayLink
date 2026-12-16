import { ApiProperty } from '@nestjs/swagger';

export class UpdateConfigurationDto {
  @ApiProperty({
    description: 'New configuration value; validated according to its key',
    example: '5000.00',
  })
  value!: string;
}

export class ConfigurationSettingDto {
  @ApiProperty()
  key!: string;

  @ApiProperty()
  value!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: Date;
}
