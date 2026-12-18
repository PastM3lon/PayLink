import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { BillerProtocol } from '@prisma/client';
import Decimal from 'decimal.js';
import { DomainError } from '../../shared/domain-error';
import { CONFIGURATION_KEYS, type ConfigurationService } from '../configuration';
import { AquaCoAdapter } from './aquaco.adapter';
import { BillerAdapterFactory } from './biller-adapter.factory';
import type { BillerAdapter } from './biller-adapter.interface';
import { BillerIntegration } from './biller-integration.service';
import { ElectroCoAdapter } from './electroco.adapter';
import { TopUpNetAdapter } from './topupnet.adapter';
import { TopUpNetCallbackService } from './topupnet-callback.service';
import { TopUpNetCallbackStatus } from './topupnet-callback.dto';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createElectroCoServer } = require('../../../mock-billers/electroco');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createAquaCoServer } = require('../../../mock-billers/aquaco');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createTopUpNetServer } = require('../../../mock-billers/topupnet');

function listenServer(server: http.Server): Promise<string> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

describe('Biller Integration Adapters, Factory, and Facade', () => {
  describe('ElectroCoAdapter (against ElectroCo mock server)', () => {
    const adapter = new ElectroCoAdapter();

    it('inquires, pays, and queries status with Decimal amounts', async () => {
      const { server } = createElectroCoServer({ delayMs: 0 });
      const baseUrl = await listenServer(server);

      try {
        const inquiry = await adapter.inquire({
          billInput: { meterNumber: 'MTR-1001' },
          baseUrl,
          timeoutMs: 2_000,
        });
        expect(inquiry).toEqual({
          ok: true,
          amount: new Decimal('350.00'),
          currency: 'EGP',
          customerName: 'Demo ElectroCo Customer',
          rawInput: { meterNumber: 'MTR-1001' },
        });
        if (inquiry.ok) {
          expect(Decimal.isDecimal(inquiry.amount)).toBe(true);
          expect(inquiry.amount.toFixed(2)).toBe('350.00');
        }

        const missing = await adapter.inquire({
          billInput: { meterNumber: 'NOT_FOUND' },
          baseUrl,
          timeoutMs: 2_000,
        });
        expect(missing).toEqual({
          ok: false,
          code: 'METER_NOT_FOUND',
          message: expect.any(String),
        });

        const payOk = await adapter.pay({
          paymentReference: 'PAY-ELC-1',
          billInput: { meterNumber: 'MTR-1001' },
          amount: new Decimal('350'),
          currency: 'EGP',
          baseUrl,
          timeoutMs: 2_000,
        });
        expect(payOk).toEqual({
          outcome: 'confirmed',
          billerReference: expect.stringMatching(/^ELC-/),
          paymentReference: 'PAY-ELC-1',
        });

        const status = await adapter.queryStatus({
          paymentReference: 'PAY-ELC-1',
          baseUrl,
          timeoutMs: 2_000,
        });
        expect(status).toEqual({
          status: 'COMPLETED',
          billerReference:
            payOk.outcome === 'confirmed' ? payOk.billerReference : '',
          paymentReference: 'PAY-ELC-1',
        });

        const notFoundStatus = await adapter.queryStatus({
          paymentReference: 'PAY-MISSING',
          baseUrl,
          timeoutMs: 2_000,
        });
        expect(notFoundStatus).toEqual({
          status: 'UNKNOWN',
          reason: expect.stringContaining('PAYMENT_NOT_FOUND'),
        });
      } finally {
        await closeServer(server);
      }
    });

    it('maps 404/422 to refused and timeout to unclear (then queryStatus finds COMPLETED)', async () => {
      const { server } = createElectroCoServer({ delayMs: 200 });
      const baseUrl = await listenServer(server);

      try {
        const timedOutPay = await adapter.pay({
          paymentReference: 'PAY-ELC-TIMEOUT',
          billInput: { meterNumber: 'MTR-2002' },
          amount: new Decimal('350.00'),
          currency: 'EGP',
          baseUrl,
          timeoutMs: 50,
        });
        expect(timedOutPay).toEqual({
          outcome: 'unclear',
          reason: expect.stringContaining('timed out'),
        });

        // Wait for the slow mock biller to finish processing the request
        await new Promise((resolve) => setTimeout(resolve, 250));

        const reQuery = await adapter.queryStatus({
          paymentReference: 'PAY-ELC-TIMEOUT',
          baseUrl,
          timeoutMs: 1_000,
        });
        expect(reQuery).toEqual({
          status: 'COMPLETED',
          billerReference: expect.stringMatching(/^ELC-/),
          paymentReference: 'PAY-ELC-TIMEOUT',
        });

        const refused = await adapter.pay({
          paymentReference: 'PAY-ELC-REFUSED',
          billInput: { meterNumber: 'REFUSED' },
          amount: new Decimal('350.00'),
          currency: 'EGP',
          baseUrl,
          timeoutMs: 1_000,
        });
        expect(refused).toEqual({
          outcome: 'refused',
          code: 'PAYMENT_REFUSED',
          message: expect.any(String),
        });

        const meterMissing = await adapter.pay({
          paymentReference: 'PAY-ELC-404',
          billInput: { meterNumber: 'NOT_FOUND' },
          amount: new Decimal('350.00'),
          currency: 'EGP',
          baseUrl,
          timeoutMs: 1_000,
        });
        expect(meterMissing).toEqual({
          outcome: 'refused',
          code: 'METER_NOT_FOUND',
          message: expect.any(String),
        });
      } finally {
        await closeServer(server);
      }
    });

    it('rejects numeric JSON amounts instead of coercing JS numbers', async () => {
      const server = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            meterNumber: 'MTR-1',
            amount: 350,
            currency: 'EGP',
            customerName: 'Bad Number',
          }),
        );
      });
      const baseUrl = await listenServer(server);

      try {
        const result = await adapter.inquire({
          billInput: { meterNumber: 'MTR-1' },
          baseUrl,
          timeoutMs: 1_000,
        });
        expect(result).toEqual({
          ok: false,
          code: 'INVALID_BILLER_RESPONSE',
          message: expect.any(String),
        });
      } finally {
        await closeServer(server);
      }
    });
  });

  describe('AquaCoAdapter (against AquaCo SOAP mock server)', () => {
    const adapter = new AquaCoAdapter();

    it('performs InquireBill, PayBill, and QueryStatus via SOAP/XML', async () => {
      const { server } = createAquaCoServer({
        minDelayMs: 0,
        maxDelayMs: 0,
        errorCode: '',
      });
      const baseUrl = await listenServer(server);

      try {
        const inquiry = await adapter.inquire({
          billInput: { waterAccountNumber: 'WTR-101' },
          baseUrl,
          timeoutMs: 2_000,
        });
        expect(inquiry).toEqual({
          ok: true,
          amount: new Decimal('120.00'),
          currency: 'EGP',
          customerName: 'Demo AquaCo Customer',
          rawInput: { waterAccountNumber: 'WTR-101' },
        });

        const payResult = await adapter.pay({
          paymentReference: 'PAY-AQU-1',
          billInput: { waterAccountNumber: 'WTR-101' },
          amount: new Decimal('120.00'),
          currency: 'EGP',
          baseUrl,
          timeoutMs: 2_000,
        });
        expect(payResult).toEqual({
          outcome: 'confirmed',
          billerReference: expect.stringMatching(/^AQU-/),
          paymentReference: 'PAY-AQU-1',
        });

        const statusResult = await adapter.queryStatus({
          paymentReference: 'PAY-AQU-1',
          baseUrl,
          timeoutMs: 2_000,
        });
        expect(statusResult).toEqual({
          status: 'COMPLETED',
          billerReference:
            payResult.outcome === 'confirmed' ? payResult.billerReference : '',
          paymentReference: 'PAY-AQU-1',
        });
      } finally {
        await closeServer(server);
      }
    });

    it.each([
      'ACCOUNT_NOT_FOUND',
      'INVALID_AMOUNT',
      'ACCOUNT_SUSPENDED',
      'PAYMENT_REFUSED',
    ])('maps SOAP Fault %s to refused/FAILED even on HTTP 500', async (faultCode) => {
      const server = http.createServer((_req, res) => {
        const xml = `<?xml version="1.0" encoding="utf-8"?>
          <soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
            <soap:Body>
              <soap:Fault>
                <faultcode>${faultCode}</faultcode>
                <faultstring>Simulated ${faultCode}</faultstring>
              </soap:Fault>
            </soap:Body>
          </soap:Envelope>`;
        res.writeHead(500, { 'Content-Type': 'text/xml' });
        res.end(xml);
      });
      const baseUrl = await listenServer(server);

      try {
        const payResult = await adapter.pay({
          paymentReference: 'PAY-AQU-FAULT',
          billInput: { waterAccountNumber: 'WTR-101' },
          amount: new Decimal('120.00'),
          currency: 'EGP',
          baseUrl,
          timeoutMs: 2_000,
        });
        expect(payResult).toEqual({
          outcome: 'refused',
          code: faultCode,
          message: `Simulated ${faultCode}`,
        });

        const statusResult = await adapter.queryStatus({
          paymentReference: 'PAY-AQU-FAULT',
          baseUrl,
          timeoutMs: 2_000,
        });
        expect(statusResult).toEqual({
          status: 'FAILED',
          paymentReference: 'PAY-AQU-FAULT',
          code: faultCode,
          message: `Simulated ${faultCode}`,
        });
      } finally {
        await closeServer(server);
      }
    });

    it('maps AquaCo timeout and raw HTTP 500 to unclear/UNKNOWN', async () => {
      const { server } = createAquaCoServer({
        minDelayMs: 0,
        maxDelayMs: 0,
        errorCode: 'SERVER_ERROR',
      });
      const baseUrl = await listenServer(server);

      try {
        const pay500 = await adapter.pay({
          paymentReference: 'PAY-AQU-500',
          billInput: { waterAccountNumber: 'WTR-101' },
          amount: new Decimal('120.00'),
          currency: 'EGP',
          baseUrl,
          timeoutMs: 1_000,
        });
        expect(pay500.outcome).toBe('unclear');

        const status500 = await adapter.queryStatus({
          paymentReference: 'PAY-AQU-500',
          baseUrl,
          timeoutMs: 1_000,
        });
        expect(status500.status).toBe('UNKNOWN');
      } finally {
        await closeServer(server);
      }

      const slowServer = createAquaCoServer({
        minDelayMs: 200,
        maxDelayMs: 200,
        errorCode: '',
      }).server;
      const slowUrl = await listenServer(slowServer);
      try {
        const payTimeout = await adapter.pay({
          paymentReference: 'PAY-AQU-TIMEOUT',
          billInput: { waterAccountNumber: 'WTR-101' },
          amount: new Decimal('120.00'),
          currency: 'EGP',
          baseUrl: slowUrl,
          timeoutMs: 40,
        });
        expect(payTimeout.outcome).toBe('unclear');
      } finally {
        await closeServer(slowServer);
      }
    });
  });

  describe('TopUpNetAdapter (against TopUpNet mock server)', () => {
    const adapter = new TopUpNetAdapter();
    const originalCallbackEnv = process.env.TOPUPNET_CALLBACK_URL;

    afterEach(() => {
      if (originalCallbackEnv === undefined) {
        delete process.env.TOPUPNET_CALLBACK_URL;
      } else {
        process.env.TOPUPNET_CALLBACK_URL = originalCallbackEnv;
      }
    });

    it('throws DomainError OPERATION_NOT_SUPPORTED for inquire and queryStatus without HTTP call', async () => {
      await expect(
        adapter.inquire({
          billInput: { phoneNumber: '01012345678' },
          baseUrl: 'http://127.0.0.1:1',
          timeoutMs: 100,
        }),
      ).rejects.toMatchObject({
        code: 'OPERATION_NOT_SUPPORTED',
      });

      await expect(
        adapter.queryStatus({
          paymentReference: 'PAY-TOP-1',
          baseUrl: 'http://127.0.0.1:1',
          timeoutMs: 100,
        }),
      ).rejects.toMatchObject({
        code: 'OPERATION_NOT_SUPPORTED',
      });
    });

    it('throws a clear config error if neither input.callbackUrl nor TOPUPNET_CALLBACK_URL is set', async () => {
      delete process.env.TOPUPNET_CALLBACK_URL;

      await expect(
        adapter.pay({
          paymentReference: 'PAY-TOP-NOCB',
          billInput: { phoneNumber: '01012345678' },
          amount: new Decimal('50.00'),
          currency: 'EGP',
          baseUrl: 'http://127.0.0.1:4003',
          timeoutMs: 1_000,
        }),
      ).rejects.toBeInstanceOf(DomainError);
    });

    it('accepts payment, uses TOPUPNET_CALLBACK_URL fallback, and triggers duplicate callback when enabled', async () => {
      const receivedCallbacks: Array<Record<string, unknown>> = [];
      const callbackServer = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          receivedCallbacks.push(
            JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<
              string,
              unknown
            >,
          );
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        });
      });
      const callbackBaseUrl = await listenServer(callbackServer);
      process.env.TOPUPNET_CALLBACK_URL = `${callbackBaseUrl}/callbacks/topupnet`;

      const { server: topUpServer } = createTopUpNetServer({
        callbackDelayMs: 30,
        callbackOutcome: 'COMPLETED',
        duplicateCallback: true,
      });
      const baseUrl = await listenServer(topUpServer);

      try {
        const result = await adapter.pay({
          paymentReference: 'PAY-TOP-1',
          billInput: { phoneNumber: '01012345678' },
          amount: new Decimal('100.00'),
          currency: 'EGP',
          baseUrl,
          timeoutMs: 1_000,
        });
        expect(result).toEqual({
          outcome: 'accepted',
          billerReference: expect.stringMatching(/^TOP-/),
          paymentReference: 'PAY-TOP-1',
        });

        await new Promise((resolve) => setTimeout(resolve, 200));

        expect(receivedCallbacks).toHaveLength(2);
        expect(receivedCallbacks[0]).toEqual({
          eventId: expect.any(String),
          paymentReference: 'PAY-TOP-1',
          billerReference:
            result.outcome === 'accepted' ? result.billerReference : '',
          status: 'COMPLETED',
          code: null,
          message: expect.any(String),
          occurredAt: expect.any(String),
        });
        expect(receivedCallbacks[1]).toEqual(receivedCallbacks[0]);

        const invalidPhone = await adapter.pay({
          paymentReference: 'PAY-TOP-BAD',
          billInput: { phoneNumber: 'INVALID_PHONE' },
          amount: new Decimal('100.00'),
          currency: 'EGP',
          baseUrl,
          timeoutMs: 1_000,
          callbackUrl: `${callbackBaseUrl}/callbacks/topupnet`,
        });
        expect(invalidPhone).toEqual({
          outcome: 'refused',
          code: 'INVALID_PHONE',
          message: expect.any(String),
        });
      } finally {
        await closeServer(topUpServer);
        await closeServer(callbackServer);
      }
    });
  });

  describe('BillerAdapterFactory', () => {
    const electroCo = new ElectroCoAdapter();
    const aquaCo = new AquaCoAdapter();
    const topUpNet = new TopUpNetAdapter();
    const factory = new BillerAdapterFactory(electroCo, aquaCo, topUpNet);

    it('returns the right adapter for REST_JSON, SOAP_XML, and REST_JSON_ASYNC', () => {
      expect(factory.getAdapter(BillerProtocol.REST_JSON)).toBe(electroCo);
      expect(factory.getAdapter(BillerProtocol.SOAP_XML)).toBe(aquaCo);
      expect(factory.getAdapter(BillerProtocol.REST_JSON_ASYNC)).toBe(topUpNet);
    });

    it('throws DomainError for unsupported protocol BATCH_CSV', () => {
      expect(() => factory.getAdapter(BillerProtocol.BATCH_CSV)).toThrow(
        DomainError,
      );
    });
  });

  describe('BillerIntegration facade', () => {
    it('reads biller.timeout_seconds from ConfigurationService and passes timeoutMs to the adapter', async () => {
      const mockAdapter: BillerAdapter = {
        inquire: jest.fn().mockResolvedValue({
          ok: true,
          amount: new Decimal('350.00'),
          currency: 'EGP',
          customerName: 'Test Customer',
          rawInput: { meterNumber: 'MTR-1' },
        }),
        pay: jest.fn().mockResolvedValue({
          outcome: 'confirmed',
          billerReference: 'ELC-1',
          paymentReference: 'PAY-1',
        }),
        queryStatus: jest.fn().mockResolvedValue({
          status: 'COMPLETED',
          billerReference: 'ELC-1',
          paymentReference: 'PAY-1',
        }),
      };

      const configuration = {
        getDuration: jest.fn((key: string) =>
          Promise.resolve(
            key === CONFIGURATION_KEYS.biller.topUpNetTransportTimeoutSeconds
              ? 60
              : 10,
          ),
        ),
      } as unknown as ConfigurationService;

      const factory = {
        getAdapter: jest.fn().mockReturnValue(mockAdapter),
      } as unknown as BillerAdapterFactory;

      const facade = new BillerIntegration(configuration, factory);

      await facade.inquire({
        protocol: BillerProtocol.REST_JSON,
        billInput: { meterNumber: 'MTR-1' },
        baseUrl: 'http://electroco.local',
      });
      expect(configuration.getDuration).toHaveBeenCalledWith(
        CONFIGURATION_KEYS.biller.timeoutSeconds,
      );
      expect(factory.getAdapter).toHaveBeenCalledWith(BillerProtocol.REST_JSON);
      expect(mockAdapter.inquire).toHaveBeenCalledWith({
        billInput: { meterNumber: 'MTR-1' },
        baseUrl: 'http://electroco.local',
        timeoutMs: 10_000,
      });

      await facade.pay({
        protocol: BillerProtocol.REST_JSON,
        paymentReference: 'PAY-1',
        billInput: { meterNumber: 'MTR-1' },
        amount: new Decimal('350.00'),
        currency: 'EGP',
        baseUrl: 'http://electroco.local',
      });
      expect(mockAdapter.pay).toHaveBeenCalledWith({
        paymentReference: 'PAY-1',
        billInput: { meterNumber: 'MTR-1' },
        amount: new Decimal('350.00'),
        currency: 'EGP',
        baseUrl: 'http://electroco.local',
        timeoutMs: 10_000,
      });

      await facade.pay({
        protocol: BillerProtocol.SOAP_XML,
        paymentReference: 'PAY-2',
        billInput: { accountNumber: 'AQUA-1' },
        amount: new Decimal('350.00'),
        currency: 'EGP',
        baseUrl: 'http://aquaco.local',
      });
      expect(mockAdapter.pay).toHaveBeenLastCalledWith({
        paymentReference: 'PAY-2',
        billInput: { accountNumber: 'AQUA-1' },
        amount: new Decimal('350.00'),
        currency: 'EGP',
        baseUrl: 'http://aquaco.local',
        timeoutMs: 10_000,
      });

      await facade.pay({
        protocol: BillerProtocol.REST_JSON_ASYNC,
        paymentReference: 'PAY-TOP-1',
        billInput: { phoneNumber: '01012345678' },
        amount: new Decimal('50.00'),
        currency: 'EGP',
        baseUrl: 'http://topupnet.local',
      });
      expect(mockAdapter.pay).toHaveBeenLastCalledWith({
        paymentReference: 'PAY-TOP-1',
        billInput: { phoneNumber: '01012345678' },
        amount: new Decimal('50.00'),
        currency: 'EGP',
        baseUrl: 'http://topupnet.local',
        timeoutMs: 60_000,
      });

      await facade.queryStatus({
        protocol: BillerProtocol.REST_JSON,
        paymentReference: 'PAY-1',
        baseUrl: 'http://electroco.local',
      });
      expect(mockAdapter.queryStatus).toHaveBeenCalledWith({
        paymentReference: 'PAY-1',
        baseUrl: 'http://electroco.local',
        timeoutMs: 10_000,
      });
    });
  });
});

