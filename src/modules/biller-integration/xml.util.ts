const XML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

export function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => XML_ESCAPE_MAP[char] ?? char);
}

export function unescapeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_match, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractXmlBlock(
  xml: string,
  tagName: string,
): string | undefined {
  const escaped = escapeRegExp(tagName);
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${escaped}\\s*>`,
  );
  const match = regex.exec(xml);
  return match ? match[1] : undefined;
}

export function extractXmlTagText(
  xml: string,
  tagName: string,
): string | undefined {
  const block = extractXmlBlock(xml, tagName);
  if (block === undefined) {
    return undefined;
  }
  const text = unescapeXml(block).trim();
  return text.length > 0 ? text : undefined;
}

export function buildSoapEnvelope(
  actionElement: string,
  fields: Record<string, string>,
): string {
  const bodyFields = Object.entries(fields)
    .map(
      ([key, value]) =>
        `      <${key}>${escapeXml(value)}</${key}>`,
    )
    .join('\n');

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">',
    '  <soap:Body>',
    `    <${actionElement}>`,
    bodyFields,
    `    </${actionElement}>`,
    '  </soap:Body>',
    '</soap:Envelope>',
  ].join('\n');
}

export interface SoapFaultInfo {
  code: string;
  message: string;
}

function stripXmlNamespacePrefix(value: string): string {
  const colonIndex = value.indexOf(':');
  return colonIndex >= 0 ? value.slice(colonIndex + 1) : value;
}

export function parseSoapFault(xml: string): SoapFaultInfo | null {
  const faultBlock = extractXmlBlock(xml, 'Fault');
  if (faultBlock === undefined) {
    return null;
  }

  const detailBlock = extractXmlBlock(faultBlock, 'detail') ?? extractXmlBlock(faultBlock, 'Detail');
  const detailCode = detailBlock
    ? (extractXmlTagText(detailBlock, 'errorCode') ??
      extractXmlTagText(detailBlock, 'code'))
    : undefined;
  const rawFaultCode =
    extractXmlTagText(faultBlock, 'faultcode') ??
    extractXmlTagText(faultBlock, 'Value');
  const strippedFaultCode = rawFaultCode
    ? stripXmlNamespacePrefix(rawFaultCode)
    : undefined;

  const code =
    detailCode ??
    (strippedFaultCode &&
    strippedFaultCode !== 'Client' &&
    strippedFaultCode !== 'Server'
      ? strippedFaultCode
      : strippedFaultCode ?? 'SOAP_FAULT');

  const detailMessage = detailBlock
    ? extractXmlTagText(detailBlock, 'message')
    : undefined;
  const faultString =
    extractXmlTagText(faultBlock, 'faultstring') ??
    extractXmlTagText(faultBlock, 'Text');
  const message = detailMessage ?? faultString ?? 'SOAP Fault';

  return { code, message };
}
