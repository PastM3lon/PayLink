import { money } from '../../shared/money';
import { ReconciliationService } from './reconciliation.service';
import type {
  PayLinkPaymentRecord,
  PaymentSource,
  ReconciliationReportToSave,
  ReconciliationStore,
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

function build(payments: PayLinkPaymentRecord[]) {
  const source: PaymentSource = {
    findForBillerOnDate: () => Promise.resolve(payments),
  };
  const store = new FakeStore();
  return { store, service: new ReconciliationService(source, store) };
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

    expect(result).toEqual({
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
});
