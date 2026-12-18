import { BillerProtocol } from '@prisma/client';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { BillerIntegration } from './biller-integration.service';
import { BillerStatusQueryAdapter } from './biller-status-query.adapter';

describe('BillerStatusQueryAdapter', () => {
  let adapter: BillerStatusQueryAdapter;
  let prisma: { billerService: { findUniqueOrThrow: jest.Mock } };
  let integration: { queryStatus: jest.Mock };

  beforeEach(async () => {
    prisma = { billerService: { findUniqueOrThrow: jest.fn() } };
    integration = { queryStatus: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      providers: [
        BillerStatusQueryAdapter,
        { provide: PrismaService, useValue: prisma },
        { provide: BillerIntegration, useValue: integration },
      ],
    }).compile();
    adapter = moduleRef.get(BillerStatusQueryAdapter);
  });

  it('does not query billers that do not support status queries', async () => {
    prisma.billerService.findUniqueOrThrow.mockResolvedValue({
      biller: {
        protocol: BillerProtocol.REST_JSON,
        supportsStatusQuery: false,
      },
    });

    await expect(
      adapter.queryStatus({
        paymentReference: 'pay-1',
        billerServiceId: 'service-1',
      }),
    ).resolves.toMatchObject({ status: 'UNKNOWN' });
    expect(integration.queryStatus).not.toHaveBeenCalled();
  });

  it('delegates supported queries to the biller integration facade', async () => {
    prisma.billerService.findUniqueOrThrow.mockResolvedValue({
      biller: {
        protocol: BillerProtocol.SOAP_XML,
        supportsStatusQuery: true,
      },
    });
    integration.queryStatus.mockResolvedValue({
      status: 'COMPLETED',
      billerReference: 'bill-1',
      paymentReference: 'pay-1',
    });

    await expect(
      adapter.queryStatus({
        paymentReference: 'pay-1',
        billerServiceId: 'service-1',
      }),
    ).resolves.toEqual({ status: 'COMPLETED', billerReference: 'bill-1' });
    expect(integration.queryStatus).toHaveBeenCalledWith({
      protocol: BillerProtocol.SOAP_XML,
      paymentReference: 'pay-1',
    });
  });
});
