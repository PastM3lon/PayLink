import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AccountRole } from '@prisma/client';
import { ApiErrorResponseDto } from '../../shared/api-error.dto';
import type { AuthenticatedRequest } from '../../shared/auth/authenticated-request';
import { Roles } from '../../shared/auth/roles.decorator';
import { DomainError } from '../../shared/domain-error';
import {
  AdminBillerCatalogItemDto,
  AdminBillerServiceDto,
  CreateBillerDto,
  CreateBillerServiceDto,
  DisableCatalogItemDto,
  UpdateBillerDto,
  UpdateBillerServiceDto,
} from './biller-admin.dto';
import { BillerAdminService } from './biller-admin.service';

@Controller('admin/billers')
@ApiTags('Admin Billers')
@ApiSecurity('X-Account-Id')
@Roles(AccountRole.ADMIN)
export class AdminBillerCatalogController {
  constructor(private readonly billerAdmin: BillerAdminService) {}

  @Get()
  @ApiOperation({ summary: 'List all billers and services for administrators' })
  @ApiOkResponse({ type: AdminBillerCatalogItemDto, isArray: true })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  listAll(): Promise<AdminBillerCatalogItemDto[]> {
    return this.billerAdmin.listAllBillers();
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new biller (optionally with initial services)' })
  @ApiBody({ type: CreateBillerDto })
  @ApiCreatedResponse({ type: AdminBillerCatalogItemDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiConflictResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  createBiller(
    @Body() input: CreateBillerDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<AdminBillerCatalogItemDto> {
    return this.billerAdmin.createBiller(
      input,
      this.requireAdminId(request),
      new Date(),
    );
  }

  @Patch(':billerId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Edit an existing biller' })
  @ApiBody({ type: UpdateBillerDto })
  @ApiOkResponse({ type: AdminBillerCatalogItemDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiConflictResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  updateBiller(
    @Param('billerId') billerId: string,
    @Body() input: UpdateBillerDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<AdminBillerCatalogItemDto> {
    return this.billerAdmin.updateBiller(
      billerId,
      input,
      this.requireAdminId(request),
      new Date(),
    );
  }

  @Post(':billerId/disable')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Disable a biller (soft-disable without cascading to services)' })
  @ApiBody({ type: DisableCatalogItemDto, required: false })
  @ApiOkResponse({ type: AdminBillerCatalogItemDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  disableBiller(
    @Param('billerId') billerId: string,
    @Body() input: DisableCatalogItemDto | undefined,
    @Req() request: AuthenticatedRequest,
  ): Promise<AdminBillerCatalogItemDto> {
    return this.billerAdmin.disableBiller(
      billerId,
      input,
      this.requireAdminId(request),
      new Date(),
    );
  }

  @Post(':billerId/services')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a service to an existing biller' })
  @ApiBody({ type: CreateBillerServiceDto })
  @ApiCreatedResponse({ type: AdminBillerServiceDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  addService(
    @Param('billerId') billerId: string,
    @Body() input: CreateBillerServiceDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<AdminBillerServiceDto> {
    return this.billerAdmin.addService(
      billerId,
      input,
      this.requireAdminId(request),
      new Date(),
    );
  }

  @Patch(':billerId/services/:serviceId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Edit an existing biller service' })
  @ApiBody({ type: UpdateBillerServiceDto })
  @ApiOkResponse({ type: AdminBillerServiceDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  updateService(
    @Param('billerId') billerId: string,
    @Param('serviceId') serviceId: string,
    @Body() input: UpdateBillerServiceDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<AdminBillerServiceDto> {
    return this.billerAdmin.updateService(
      billerId,
      serviceId,
      input,
      this.requireAdminId(request),
      new Date(),
    );
  }

  @Post(':billerId/services/:serviceId/disable')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Disable a biller service' })
  @ApiBody({ type: DisableCatalogItemDto, required: false })
  @ApiOkResponse({ type: AdminBillerServiceDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  disableService(
    @Param('billerId') billerId: string,
    @Param('serviceId') serviceId: string,
    @Body() input: DisableCatalogItemDto | undefined,
    @Req() request: AuthenticatedRequest,
  ): Promise<AdminBillerServiceDto> {
    return this.billerAdmin.disableService(
      billerId,
      serviceId,
      input,
      this.requireAdminId(request),
      new Date(),
    );
  }

  private requireAdminId(request: AuthenticatedRequest): string {
    if (!request.account) {
      throw new DomainError(
        'UNAUTHENTICATED',
        'A valid administrator account is required',
        HttpStatus.UNAUTHORIZED,
      );
    }
    return request.account.id;
  }
}
