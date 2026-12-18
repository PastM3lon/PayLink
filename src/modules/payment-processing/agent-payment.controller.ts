import {
  Body,
  Controller,
  Headers,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOperation,
  ApiSecurity,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AccountRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../shared/auth/authenticated-request';
import { Roles } from '../../shared/auth/roles.decorator';
import { ApiErrorResponseDto } from '../../shared/api-error.dto';
import { DomainError } from '../../shared/domain-error';
import {
  CreateAgentPaymentDto,
  PaymentResponseDto,
} from './payment.dto';
import { PaymentFlowService } from './payment-flow.service';

@Controller('agent/payments')
@ApiTags('Payments')
@ApiSecurity('X-Account-Id')
@Roles(AccountRole.AGENT)
export class AgentPaymentController {
  constructor(private readonly paymentFlow: PaymentFlowService) {}

  @Post()
  @ApiOperation({ summary: 'Create a payment for a customer as an agent' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique key for safely retrying this exact request',
  })
  @ApiBody({ type: CreateAgentPaymentDto })
  @ApiCreatedResponse({ type: PaymentResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  async create(
    @Req() request: AuthenticatedRequest,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() input: CreateAgentPaymentDto,
  ): Promise<PaymentResponseDto> {
    if (!request.account) {
      throw new DomainError(
        'UNAUTHENTICATED',
        'A valid account identity is required',
        HttpStatus.UNAUTHORIZED,
      );
    }
    if (
      typeof idempotencyKey !== 'string'
      || idempotencyKey.trim().length === 0
    ) {
      throw new DomainError(
        'MISSING_IDEMPOTENCY_KEY',
        'The Idempotency-Key header is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.paymentFlow.createAgentPayment(
      input,
      request.account.id,
      idempotencyKey.trim(),
      new Date(),
    );
  }
}
