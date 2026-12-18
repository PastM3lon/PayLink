import { HttpStatus } from '@nestjs/common';
import { ROLES_KEY } from '../../shared/auth/roles.decorator';
import { DomainError } from '../../shared/domain-error';
import { money } from '../../shared/money';
import type { AuditLog } from '../audit';
import { ReconciliationController } from './reconciliation.controller';
import type { ReconciliationReportReader } from './reconciliation-report.reader';
import type { ReconciliationService } from './reconciliation.service';
import type { ReconcileResult } from './reconciliation.types';

const CSV = 'payment_reference,amount,status\nREF-1,350.00,PAID';
const adminRequest = { headers: {}, account: { id: 'admin-1' } } as never;

function build(result?: ReconcileResult, billerExists = true) {
  const reconciliation = {
    reconcile: jest.fn().mockResolvedValue(
      result ?? {
        status: 'RECONCILED',
        settlementFileId: 'file-1',
        differences: [],
        resolutions: { completed: [], refunded: [] },
      },
    ),
  };
  const reader = {
    billerExists: jest.fn().mockResolvedValue(billerExists),
    findFiles: jest.fn().mockResolvedValue([]),
    findReports: jest.fn().mockResolvedValue([]),
  };
  const auditLog = { record: jest.fn().mockResolvedValue(undefined) };
  const controller = new ReconciliationController(
    reconciliation as unknown as ReconciliationService,
    reader as unknown as ReconciliationReportReader,
    auditLog as unknown as AuditLog,
  );
  return { controller, reconciliation, reader, auditLog };
}

async function codeOf(run: Promise<unknown>): Promise<string> {
  try {
    await run;
  } catch (error) {
    return (error as DomainError).code;
  }
  return 'NO_ERROR';
}

describe('ReconciliationController (US-26 AC-10)', () => {
  it('only an admin or a support employee may use it', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ReconciliationController)).toEqual([
      'ADMIN',
      'SUPPORT',
    ]);
  });

  it('reconciles an uploaded file and returns the settled payments', async () => {
    const { controller, reconciliation, auditLog } = build({
      status: 'RECONCILED',
      settlementFileId: 'file-1',
      differences: [
        {
          type: 'UNKNOWN_REFERENCE_IN_FILE',
          paymentReference: 'REF-X',
          fileAmount: money('75.00'),
        },
      ],
      resolutions: { completed: ['REF-U'], refunded: ['REF-R'] },
    });

    const response = await controller.upload(
      { billerId: 'biller-1', fileDate: '2020-01-01', content: CSV },
      adminRequest,
    );

    expect(reconciliation.reconcile).toHaveBeenCalledTimes(1);
    expect(response).toMatchObject({
      settlementFileId: 'file-1',
      differenceCount: 1,
      completed: ['REF-U'],
      refunded: ['REF-R'],
    });
    expect(response.differences[0]).toMatchObject({
      type: 'UNKNOWN_REFERENCE_IN_FILE',
      paymentId: null,
      paylinkAmount: null,
      fileAmount: '75.00',
    });
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'admin-1',
        action: 'upload settlement file',
        subjectId: 'file-1',
      }),
    );
  });

  it('refuses a date that is not a real date', async () => {
    const { controller, reconciliation } = build();

    expect(
      await codeOf(
        controller.upload(
          { billerId: 'biller-1', fileDate: '2026-02-30', content: CSV },
          adminRequest,
        ),
      ),
    ).toBe('INVALID_FILE_DATE');
    expect(reconciliation.reconcile).not.toHaveBeenCalled();
  });

  it('refuses a day that is not over yet (payments could still join it)', async () => {
    const { controller, reconciliation } = build();

    expect(
      await codeOf(
        controller.upload(
          { billerId: 'biller-1', fileDate: '2999-01-01', content: CSV },
          adminRequest,
        ),
      ),
    ).toBe('SETTLEMENT_DATE_NOT_FINISHED');
    expect(reconciliation.reconcile).not.toHaveBeenCalled();
  });

  it('refuses an unknown biller with 404', async () => {
    const { controller } = build(undefined, false);

    await expect(
      controller.upload(
        { billerId: 'nope', fileDate: '2020-01-01', content: CSV },
        adminRequest,
      ),
    ).rejects.toMatchObject({
      code: 'BILLER_NOT_FOUND',
      statusCode: HttpStatus.NOT_FOUND,
    });
  });

  it('refuses a malformed file before reconciling anything', async () => {
    const { controller, reconciliation } = build();

    expect(
      await codeOf(
        controller.upload(
          { billerId: 'biller-1', fileDate: '2020-01-01', content: 'REF-1,abc' },
          adminRequest,
        ),
      ),
    ).toBe('INVALID_SETTLEMENT_FILE');
    expect(reconciliation.reconcile).not.toHaveBeenCalled();
  });

  it('answers 409 when the biller and date were already reconciled', async () => {
    const { controller, auditLog } = build({ status: 'ALREADY_RECONCILED' });

    await expect(
      controller.upload(
        { billerId: 'biller-1', fileDate: '2020-01-01', content: CSV },
        adminRequest,
      ),
    ).rejects.toMatchObject({
      code: 'SETTLEMENT_FILE_ALREADY_RECONCILED',
      statusCode: HttpStatus.CONFLICT,
    });
    expect(auditLog.record).not.toHaveBeenCalled();
  });

  it('answers 404 when there is no report or file for the date', async () => {
    const { controller } = build();

    expect(await codeOf(controller.getReports('2026-12-10', undefined))).toBe(
      'RECONCILIATION_REPORT_NOT_FOUND',
    );
    expect(await codeOf(controller.getFiles('2026-12-10', undefined))).toBe(
      'SETTLEMENT_FILE_NOT_FOUND',
    );
    expect(await codeOf(controller.getReports(undefined, undefined))).toBe(
      'INVALID_RECONCILIATION_REQUEST',
    );
  });
});
