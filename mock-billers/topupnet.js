'use strict';

const http = require('node:http');
const { randomUUID } = require('node:crypto');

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

function parseIntOrDefault(raw, fallback) {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function isValidBooleanFlag(raw) {
  return String(raw ?? '').trim().toLowerCase() === 'true';
}

function postCallback(callbackUrl, payload) {
  return fetch(callbackUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  }).catch((error) => {
    console.warn(
      `TopUpNet mock failed to deliver callback to ${callbackUrl}:`,
      error instanceof Error ? error.message : String(error),
    );
  });
}

function createTopUpNetServer(options = {}) {
  const getCallbackDelayMs = () =>
    options.callbackDelayMs !== undefined
      ? options.callbackDelayMs
      : parseIntOrDefault(process.env.TOPUPNET_CALLBACK_DELAY_MS, 1500);
  const getCallbackOutcome = () => {
    const raw =
      options.callbackOutcome !== undefined
        ? options.callbackOutcome
        : process.env.TOPUPNET_CALLBACK_OUTCOME || 'COMPLETED';
    return String(raw).trim().toUpperCase() === 'FAILED' ? 'FAILED' : 'COMPLETED';
  };
  const getDuplicateCallback = () =>
    options.duplicateCallback !== undefined
      ? Boolean(options.duplicateCallback)
      : isValidBooleanFlag(process.env.TOPUPNET_DUPLICATE_CALLBACK);

  const pendingTimers = new Set();

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    try {
      if (req.method === 'GET' && urlPath === '/health') {
        sendJson(res, 200, { status: 'ok', service: 'topupnet-mock' });
        return;
      }

      if (req.method === 'POST' && urlPath === '/payments') {
        const rawBody = await readRequestBody(req);

        let parsed;
        try {
          parsed = JSON.parse(rawBody || '{}');
        } catch {
          sendJson(res, 400, {
            status: 'FAILED',
            code: 'INVALID_JSON',
            message: 'Request body must be valid JSON',
          });
          return;
        }

        const paymentReference =
          typeof parsed.paymentReference === 'string'
            ? parsed.paymentReference.trim()
            : '';
        const phoneNumber =
          typeof parsed.phoneNumber === 'string' ? parsed.phoneNumber.trim() : '';
        const callbackUrl =
          typeof parsed.callbackUrl === 'string' ? parsed.callbackUrl.trim() : '';

        if (
          !phoneNumber ||
          phoneNumber === 'INVALID' ||
          phoneNumber === 'INVALID_PHONE' ||
          !/^\+?\d{7,15}$/.test(phoneNumber)
        ) {
          sendJson(res, 422, {
            status: 'FAILED',
            code: 'INVALID_PHONE',
            message: `Invalid phone number "${phoneNumber || ''}"`,
          });
          return;
        }

        if (!callbackUrl || !/^https?:\/\//i.test(callbackUrl)) {
          sendJson(res, 400, {
            status: 'FAILED',
            code: 'INVALID_CALLBACK_URL',
            message: 'Valid HTTP/HTTPS callbackUrl is required',
          });
          return;
        }

        const billerReference = `TOP-${randomUUID().slice(0, 8).toUpperCase()}`;

        sendJson(res, 202, {
          status: 'ACCEPTED',
          billerReference,
          paymentReference,
        });

        const delayMs = getCallbackDelayMs();
        const status = getCallbackOutcome();
        const duplicate = getDuplicateCallback();

        const callbackPayload = {
          eventId: randomUUID(),
          paymentReference,
          billerReference,
          status,
          code: status === 'FAILED' ? 'TOPUP_FAILED' : null,
          message:
            status === 'FAILED'
              ? 'Top-up failed at TopUpNet'
              : 'Top-up completed successfully',
          occurredAt: new Date().toISOString(),
        };

        const timer = setTimeout(() => {
          pendingTimers.delete(timer);
          void postCallback(callbackUrl, callbackPayload);

          if (duplicate) {
            const dupTimer = setTimeout(() => {
              pendingTimers.delete(dupTimer);
              void postCallback(callbackUrl, callbackPayload);
            }, 50);
            pendingTimers.add(dupTimer);
          }
        }, delayMs);
        pendingTimers.add(timer);
        return;
      }

      sendJson(res, 404, {
        status: 'FAILED',
        code: 'NOT_FOUND',
        message: 'Route not found',
      });
    } catch (error) {
      sendJson(res, 500, {
        status: 'FAILED',
        code: 'INTERNAL_ERROR',
        message: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  });

  server.on('close', () => {
    for (const timer of pendingTimers) {
      clearTimeout(timer);
    }
    pendingTimers.clear();
  });

  return { server };
}

if (require.main === module) {
  const port = parseIntOrDefault(process.env.TOPUPNET_PORT, 4003);
  const { server } = createTopUpNetServer();
  server.listen(port, () => {
    console.info(`TopUpNet mock server listening on port ${port}`);
  });
}

module.exports = { createTopUpNetServer };
