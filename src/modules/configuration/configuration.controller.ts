import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Put,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AccountRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../shared/auth/authenticated-request';
import { Roles } from '../../shared/auth/roles.decorator';
import { DomainError } from '../../shared/domain-error';
import { ApiErrorResponseDto } from '../../shared/api-error.dto';
import { ConfigurationService } from './configuration.service';
import {
  ConfigurationSettingDto,
  UpdateConfigurationDto,
} from './configuration.dto';

@Controller('configuration')
@ApiTags('Configuration')
@ApiSecurity('X-Account-Id')
@Roles(AccountRole.SUPPORT, AccountRole.ADMIN)
export class ConfigurationController {
  constructor(private readonly configuration: ConfigurationService) {}

  @Get()
  @ApiOperation({ summary: 'List configuration settings for support and admins' })
  @ApiOkResponse({ type: ConfigurationSettingDto, isArray: true })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  list(): Promise<ConfigurationSettingDto[]> {
    return this.configuration.list();
  }

  @Get(':key')
  @ApiOperation({ summary: 'Read one configuration setting' })
  @ApiOkResponse({ type: ConfigurationSettingDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  get(@Param('key') key: string): Promise<ConfigurationSettingDto> {
    return this.configuration.getSetting(key);
  }

  @Put(':key')
  @HttpCode(HttpStatus.OK)
  @Roles(AccountRole.ADMIN)
  @ApiOperation({ summary: 'Update a configuration setting' })
  @ApiBody({ type: UpdateConfigurationDto })
  @ApiOkResponse({ type: ConfigurationSettingDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  update(
    @Param('key') key: string,
    @Body() input: UpdateConfigurationDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<ConfigurationSettingDto> {
    const adminId = request.account?.id;
    if (!adminId) {
      throw new DomainError(
        'UNAUTHENTICATED',
        'A valid account context is required',
        HttpStatus.UNAUTHORIZED,
      );
    }
    if (typeof input?.value !== 'string') {
      throw new DomainError(
        'CONFIGURATION_INVALID_VALUE',
        'A configuration value is required',
        HttpStatus.BAD_REQUEST,
        { field: 'value' },
      );
    }
    return this.configuration.update(key, input.value, adminId);
  }
}
