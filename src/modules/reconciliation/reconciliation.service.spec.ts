import { money } from '../../shared/money';
import { ReconciliationService } from './reconciliation.service';
import type {
  PayLinkPaymentRecord,
  PaymentSource,
  ReconciliationReportToSave,
  ReconciliationStore,
  UnknownPaymentResolver,
  UnknownResolutionOutcome,
} from './reconciliation.types';

const fileDate = new Date('2026-12-17');

class FakeStore implements ReconciliationStore {
  readonly saved: ReconciliationReportToSave[] = [];

  fileExists(billerId: string, date: Date): Promise<boolean> {
    return Promise.resolve(
      this.saved.some(
        (s) =>
          s.billerId === billerId && s.fileDate.getTime() === date.getTime(),
      ),
    );
  }

  saveReport(report: ReconciliationReportToSave): Promise<string> {
    this.saved.push(report);
    return Promise.resolve(`file-${this.saved.length}`);
  }
}

class FakeResolver implements UnknownPaymentResolver {
  readonly completed: string[] = [];
  readonly refunded: Array<{ reference: string; reason: string }> = [];
  outcome: UnknownResolutionOutcome = 'APPLIED';

  complete(reference: string): Promise<UnknownResolutionOutcome> {
    this.completed.push(reference);
    return Promise.resolve(this.outcome);
  }

  refund(reference: string, reason: string): Promise<UnknownResolutionOutcome> {
    this.refunded.push({ reference, reason });
    return Promise.resolve(this.outcome);
  }
}

function build(payments: PayLinkPaymentRecord[]) {
  const source: PaymentSource = {
    findForBillerOnDate: () => Promise.resolve(payments),
  };
  const store = new FakeStore();
  const resolver = new FakeResolver();
  return {
    store,
    resolver,
    service: new ReconciliationService(source, store, resolver),
  };
}

