'use strict';

const http = require('node:http');
const { randomUUID } = require('node:crypto');

function sleep(ms) {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function parsePositiveInt(raw, fallback) {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function createElectroCoServer(options = {}) {
  const getDelayMs = () =>
    options.delayMs !== undefined
      ? options.delayMs
      : parsePositiveInt(process.env.ELECTROCO_DELAY_MS, 0);

  const payments = new Map();

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    try {
      if (req.method === 'GET' && urlPath === '/health') {
        sendJson(res, 200, { status: 'ok', service: 'electroco-mock' });
        return;
      }

      if (req.method === 'POST' && urlPath === '/inquiry') {
        const rawBody = await readRequestBody(req);
        await sleep(getDelayMs());

        let parsed;
        try {
          parsed = JSON.parse(rawBody || '{}');
        } catch {
          sendJson(res, 400, {
            code: 'INVALID_JSON',
            message: 'Request body must be valid JSON',
          });
          return;
        }

        const meterNumber =
          typeof parsed.meterNumber === 'string' ? parsed.meterNumber.trim() : '';
        if (
          !meterNumber ||
          meterNumber === 'NOT_FOUND' ||
          meterNumber === 'METER_NOT_FOUND'
        ) {
          sendJson(res, 404, {
            code: 'METER_NOT_FOUND',
            message: `Meter "${meterNumber || 'unknown'}" was not found`,
          });
          return;
        }

        sendJson(res, 200, {
          meterNumber,
          amount: '350.00',
          currency: 'EGP',
          customerName: 'Demo ElectroCo Customer',
        });
        return;
      }

      if (req.method === 'POST' && urlPath === '/payments') {
        const rawBody = await readRequestBody(req);
        await sleep(getDelayMs());

        let parsed;
        try {
          parsed = JSON.parse(rawBody || '{}');
        } catch {
          sendJson(res, 400, {
            code: 'INVALID_JSON',
            message: 'Request body must be valid JSON',
          });
          return;
        }

        const paymentReference =
          typeof parsed.paymentReference === 'string'
            ? parsed.paymentReference.trim()
            : '';
        const meterNumber =
          typeof parsed.meterNumber === 'string' ? parsed.meterNumber.trim() : '';

        if (
          !meterNumber ||
          meterNumber === 'NOT_FOUND' ||
          meterNumber === 'METER_NOT_FOUND'
        ) {
          sendJson(res, 404, {
            code: 'METER_NOT_FOUND',
            message: `Meter "${meterNumber || 'unknown'}" was not found`,
          });
          return;
        }

        if (
          meterNumber === 'REFUSED' ||
          meterNumber === 'PAYMENT_REFUSED' ||
          parsed.currency !== 'EGP'
        ) {
          const billerReference = `ELC-${randomUUID().slice(0, 8).toUpperCase()}`;
          if (paymentReference) {
            payments.set(paymentReference, {
              status: 'FAILED',
              billerReference,
              paymentReference,
              code: 'PAYMENT_REFUSED',
              message: 'Payment refused by ElectroCo',
            });
          }
          sendJson(res, 422, {
            code: 'PAYMENT_REFUSED',
            message: 'Payment refused by ElectroCo',
          });
          return;
        }

        const existing = paymentReference ? payments.get(paymentReference) : undefined;
        if (existing) {
          if (existing.status === 'FAILED') {
            sendJson(res, 422, {
              code: existing.code || 'PAYMENT_REFUSED',
              message: existing.message || 'Payment refused by ElectroCo',
            });
            return;
          }
          sendJson(res, 200, {
            status: existing.status,
            billerReference: existing.billerReference,
            paymentReference: existing.paymentReference,
          });
          return;
        }

        const billerReference = `ELC-${randomUUID().slice(0, 8).toUpperCase()}`;
        const record = {
          status: 'COMPLETED',
          billerReference,
          paymentReference,
        };
        if (paymentReference) {
          payments.set(paymentReference, record);
        }

        sendJson(res, 200, record);
        return;
      }

      const statusMatch = /^\/payments\/([^/]+)\/status$/.exec(urlPath);
      if (req.method === 'GET' && statusMatch) {
        await sleep(getDelayMs());
        const paymentReference = decodeURIComponent(statusMatch[1]);
        const record = payments.get(paymentReference);
        if (!record) {
          sendJson(res, 404, {
            code: 'PAYMENT_NOT_FOUND',
            message: `Payment "${paymentReference}" was not found`,
          });
          return;
        }
        sendJson(res, 200, record);
        return;
      }

      sendJson(res, 404, {
        code: 'NOT_FOUND',
        message: 'Route not found',
      });
    } catch (error) {
      sendJson(res, 500, {
        code: 'INTERNAL_ERROR',
        message: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  });

  return { server, payments };
}

if (require.main === module) {
  const port = parsePositiveInt(process.env.ELECTROCO_PORT, 4001);
  const { server } = createElectroCoServer();
  server.listen(port, () => {
    console.info(`ElectroCo mock server listening on port ${port}`);
  });
}

module.exports = { createElectroCoServer };
