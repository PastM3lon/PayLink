import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  BillerProtocol,
  FeeType,
  type Biller,
  type BillerService,
} from '@prisma/client';
import Decimal from 'decimal.js';
import type { ConfigurationService } from '../configuration';
import { AquaCoAdapter } from './aquaco.adapter';
import { BillerAdapterFactory } from './biller-adapter.factory';
import { BillerIntegration } from './biller-integration.service';
import { ElectroCoAdapter } from './electroco.adapter';
import { GasCoAdapter } from './gasco.adapter';
import { TopUpNetAdapter } from './topupnet.adapter';

const gasCoBiller = {
  id: 'biller-gasco',
  name: 'GasCo',
  protocol: BillerProtocol.REST_JSON,
  active: true,
  supportsLiveInquiry: true,
  supportsStatusQuery: true,
  isAsynchronous: false,
} satisfies Biller;

const gasCoService = {
  id: 'service-gasco-natural-gas',
  billerId: gasCoBiller.id,
  name: 'Natural Gas',
  requiredFields: ['accountRef'],
  minAmount: new Decimal('5.00'),
  maxAmount: new Decimal('10000.00'),
  feeType: FeeType.FIXED,
  active: true,
} satisfies BillerService;

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function createGasCoServer(): http.Server {
  const charges = new Map<string, Record<string, unknown>>();

  return http.createServer(async (req, res) => {
    try {
      const path = (req.url || '/').split('?')[0];

      if (req.method === 'POST' && path === '/quote') {
        const raw = await readBody(req);
        const parsed = JSON.parse(raw || '{}') as Record<string, unknown>;
        const accountRef =
          typeof parsed.accountRef === 'string' ? parsed.accountRef.trim() : '';
        if (!accountRef || accountRef === 'GAS-NOT_FOUND') {
          sendJson(res, 404, {
            errorCode: 'ACCOUNT_NOT_FOUND',
            errorMessage: 'GasCo account was not found',
          });
          return;
        }
        sendJson(res, 200, {
          accountRef,
          amountDue: '187.25',
          accountName: 'GasCo Demo Customer',
        });
        return;
      }

      if (req.method === 'POST' && path === '/charge') {
        const raw = await readBody(req);
        const parsed = JSON.parse(raw || '{}') as Record<string, unknown>;
        const transactionRef =
          typeof parsed.transactionRef === 'string'
            ? parsed.transactionRef.trim()
            : '';
        const accountRef =
          typeof parsed.accountRef === 'string' ? parsed.accountRef.trim() : '';
        if (!transactionRef || !accountRef) {
          sendJson(res, 422, {
            errorCode: 'INVALID_REQUEST',
            errorMessage: 'transactionRef and accountRef are required',
          });
          return;
        }
        if (accountRef === 'GAS-REFUSED') {
          sendJson(res, 422, {
            errorCode: 'PAYMENT_REFUSED',
            errorMessage: 'Payment refused by GasCo',
          });
          return;
        }
        const record = {
          transactionRef,
          providerRef: 'GAS-REF-1',
          accountRef,
        };
        charges.set(transactionRef, record);
        sendJson(res, 200, record);
        return;
      }

      const statusMatch = /^\/charges\/([^/]+)$/.exec(path);
      if (req.method === 'GET' && statusMatch) {
        const transactionRef = decodeURIComponent(statusMatch[1]);
        const record = charges.get(transactionRef);
        if (!record) {
          sendJson(res, 404, {
            errorCode: 'PAYMENT_NOT_FOUND',
            errorMessage: 'GasCo payment was not found',
          });
          return;
        }
        sendJson(res, 200, { status: 'COMPLETED', ...record });
        return;
      }

      sendJson(res, 404, {
        errorCode: 'NOT_FOUND',
        errorMessage: 'Route not found',
      });
    } catch (error) {
      sendJson(res, 500, {
        errorCode: 'INTERNAL_ERROR',
        errorMessage: error instanceof Error ? error.message : 'Internal error',
      });
    }
  });
}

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

describe('Hard case #8: adding GasCo needs only an adapter and config', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeEach(async () => {
    expect(gasCoService.billerId).toBe(gasCoBiller.id);
    server = createGasCoServer();
    baseUrl = await listenServer(server);
  });

  afterEach(async () => {
    await closeServer(server);
  });

  it('routes the fourth biller by name and uses its own contract', async () => {
    const gasCoAdapter = new GasCoAdapter();
    const factory = new BillerAdapterFactory(
      new ElectroCoAdapter(),
      new AquaCoAdapter(),
      new TopUpNetAdapter(),
      gasCoAdapter,
    );

    expect(
      factory.getAdapter(gasCoBiller.protocol, gasCoBiller.name),
    ).toBe(gasCoAdapter);

    const configuration = {
      getDuration: jest.fn().mockResolvedValue(10),
    } as unknown as ConfigurationService;
    const facade = new BillerIntegration(configuration, factory);

    const inquiry = await facade.inquire({
      protocol: gasCoBiller.protocol,
      billerName: gasCoBiller.name,
      billInput: { accountRef: 'GAS-1001' },
      baseUrl,
    });
    expect(inquiry).toEqual({
      ok: true,
      amount: new Decimal('187.25'),
      currency: 'EGP',
      customerName: 'GasCo Demo Customer',
      rawInput: { accountRef: 'GAS-1001' },
    });

    const payment = await facade.pay({
      protocol: gasCoBiller.protocol,
      billerName: gasCoBiller.name,
      paymentReference: 'PAY-GAS-1',
      billInput: { accountRef: 'GAS-1001' },
      amount: new Decimal('187.25'),
      currency: 'EGP',
      baseUrl,
    });
    expect(payment).toEqual({
      outcome: 'confirmed',
      billerReference: 'GAS-REF-1',
      paymentReference: 'PAY-GAS-1',
    });

    const status = await facade.queryStatus({
      protocol: gasCoBiller.protocol,
      billerName: gasCoBiller.name,
      paymentReference: 'PAY-GAS-1',
      baseUrl,
    });
    expect(status).toEqual({
      status: 'COMPLETED',
      billerReference: 'GAS-REF-1',
      paymentReference: 'PAY-GAS-1',
    });
  });
});