describe('ReconciliationService', () => {
  it('hard case #7: saves the file and a difference for a Failed payment the biller was paid for', async () => {
    const payments: PayLinkPaymentRecord[] = [
      { id: 'p-1', reference: 'REF-7', amount: money('350.00'), state: 'FAILED' },
    ];
    const { service, store } = build(payments);

    const result = await service.reconcile({
      billerId: 'biller-1',
      fileDate,
      lines: [
        { paymentReference: 'REF-7', amount: money('350.00'), status: 'PAID' },
      ],
    });

    expect(result).toMatchObject({
      status: 'RECONCILED',
      settlementFileId: 'file-1',
      differences: [
        expect.objectContaining({
          type: 'FAILED_BUT_PAID_IN_FILE',
          paymentReference: 'REF-7',
        }),
      ],
    });
    expect(store.saved).toHaveLength(1);
    expect(store.saved[0].lines).toHaveLength(1);
    expect(store.saved[0].differences).toHaveLength(1);
  });

  it('only reports: the payments themselves are not changed', async () => {
    const payments: PayLinkPaymentRecord[] = [
      { id: 'p-1', reference: 'REF-7', amount: money('350.00'), state: 'FAILED' },
    ];
    const before = JSON.stringify(payments);
    const { service } = build(payments);

    await service.reconcile({
      billerId: 'biller-1',
      fileDate,
      lines: [
        { paymentReference: 'REF-7', amount: money('350.00'), status: 'PAID' },
      ],
    });

    expect(JSON.stringify(payments)).toBe(before);
  });

  it('saves the file with an empty report when everything matches', async () => {
    const { service, store } = build([
      { id: 'p-1', reference: 'REF-1', amount: money('100.00'), state: 'COMPLETED' },
    ]);

    const result = await service.reconcile({
      billerId: 'biller-1',
      fileDate,
      lines: [
        { paymentReference: 'REF-1', amount: money('100.00'), status: 'PAID' },
      ],
    });

    expect(result).toMatchObject({ status: 'RECONCILED', differences: [] });
    expect(store.saved).toHaveLength(1);
  });

  it('reconciles the same biller and day only once', async () => {
    const { service, store } = build([]);
    const input = { billerId: 'biller-1', fileDate, lines: [] };

    await service.reconcile(input);
    const second = await service.reconcile(input);

    expect(second).toEqual({ status: 'ALREADY_RECONCILED' });
    expect(store.saved).toHaveLength(1);
  });

  describe('Unknown payments', () => {
    const unknown = (
      reference: string,
      amount: string,
      statusQueriesExhausted = true,
    ): PayLinkPaymentRecord => ({
      id: `id-${reference}`,
      reference,
      amount: money(amount),
      state: 'UNKNOWN',
      statusQueriesExhausted,
    });

    it('AC-3: completes an Unknown payment the file lists as paid', async () => {
      const { service, store, resolver } = build([unknown('REF-U', '352.50')]);

      const result = await service.reconcile({
        billerId: 'biller-1',
        fileDate,
        lines: [
          { paymentReference: 'REF-U', amount: money('352.50'), status: 'PAID' },
        ],
      });

      expect(resolver.completed).toEqual(['REF-U']);
      expect(resolver.refunded).toEqual([]);
      expect(result).toMatchObject({
        status: 'RECONCILED',
        differences: [],
        resolutions: { completed: ['REF-U'], refunded: [] },
      });
      expect(store.saved[0].differences).toEqual([]);
    });

    it('AC-4: refunds an Unknown payment the file does not list', async () => {
      const { service, resolver } = build([unknown('REF-U', '352.50')]);

      const result = await service.reconcile({
        billerId: 'biller-1',
        fileDate,
        lines: [],
      });

      expect(resolver.refunded).toHaveLength(1);
      expect(resolver.refunded[0].reference).toBe('REF-U');
      expect(result).toMatchObject({
        resolutions: { completed: [], refunded: ['REF-U'] },
      });
    });

    it('never refunds an Unknown payment whose status queries are not finished, but flags it', async () => {
      const { service, resolver } = build([unknown('REF-U', '352.50', false)]);

      const result = await service.reconcile({
        billerId: 'biller-1',
        fileDate,
        lines: [],
      });

      expect(resolver.refunded).toEqual([]);
      expect(resolver.completed).toEqual([]);
      expect(result).toMatchObject({
        differences: [
          expect.objectContaining({
            type: 'UNKNOWN_IN_PAYLINK',
            paymentReference: 'REF-U',
          }),
        ],
      });
    });

    it('AC-12: flags a different amount and leaves the payment Unknown', async () => {
      const { service, resolver } = build([unknown('REF-U', '352.50')]);

      const result = await service.reconcile({
        billerId: 'biller-1',
        fileDate,
        lines: [
          { paymentReference: 'REF-U', amount: money('300.00'), status: 'PAID' },
        ],
      });

      expect(resolver.completed).toEqual([]);
      expect(resolver.refunded).toEqual([]);
      expect(result).toMatchObject({
        differences: [expect.objectContaining({ type: 'AMOUNT_MISMATCH' })],
      });
    });

    it('flags the payment for support when settling it fails', async () => {
      const { service, resolver } = build([unknown('REF-U', '352.50')]);
      resolver.outcome = 'ERROR';

      const result = await service.reconcile({
        billerId: 'biller-1',
        fileDate,
        lines: [],
      });

      expect(result).toMatchObject({
        resolutions: { completed: [], refunded: [] },
        differences: [expect.objectContaining({ type: 'UNKNOWN_IN_PAYLINK' })],
      });
    });

    it('does not flag a payment that a retry or callback already settled', async () => {
      const { service, resolver } = build([unknown('REF-U', '352.50')]);
      resolver.outcome = 'NOT_APPLICABLE';

      const result = await service.reconcile({
        billerId: 'biller-1',
        fileDate,
        lines: [],
      });

      expect(result).toMatchObject({
        differences: [],
        resolutions: { completed: [], refunded: [] },
      });
    });
  });

  it('AC-5: flags a paid reference PayLink does not know and creates nothing', async () => {
    const { service, resolver } = build([]);

    const result = await service.reconcile({
      billerId: 'biller-1',
      fileDate,
      lines: [
        { paymentReference: 'REF-X', amount: money('75.00'), status: 'PAID' },
      ],
    });

    expect(result).toMatchObject({
      differences: [
        expect.objectContaining({
          type: 'UNKNOWN_REFERENCE_IN_FILE',
          paymentReference: 'REF-X',
        }),
      ],
    });
    expect(resolver.completed).toEqual([]);
    expect(resolver.refunded).toEqual([]);
  });
});
