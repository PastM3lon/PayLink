import {
  buildSoapEnvelope,
  escapeXml,
  extractXmlTagText,
  parseSoapFault,
  unescapeXml,
} from './xml.util';

describe('xml.util', () => {
  it('escapes and unescapes XML entities safely', () => {
    const raw = `A & B <tag> "quote" 'single'`;
    const escaped = escapeXml(raw);
    expect(escaped).toBe(
      'A &amp; B &lt;tag&gt; &quot;quote&quot; &apos;single&apos;',
    );
    expect(unescapeXml(escaped)).toBe(raw);
  });

  it('builds a SOAP envelope and extracts namespaced tags', () => {
    const xml = buildSoapEnvelope('PayBillRequest', {
      paymentReference: 'PAY-1',
      waterAccountNumber: 'WTR-100 & 200',
      amount: '120.00',
      currency: 'EGP',
    });

    expect(xml).toContain('<soap:Envelope');
    expect(xml).toContain('<PayBillRequest>');
    expect(extractXmlTagText(xml, 'waterAccountNumber')).toBe('WTR-100 & 200');
    expect(extractXmlTagText(xml, 'amount')).toBe('120.00');
  });

  it('parses SOAP faults with detail errorCode or faultcode', () => {
    const faultWithDetail = `
      <soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
        <soap:Body>
          <soap:Fault>
            <faultcode>soap:Client</faultcode>
            <faultstring>Account suspended</faultstring>
            <detail>
              <errorCode>ACCOUNT_SUSPENDED</errorCode>
              <message>Water account is suspended</message>
            </detail>
          </soap:Fault>
        </soap:Body>
      </soap:Envelope>
    `;
    expect(parseSoapFault(faultWithDetail)).toEqual({
      code: 'ACCOUNT_SUSPENDED',
      message: 'Water account is suspended',
    });

    const faultWithoutDetail = `
      <Envelope>
        <Body>
          <Fault>
            <faultcode>INVALID_AMOUNT</faultcode>
            <faultstring>Amount invalid</faultstring>
          </Fault>
        </Body>
      </Envelope>
    `;
    expect(parseSoapFault(faultWithoutDetail)).toEqual({
      code: 'INVALID_AMOUNT',
      message: 'Amount invalid',
    });
  });
});
