'use strict';

const http = require('node:http');
const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');

const CURRENCY_CODE = 'EGP';

/**
 * Local test/dev fallback only. Deployed environments should set
 * ELECTROCO_V2_SIGNING_SECRET; the adapter uses the same fallback.
 */
const FALLBACK_SIGNING_SECRET = 'electroco-v2-local-dev-secret';

function signingSecret() {
  return (
    process.env.ELECTROCO_V2_SIGNING_SECRET?.trim() || FALLBACK_SIGNING_SECRET
  );
}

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

function headerValue(req, name) {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function verifySignature(req, rawBody, urlPath) {
  const timestamp = headerValue(req, 'x-electroco-timestamp');
  const signature = headerValue(req, 'x-electroco-signature');

  if (typeof timestamp !== 'string' || !/^\d+$/.test(timestamp)) {
    return false;
  }
  if (typeof signature !== 'string' || !/^[0-9a-f]{64}$/.test(signature)) {
    return false;
  }

  const expected = createHmac('sha256', signingSecret())
    .update(`${timestamp}.${req.method}.${urlPath}.${rawBody}`)
    .digest('hex');

  return timingSafeEqual(
    Buffer.from(signature, 'hex'),
    Buffer.from(expected, 'hex'),
  );
}

function parseJsonBody(rawBody) {
  try {
    const parsed = JSON.parse(rawBody || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function isMissingMeter(meterId) {
  return !meterId || meterId === 'NOT_FOUND' || meterId === 'METER_NOT_FOUND';
}

function isRefusedMeter(meterId) {
  return meterId === 'REFUSED' || meterId === 'PAYMENT_REFUSED';
}

function newProviderRef() {
  return `ELC-${randomUUID().slice(0, 8).toUpperCase()}`;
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

      const isInquiry = req.method === 'POST' && urlPath === '/inquiry';
      const isPayment = req.method === 'POST' && urlPath === '/payments';
      const isStatus =
        req.method === 'GET' &&
        /^\/payments\/([^/]+)\/status$/.test(urlPath);

      if (!isInquiry && !isPayment && !isStatus) {
        sendJson(res, 404, {
          errorCode: 'NOT_FOUND',
          errorMessage: 'Route not found',
        });
        return;
      }

      const rawBody = await readRequestBody(req);
      if (!verifySignature(req, rawBody, urlPath)) {
        sendJson(res, 401, {
          errorCode: 'INVALID_SIGNATURE',
          errorMessage: 'ElectroCo v2 request signature is invalid',
        });
        return;
      }

      if (isInquiry) {
        await sleep(getDelayMs());
        const parsed = parseJsonBody(rawBody);
        if (!parsed) {
          sendJson(res, 400, {
            errorCode: 'INVALID_JSON',
            errorMessage: 'Request body must be valid JSON',
          });
          return;
        }

        const meterId =
          typeof parsed.meterId === 'string' ? parsed.meterId.trim() : '';
        if (isMissingMeter(meterId)) {
          sendJson(res, 404, {
            errorCode: 'METER_NOT_FOUND',
            errorMessage: `Meter "${meterId || 'unknown'}" was not found`,
          });
          return;
        }

        sendJson(res, 200, {
          meterId,
          amountPiasters: 35000,
          currencyCode: CURRENCY_CODE,
          subscriberName: 'Demo ElectroCo Customer',
        });
        return;
      }

      if (isPayment) {
        await sleep(getDelayMs());
        const parsed = parseJsonBody(rawBody);
        if (!parsed) {
          sendJson(res, 400, {
            errorCode: 'INVALID_JSON',
            errorMessage: 'Request body must be valid JSON',
          });
          return;
        }

        const txRef =
          typeof parsed.txRef === 'string' ? parsed.txRef.trim() : '';
        const meterId =
          typeof parsed.meterId === 'string' ? parsed.meterId.trim() : '';

        if (isMissingMeter(meterId)) {
          sendJson(res, 404, {
            errorCode: 'METER_NOT_FOUND',
            errorMessage: `Meter "${meterId || 'unknown'}" was not found`,
          });
          return;
        }

        const existing = txRef ? payments.get(txRef) : undefined;
        if (existing) {
          if (existing.state === 'FAILED') {
            sendJson(res, 422, {
              errorCode: existing.errorCode || 'PAYMENT_REFUSED',
              errorMessage:
                existing.errorMessage || 'Payment refused by ElectroCo',
            });
            return;
          }
          sendJson(res, 200, {
            state: existing.state,
            providerRef: existing.providerRef,
            txRef: existing.txRef,
          });
          return;
        }

        const providerRef = newProviderRef();
        if (
          isRefusedMeter(meterId) ||
          parsed.currencyCode !== CURRENCY_CODE ||
          !Number.isSafeInteger(parsed.amountPiasters) ||
          parsed.amountPiasters <= 0
        ) {
          const failure = {
            state: 'FAILED',
            providerRef,
            txRef,
            errorCode: 'PAYMENT_REFUSED',
            errorMessage: 'Payment refused by ElectroCo',
          };
          if (txRef) {
            payments.set(txRef, failure);
          }
          sendJson(res, 422, {
            errorCode: failure.errorCode,
            errorMessage: failure.errorMessage,
          });
          return;
        }

        const record = {
          state: 'COMPLETED',
          providerRef,
          txRef,
        };
        if (txRef) {
          payments.set(txRef, record);
        }
        sendJson(res, 200, record);
        return;
      }

      await sleep(getDelayMs());
      const statusMatch = /^\/payments\/([^/]+)\/status$/.exec(urlPath);
      const txRef = decodeURIComponent(statusMatch[1]);
      const record = payments.get(txRef);
      if (!record) {
        sendJson(res, 404, {
          errorCode: 'PAYMENT_NOT_FOUND',
          errorMessage: `Payment "${txRef}" was not found`,
        });
        return;
      }
      sendJson(res, 200, {
        state: record.state,
        providerRef: record.providerRef,
        txRef: record.txRef,
      });
    } catch (error) {
      sendJson(res, 500, {
        errorCode: 'INTERNAL_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Internal server error',
      });
    }
  });

  return { server, payments };
}

if (require.main === module) {
  const port = parsePositiveInt(process.env.ELECTROCO_PORT, 4001);
  const { server } = createElectroCoServer();
  server.listen(port, () => {
    console.info(`ElectroCo v2 mock server listening on port ${port}`);
  });
}

module.exports = { createElectroCoServer };
