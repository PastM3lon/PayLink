import { Test } from '@nestjs/testing';
import { BillerProtocol } from '@prisma/client';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { BillerGatewayAdapter } from './biller-gateway.adapter';
import { BillerIntegration } from './biller-integration.service';

describe('BillerGatewayAdapter', () => {
  const billerServiceFind = jest.fn();
  const integrationPay = jest.fn();
  let adapter: BillerGatewayAdapter;
  const originalCallbackUrl = process.env.TOPUPNET_CALLBACK_URL;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        BillerGatewayAdapter,
        {
          provide: PrismaService,
          useValue: { billerService: { findUniqueOrThrow: billerServiceFind } },
        },
        { provide: BillerIntegration, useValue: { pay: integrationPay } },
      ],
    }).compile();
    adapter = moduleRef.get(BillerGatewayAdapter);
  });

  beforeEach(() => {
    billerServiceFind.mockReset();
    integrationPay.mockReset();
    billerServiceFind.mockResolvedValue({
      biller: { protocol: BillerProtocol.REST_JSON },
    });
  });

  afterAll(() => {
    if (originalCallbackUrl === undefined) {
      delete process.env.TOPUPNET_CALLBACK_URL;
    } else {
      process.env.TOPUPNET_CALLBACK_URL = originalCallbackUrl;
    }
  });

  const request = {
    paymentReference: 'PAY-1',
    billerServiceId: 'service-1',
    amount: '100.00',
    billInput: { accountNumber: 'account-1' },
  };

  it.each([
    [{ outcome: 'confirmed' }, { outcome: 'confirmed' }],
    [{ outcome: 'accepted' }, { outcome: 'accepted' }],
    [
      { outcome: 'refused', code: 'DECLINED', message: 'Payment declined' },
      { outcome: 'refused', reason: 'Payment declined' },
    ],
    [{ outcome: 'unclear', reason: 'No response' }, { outcome: 'unclear' }],
  ])('maps the biller result %#', async (billerResult, expected) => {
    integrationPay.mockResolvedValue(billerResult);

    await expect(adapter.pay(request)).resolves.toEqual(expected);

    expect(billerServiceFind).toHaveBeenCalledWith({
      where: { id: request.billerServiceId },
      select: { biller: { select: { protocol: true } } },
    });
    expect(integrationPay).toHaveBeenCalledWith({
      protocol: BillerProtocol.REST_JSON,
      paymentReference: request.paymentReference,
      billInput: request.billInput,
      amount: new Decimal(request.amount),
      currency: 'EGP',
    });
  });

  it('passes the configured callback URL for TopUpNet', async () => {
    process.env.TOPUPNET_CALLBACK_URL = 'https://paylink.example/callbacks/topupnet';
    billerServiceFind.mockResolvedValue({
      biller: { protocol: BillerProtocol.REST_JSON_ASYNC },
    });
    integrationPay.mockResolvedValue({
      outcome: 'accepted',
      billerReference: 'TOP-1',
      paymentReference: request.paymentReference,
    });

    await expect(adapter.pay(request)).resolves.toEqual({ outcome: 'accepted' });

    expect(integrationPay).toHaveBeenCalledWith({
      protocol: BillerProtocol.REST_JSON_ASYNC,
      paymentReference: request.paymentReference,
      billInput: request.billInput,
      amount: new Decimal(request.amount),
      currency: 'EGP',
      callbackUrl: 'https://paylink.example/callbacks/topupnet',
    });
  });
});