describe('TopUpNetCallbackService', () => {
  const mockPrisma = {
    billerCallback: {
      findFirst: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 'callback-1' }),
    },
    payment: {
      findUnique: jest.fn(),
    },
    billerResponseLog: {
      create: jest.fn().mockResolvedValue({}),
    },
  };

  const mockPaymentFlow = {
    processBillerCallback: jest.fn(),
  };

  let service: TopUpNetCallbackService;

  beforeEach(() => {
    jest.clearAllMocks();
    // Reset the create mock to return a default value
    mockPrisma.billerCallback.create.mockResolvedValue({ id: 'callback-1' });
    mockPrisma.billerResponseLog.create.mockResolvedValue({});
    service = new TopUpNetCallbackService(
      mockPrisma as never,
      mockPaymentFlow as never,
    );
  });

  const baseDto = {
    eventId: 'evt-123',
    paymentReference: 'PAY-TOP-1',
    billerReference: 'TOP-ABC123',
    status: TopUpNetCallbackStatus.COMPLETED,
    code: null,
    message: 'Top-up completed successfully',
    occurredAt: '2026-12-18T10:30:00.000Z',
  };

  const now = new Date('2026-12-18T10:30:00.000Z');

  it('ignores duplicate eventId and logs as IGNORED', async () => {
    mockPrisma.billerCallback.findFirst.mockResolvedValue({
      id: 'existing-callback-id',
      paymentId: 'payment-1',
      paymentReference: 'PAY-TOP-1',
      result: 'evt-123',
    });

    const result = await service.handleCallback(baseDto, now);

    expect(result.outcome).toBe('IGNORED');
    expect(result.ignoreReason).toBe('Duplicate eventId');
    expect(result.applied).toBe(false);
    expect(mockPrisma.billerCallback.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          outcome: 'IGNORED',
          ignoreReason: 'Duplicate eventId',
        }),
      }),
    );
  });

  it('ignores callback for unknown paymentReference and logs as IGNORED', async () => {
    mockPrisma.billerCallback.findFirst.mockResolvedValue(null);
    mockPrisma.payment.findUnique.mockResolvedValue(null);

    const result = await service.handleCallback(baseDto, now);

    expect(result.outcome).toBe('IGNORED');
    expect(result.ignoreReason).toBe('Unknown paymentReference');
    expect(result.applied).toBe(false);
    expect(mockPrisma.billerCallback.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          paymentId: null,
          outcome: 'IGNORED',
          ignoreReason: 'Unknown paymentReference',
        }),
      }),
    );
  });

  it('ignores callback for already COMPLETED payment and logs as IGNORED', async () => {
    mockPrisma.billerCallback.findFirst.mockResolvedValue(null);
    mockPrisma.payment.findUnique.mockResolvedValue({
      id: 'payment-1',
      reference: 'PAY-TOP-1',
      state: 'COMPLETED',
    });

    const result = await service.handleCallback(baseDto, now);

    expect(result.outcome).toBe('IGNORED');
    expect(result.ignoreReason).toBe('Payment already in COMPLETED state');
    expect(result.paymentState).toBe('COMPLETED');
    expect(result.applied).toBe(false);
  });

  it('ignores callback for FAILED payment and logs as IGNORED', async () => {
    mockPrisma.billerCallback.findFirst.mockResolvedValue(null);
    mockPrisma.payment.findUnique.mockResolvedValue({
      id: 'payment-1',
      reference: 'PAY-TOP-1',
      state: 'FAILED',
    });

    const result = await service.handleCallback(baseDto, now);

    expect(result.outcome).toBe('IGNORED');
    expect(result.ignoreReason).toBe('Payment already in FAILED state');
    expect(result.paymentState).toBe('FAILED');
    expect(result.applied).toBe(false);
  });

  it('ignores callback for REFUNDED payment and logs as IGNORED', async () => {
    mockPrisma.billerCallback.findFirst.mockResolvedValue(null);
    mockPrisma.payment.findUnique.mockResolvedValue({
      id: 'payment-1',
      reference: 'PAY-TOP-1',
      state: 'REFUNDED',
    });

    const result = await service.handleCallback(baseDto, now);

    expect(result.outcome).toBe('IGNORED');
    expect(result.ignoreReason).toBe('Payment already in REFUNDED state');
    expect(result.paymentState).toBe('REFUNDED');
    expect(result.applied).toBe(false);
  });

  it('ignores callback for REJECTED payment and logs as IGNORED', async () => {
    mockPrisma.billerCallback.findFirst.mockResolvedValue(null);
    mockPrisma.payment.findUnique.mockResolvedValue({
      id: 'payment-1',
      reference: 'PAY-TOP-1',
      state: 'REJECTED',
    });

    const result = await service.handleCallback(baseDto, now);

    expect(result.outcome).toBe('IGNORED');
    expect(result.ignoreReason).toBe('Payment already in REJECTED state');
    expect(result.paymentState).toBe('REJECTED');
    expect(result.applied).toBe(false);
  });

  it('ignores callback for FUNDS_HELD payment and logs as IGNORED', async () => {
    mockPrisma.billerCallback.findFirst.mockResolvedValue(null);
    mockPrisma.payment.findUnique.mockResolvedValue({
      id: 'payment-1',
      reference: 'PAY-TOP-1',
      state: 'FUNDS_HELD',
    });

    const result = await service.handleCallback(baseDto, now);

    expect(result.outcome).toBe('IGNORED');
    expect(result.ignoreReason).toBe('Payment not yet sent to biller (FUNDS_HELD)');
    expect(result.paymentState).toBe('FUNDS_HELD');
    expect(result.applied).toBe(false);
  });

  it('ignores callback for INITIATED payment and logs as IGNORED', async () => {
    mockPrisma.billerCallback.findFirst.mockResolvedValue(null);
    mockPrisma.payment.findUnique.mockResolvedValue({
      id: 'payment-1',
      reference: 'PAY-TOP-1',
      state: 'INITIATED',
    });

    const result = await service.handleCallback(baseDto, now);

    expect(result.outcome).toBe('IGNORED');
    expect(result.ignoreReason).toBe('Callback not applicable for state INITIATED');
    expect(result.paymentState).toBe('INITIATED');
    expect(result.applied).toBe(false);
  });

  it('applies COMPLETED callback for SENT_TO_BILLER payment', async () => {
    mockPrisma.billerCallback.findFirst.mockResolvedValue(null);
    mockPrisma.payment.findUnique.mockResolvedValue({
      id: 'payment-1',
      reference: 'PAY-TOP-1',
      state: 'SENT_TO_BILLER',
    });
    mockPaymentFlow.processBillerCallback.mockResolvedValue({
      applied: true,
      paymentState: 'COMPLETED',
    });
    mockPrisma.billerCallback.create.mockResolvedValue({
      id: 'callback-1',
      paymentId: 'payment-1',
      paymentReference: 'PAY-TOP-1',
      result: 'evt-123',
      outcome: 'APPLIED',
      ignoreReason: null,
      receivedAt: now,
    });

    const result = await service.handleCallback(baseDto, now);

    expect(result.outcome).toBe('APPLIED');
    expect(result.applied).toBe(true);
    expect(result.paymentState).toBe('COMPLETED');
    expect(mockPaymentFlow.processBillerCallback).toHaveBeenCalledWith(
      'PAY-TOP-1',
      'TOP-ABC123',
      'COMPLETED',
      'Top-up completed successfully',
      now,
    );
    expect(mockPrisma.billerResponseLog.create).toHaveBeenCalled();
  });

  it('applies FAILED callback for SENT_TO_BILLER payment', async () => {
    const failedDto = { ...baseDto, status: TopUpNetCallbackStatus.FAILED, code: 'TOPUP_FAILED', message: 'Top-up failed at TopUpNet' };
    mockPrisma.billerCallback.findFirst.mockResolvedValue(null);
    mockPrisma.payment.findUnique.mockResolvedValue({
      id: 'payment-1',
      reference: 'PAY-TOP-1',
      state: 'SENT_TO_BILLER',
    });
    mockPaymentFlow.processBillerCallback.mockResolvedValue({
      applied: true,
      paymentState: 'REFUNDED',
    });
    mockPrisma.billerCallback.create.mockResolvedValue({
      id: 'callback-1',
      paymentId: 'payment-1',
      paymentReference: 'PAY-TOP-1',
      result: 'evt-123',
      outcome: 'APPLIED',
      ignoreReason: null,
      receivedAt: now,
    });

    const result = await service.handleCallback(failedDto, now);

    expect(result.outcome).toBe('APPLIED');
    expect(result.applied).toBe(true);
    expect(result.paymentState).toBe('REFUNDED');
    expect(mockPaymentFlow.processBillerCallback).toHaveBeenCalledWith(
      'PAY-TOP-1',
      'TOP-ABC123',
      'FAILED',
      'Top-up failed at TopUpNet',
      now,
    );
  });

  it('logs callback to BillerResponseLog', async () => {
    mockPrisma.billerCallback.findFirst.mockResolvedValue(null);
    mockPrisma.payment.findUnique.mockResolvedValue({
      id: 'payment-1',
      reference: 'PAY-TOP-1',
      state: 'SENT_TO_BILLER',
    });
    mockPaymentFlow.processBillerCallback.mockResolvedValue({
      applied: true,
      paymentState: 'COMPLETED',
    });
    mockPrisma.billerCallback.create.mockResolvedValue({
      id: 'callback-1',
    });

    await service.handleCallback(baseDto, now);

    expect(mockPrisma.billerResponseLog.create).toHaveBeenCalledWith({
      data: {
        paymentId: 'payment-1',
        callType: 'PAYMENT',
        attemptNumber: 1,
        request: JSON.stringify(baseDto),
        response: JSON.stringify({ applied: true, paymentState: 'COMPLETED' }),
        receivedAt: now,
      },
    });
  });

  it('hard case #6: duplicate success callback is ignored and logged', async () => {
    // First callback - applied
    mockPrisma.billerCallback.findFirst.mockResolvedValueOnce(null);
    mockPrisma.payment.findUnique.mockResolvedValueOnce({
      id: 'payment-1',
      reference: 'PAY-TOP-1',
      state: 'SENT_TO_BILLER',
    });
    mockPaymentFlow.processBillerCallback.mockResolvedValueOnce({
      applied: true,
      paymentState: 'COMPLETED',
    });
    mockPrisma.billerCallback.create.mockResolvedValueOnce({
      id: 'callback-1',
      outcome: 'APPLIED',
    });

    const firstResult = await service.handleCallback(baseDto, now);
    expect(firstResult.applied).toBe(true);
    expect(firstResult.outcome).toBe('APPLIED');

    // Second callback with same eventId - should be ignored
    mockPrisma.billerCallback.findFirst.mockResolvedValueOnce({
      id: 'callback-1',
      paymentId: 'payment-1',
      paymentReference: 'PAY-TOP-1',
      result: 'evt-123',
    });
    mockPrisma.billerCallback.create.mockResolvedValueOnce({
      id: 'callback-2',
      outcome: 'IGNORED',
    });

    const secondResult = await service.handleCallback(baseDto, now);
    expect(secondResult.applied).toBe(false);
    expect(secondResult.outcome).toBe('IGNORED');
    expect(secondResult.ignoreReason).toBe('Duplicate eventId');
  });

  it('serializes concurrent callbacks with the same eventId', async () => {
    let callbackSaved = false;
    let processCalls = 0;
    let callbackLogCount = 0;
    let signalProcessingStarted!: () => void;
    let releaseFirstCallback!: () => void;
    const processingStarted = new Promise<void>((resolve) => {
      signalProcessingStarted = resolve;
    });
    const firstCallbackGate = new Promise<void>((resolve) => {
      releaseFirstCallback = resolve;
    });

    mockPrisma.billerCallback.findFirst.mockImplementation(async () =>
      callbackSaved
        ? {
            id: 'callback-1',
            paymentId: 'payment-1',
            paymentReference: 'PAY-TOP-1',
            result: 'evt-123',
          }
        : null,
    );
    mockPrisma.payment.findUnique.mockResolvedValue({
      id: 'payment-1',
      reference: 'PAY-TOP-1',
      state: 'SENT_TO_BILLER',
    });
    mockPaymentFlow.processBillerCallback.mockImplementation(async () => {
      processCalls += 1;
      signalProcessingStarted();
      await firstCallbackGate;
      return { applied: true, paymentState: 'COMPLETED' };
    });
    mockPrisma.billerCallback.create.mockImplementation(async () => {
      callbackSaved = true;
      callbackLogCount += 1;
      return { id: `callback-${callbackLogCount}` };
    });

    const first = service.handleCallback(baseDto, now);
    await processingStarted;

    const duplicate = service.handleCallback(baseDto, now);
    releaseFirstCallback();

    const [firstResult, duplicateResult] = await Promise.all([
      first,
      duplicate,
    ]);

    expect(firstResult.outcome).toBe('APPLIED');
    expect(duplicateResult.outcome).toBe('IGNORED');
    expect(duplicateResult.ignoreReason).toBe('Duplicate eventId');
    expect(processCalls).toBe(1);
    expect(callbackLogCount).toBe(2);
  });
});
