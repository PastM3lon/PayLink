import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHmac } from 'node:crypto';
import Decimal from 'decimal.js';
import { ElectroCoAdapter } from './electroco.adapter';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createElectroCoServer } = require('../../../mock-billers/electroco');

const FALLBACK_SIGNING_SECRET = 'electroco-v2-local-dev-secret';

interface CapturedRequest {
  method: string;
  path: string;
  body: string;
  timestamp?: string;
  signature?: string;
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

function headerValue(
  req: http.IncomingMessage,
  name: string,
): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function expectedSignature(request: CapturedRequest): string {
  const secret =
    process.env.ELECTROCO_V2_SIGNING_SECRET?.trim() ||
    FALLBACK_SIGNING_SECRET;
  return createHmac('sha256', secret)
    .update(
      `${request.timestamp}.${request.method}.${request.path}.${request.body}`,
    )
    .digest('hex');
}

describe('ElectroCoAdapter v2 wire contract', () => {
  const adapter = new ElectroCoAdapter();

  it('sends exact v2 fields, integer piasters, and HMAC headers', async () => {
    const requests: CapturedRequest[] = [];
    const server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.from(chunk));
      }
      const body = Buffer.concat(chunks).toString('utf8');
      const path = (req.url || '/').split('?')[0];
      requests.push({
        method: req.method ?? '',
        path,
        body,
        timestamp: headerValue(req, 'x-electroco-timestamp'),
        signature: headerValue(req, 'x-electroco-signature'),
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.method === 'POST' && path === '/inquiry') {
        res.end(
          JSON.stringify({
            meterId: 'MTR-WIRE',
            amountPiasters: 35000,
            currencyCode: 'EGP',
            subscriberName: 'Wire Customer',
          }),
        );
        return;
      }
      if (req.method === 'POST' && path === '/payments') {
        const parsed = JSON.parse(body || '{}') as { txRef?: string };
        res.end(
          JSON.stringify({
            state: 'COMPLETED',
            providerRef: 'ELC-WIRE',
            txRef: parsed.txRef,
          }),
        );
        return;
      }
      if (req.method === 'GET' && path === '/payments/PAY-WIRE/status') {
        res.end(
          JSON.stringify({
            state: 'COMPLETED',
            providerRef: 'ELC-WIRE',
            txRef: 'PAY-WIRE',
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end(
        JSON.stringify({
          errorCode: 'NOT_FOUND',
          errorMessage: 'Route not found',
        }),
      );
    });
    const baseUrl = await listenServer(server);

    try {
      const inquiry = await adapter.inquire({
        billInput: { meterNumber: 'MTR-WIRE' },
        baseUrl,
        timeoutMs: 2_000,
      });
      expect(inquiry.ok).toBe(true);
      if (inquiry.ok) {
        expect(Decimal.isDecimal(inquiry.amount)).toBe(true);
        expect(inquiry.amount.toFixed(2)).toBe('350.00');
        expect(inquiry.customerName).toBe('Wire Customer');
      }

      const payment = await adapter.pay({
        paymentReference: 'PAY-WIRE',
        billInput: { meterNumber: 'MTR-WIRE' },
        amount: new Decimal('352.50'),
        currency: 'EGP',
        baseUrl,
        timeoutMs: 2_000,
      });
      expect(payment).toEqual({
        outcome: 'confirmed',
        billerReference: 'ELC-WIRE',
        paymentReference: 'PAY-WIRE',
      });

      const status = await adapter.queryStatus({
        paymentReference: 'PAY-WIRE',
        baseUrl,
        timeoutMs: 2_000,
      });
      expect(status).toEqual({
        status: 'COMPLETED',
        billerReference: 'ELC-WIRE',
        paymentReference: 'PAY-WIRE',
      });
    } finally {
      await closeServer(server);
    }

    const inquiryRequest = requests.find((request) => request.path === '/inquiry');
    const paymentRequest = requests.find((request) => request.path === '/payments');
    const statusRequest = requests.find((request) =>
      request.path.endsWith('/status'),
    );

    expect(inquiryRequest).toBeDefined();
    expect(paymentRequest).toBeDefined();
    expect(statusRequest).toBeDefined();
    if (!inquiryRequest || !paymentRequest || !statusRequest) {
      return;
    }

    const inquiryBody = JSON.parse(inquiryRequest.body) as Record<
      string,
      unknown
    >;
    const paymentBody = JSON.parse(paymentRequest.body) as Record<
      string,
      unknown
    >;

    expect(Object.keys(inquiryBody)).toEqual(['meterId']);
    expect(inquiryBody).toEqual({ meterId: 'MTR-WIRE' });
    expect(Object.keys(paymentBody)).toEqual([
      'txRef',
      'meterId',
      'amountPiasters',
      'currencyCode',
    ]);
    expect(paymentBody).toEqual({
      txRef: 'PAY-WIRE',
      meterId: 'MTR-WIRE',
      amountPiasters: 35250,
      currencyCode: 'EGP',
    });
    expect(Number.isInteger(paymentBody.amountPiasters)).toBe(true);
    expect(statusRequest.body).toBe('');

    for (const request of requests) {
      expect(request.timestamp).toMatch(/^\d+$/);
      expect(request.signature).toBe(expectedSignature(request));
    }
  });

  it('round-trips through the v2 mock and maps refusals and status queries', async () => {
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

      const payment = await adapter.pay({
        paymentReference: 'PAY-V2-1',
        billInput: { meterNumber: 'MTR-1001' },
        amount: new Decimal('350.00'),
        currency: 'EGP',
        baseUrl,
        timeoutMs: 2_000,
      });
      expect(payment).toEqual({
        outcome: 'confirmed',
        billerReference: expect.stringMatching(/^ELC-/),
        paymentReference: 'PAY-V2-1',
      });

      const status = await adapter.queryStatus({
        paymentReference: 'PAY-V2-1',
        baseUrl,
        timeoutMs: 2_000,
      });
      expect(status).toEqual({
        status: 'COMPLETED',
        billerReference:
          payment.outcome === 'confirmed' ? payment.billerReference : '',
        paymentReference: 'PAY-V2-1',
      });

      const refused = await adapter.pay({
        paymentReference: 'PAY-V2-REFUSED',
        billInput: { meterNumber: 'REFUSED' },
        amount: new Decimal('350.00'),
        currency: 'EGP',
        baseUrl,
        timeoutMs: 2_000,
      });
      expect(refused).toEqual({
        outcome: 'refused',
        code: 'PAYMENT_REFUSED',
        message: expect.any(String),
      });

      const missingMeter = await adapter.inquire({
        billInput: { meterNumber: 'NOT_FOUND' },
        baseUrl,
        timeoutMs: 2_000,
      });
      expect(missingMeter).toEqual({
        ok: false,
        code: 'METER_NOT_FOUND',
        message: expect.any(String),
      });

      const missingStatus = await adapter.queryStatus({
        paymentReference: 'PAY-V2-MISSING',
        baseUrl,
        timeoutMs: 2_000,
      });
      expect(missingStatus).toEqual({
        status: 'UNKNOWN',
        reason: expect.stringContaining('PAYMENT_NOT_FOUND'),
      });
    } finally {
      await closeServer(server);
    }
  });

  it('rejects unsigned requests in the v2 mock', async () => {
    const { server } = createElectroCoServer({ delayMs: 0 });
    const baseUrl = await listenServer(server);

    try {
      const response = await fetch(`${baseUrl}/inquiry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ meterId: 'MTR-UNSIGNED' }),
      });

      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toMatchObject({
        errorCode: 'INVALID_SIGNATURE',
      });
    } finally {
      await closeServer(server);
    }
  });
});
