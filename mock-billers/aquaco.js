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

function parseIntOrDefault(raw, fallback) {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&apos;';
      default:
        return char;
    }
  });
}

function extractXmlTag(xml, tagName) {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tagName}\\s*>`,
  );
  const match = regex.exec(xml);
  return match ? match[1].trim() : undefined;
}

function buildSoapResponse(responseElement, fields) {
  const inner = Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `      <${key}>${escapeXml(value)}</${key}>`)
    .join('\n');

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">',
    '  <soap:Body>',
    `    <${responseElement}>`,
    inner,
    `    </${responseElement}>`,
    '  </soap:Body>',
    '</soap:Envelope>',
  ].join('\n');
}

function buildSoapFault(code, message) {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">',
    '  <soap:Body>',
    '    <soap:Fault>',
    `      <faultcode>${escapeXml(code)}</faultcode>`,
    `      <faultstring>${escapeXml(message)}</faultstring>`,
    '      <detail>',
    `        <errorCode>${escapeXml(code)}</errorCode>`,
    `        <message>${escapeXml(message)}</message>`,
    '      </detail>',
    '    </soap:Fault>',
    '  </soap:Body>',
    '</soap:Envelope>',
  ].join('\n');
}

function sendXml(res, statusCode, xml) {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  res.writeHead(statusCode, {
    'Content-Type': 'text/xml',
    'Content-Length': Buffer.byteLength(xml),
  });
  res.end(xml);
}

function computeDelayMs(minMs, maxMs) {
  const min = Math.max(0, minMs);
  const max = Math.max(min, maxMs);
  if (max === min) {
    return min;
  }
  return min + Math.floor(Math.random() * (max - min + 1));
}

function createAquaCoServer(options = {}) {
  const getMinDelayMs = () =>
    options.minDelayMs !== undefined
      ? options.minDelayMs
      : parseIntOrDefault(process.env.AQUACO_MIN_DELAY_MS, 2000);
  const getMaxDelayMs = () =>
    options.maxDelayMs !== undefined
      ? options.maxDelayMs
      : parseIntOrDefault(process.env.AQUACO_MAX_DELAY_MS, 4000);
  const getErrorCode = () =>
    options.errorCode !== undefined
      ? String(options.errorCode).trim()
      : String(process.env.AQUACO_ERROR_CODE || '').trim();

  const payments = new Map();

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    try {
      if (req.method === 'GET' && urlPath === '/health') {
        const body = JSON.stringify({ status: 'ok', service: 'aquaco-mock' });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(body);
        return;
      }

      if (req.method !== 'POST' || urlPath !== '/soap') {
        sendXml(res, 404, buildSoapFault('NOT_FOUND', 'Route not found'));
        return;
      }

      const rawBody = await readRequestBody(req);
      const delayMs = computeDelayMs(getMinDelayMs(), getMaxDelayMs());
      await sleep(delayMs);

      const configuredError = getErrorCode();
      if (configuredError) {
        if (configuredError === '500' || configuredError === 'SERVER_ERROR') {
          sendXml(res, 500, 'Internal Server Error');
          return;
        }
        sendXml(
          res,
          422,
          buildSoapFault(
            configuredError,
            `AquaCo simulated fault: ${configuredError}`,
          ),
        );
        return;
      }

      const rawAction = String(req.headers.soapaction || '').replace(/^"|"$/g, '').trim();

      if (rawAction === 'InquireBill') {
        const waterAccountNumber = extractXmlTag(rawBody, 'waterAccountNumber') || '';
        if (
          !waterAccountNumber ||
          waterAccountNumber === 'ACCOUNT_NOT_FOUND' ||
          waterAccountNumber === 'NOT_FOUND'
        ) {
          sendXml(
            res,
            422,
            buildSoapFault('ACCOUNT_NOT_FOUND', 'Water account not found'),
          );
          return;
        }
        if (
          waterAccountNumber === 'ACCOUNT_SUSPENDED' ||
          waterAccountNumber === 'SUSPENDED'
        ) {
          sendXml(
            res,
            422,
            buildSoapFault('ACCOUNT_SUSPENDED', 'Water account is suspended'),
          );
          return;
        }

        sendXml(
          res,
          200,
          buildSoapResponse('InquireBillResponse', {
            waterAccountNumber,
            amount: '120.00',
            currency: 'EGP',
            customerName: 'Demo AquaCo Customer',
          }),
        );
        return;
      }

      if (rawAction === 'PayBill') {
        const paymentReference = extractXmlTag(rawBody, 'paymentReference') || '';
        const waterAccountNumber = extractXmlTag(rawBody, 'waterAccountNumber') || '';
        const amount = extractXmlTag(rawBody, 'amount') || '';
        const currency = extractXmlTag(rawBody, 'currency') || '';

        if (
          !waterAccountNumber ||
          waterAccountNumber === 'ACCOUNT_NOT_FOUND' ||
          waterAccountNumber === 'NOT_FOUND'
        ) {
          sendXml(
            res,
            422,
            buildSoapFault('ACCOUNT_NOT_FOUND', 'Water account not found'),
          );
          return;
        }
        if (
          waterAccountNumber === 'ACCOUNT_SUSPENDED' ||
          waterAccountNumber === 'SUSPENDED'
        ) {
          sendXml(
            res,
            422,
            buildSoapFault('ACCOUNT_SUSPENDED', 'Water account is suspended'),
          );
          return;
        }
        if (
          !amount ||
          !/^\d+(?:\.\d+)?$/.test(amount) ||
          Number(amount) <= 0 ||
          currency !== 'EGP'
        ) {
          sendXml(
            res,
            422,
            buildSoapFault('INVALID_AMOUNT', 'Payment amount or currency is invalid'),
          );
          return;
        }
        if (
          waterAccountNumber === 'PAYMENT_REFUSED' ||
          waterAccountNumber === 'REFUSED'
        ) {
          const billerReference = `AQU-${randomUUID().slice(0, 8).toUpperCase()}`;
          if (paymentReference) {
            payments.set(paymentReference, {
              status: 'FAILED',
              billerReference,
              paymentReference,
              code: 'PAYMENT_REFUSED',
              message: 'Payment refused by AquaCo',
            });
          }
          sendXml(
            res,
            422,
            buildSoapFault('PAYMENT_REFUSED', 'Payment refused by AquaCo'),
          );
          return;
        }

        const existing = paymentReference ? payments.get(paymentReference) : undefined;
        if (existing) {
          if (existing.status === 'FAILED') {
            sendXml(
              res,
              422,
              buildSoapFault(
                existing.code || 'PAYMENT_REFUSED',
                existing.message || 'Payment refused by AquaCo',
              ),
            );
            return;
          }
          sendXml(
            res,
            200,
            buildSoapResponse('PayBillResponse', {
              status: existing.status,
              billerReference: existing.billerReference,
              paymentReference: existing.paymentReference,
            }),
          );
          return;
        }

        const billerReference = `AQU-${randomUUID().slice(0, 8).toUpperCase()}`;
        const record = {
          status: 'COMPLETED',
          billerReference,
          paymentReference,
        };
        if (paymentReference) {
          payments.set(paymentReference, record);
        }

        sendXml(res, 200, buildSoapResponse('PayBillResponse', record));
        return;
      }

      if (rawAction === 'QueryStatus') {
        const paymentReference = extractXmlTag(rawBody, 'paymentReference') || '';
        const record = payments.get(paymentReference);
        if (!record) {
          sendXml(
            res,
            422,
            buildSoapFault(
              'PAYMENT_NOT_FOUND',
              `Payment "${paymentReference}" was not found`,
            ),
          );
          return;
        }

        sendXml(res, 200, buildSoapResponse('QueryStatusResponse', record));
        return;
      }

      sendXml(
        res,
        400,
        buildSoapFault('INVALID_SOAP_ACTION', `Unsupported SOAPAction "${rawAction}"`),
      );
    } catch (error) {
      sendXml(
        res,
        500,
        buildSoapFault(
          'SERVER_ERROR',
          error instanceof Error ? error.message : 'Internal error',
        ),
      );
    }
  });

  return { server, payments };
}

if (require.main === module) {
  const port = parseIntOrDefault(process.env.AQUACO_PORT, 4002);
  const { server } = createAquaCoServer();
  server.listen(port, () => {
    console.info(`AquaCo mock server listening on port ${port}`);
  });
}

module.exports = { createAquaCoServer };
