import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../../shared/domain-error';
import { money } from '../../shared/money';
import type { SettlementLineInput } from './reconciliation.types';

const HEADER = ['payment_reference', 'amount', 'status'];
const AMOUNT = /^\d+(\.\d{1,2})?$/;

/**
 * Parses a biller's settlement file (CSV).
 *
 *   payment_reference,amount,status
 *   PAY-1b9d...,350.00,PAID
 *
 * - The header line is required. An empty file is refused, so a failed upload
 *   can never look like "the biller received nothing" (that would refund every
 *   Unknown payment). A file with only the header is a valid empty day.
 * - Amounts are exact decimals in pounds, never floating point.
 * - Status is upper-cased; "PAID" means the biller received the payment.
 */
export function parseSettlementCsv(content: string): SettlementLineInput[] {
  const rows = content
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((text, index) => ({ text: text.trim(), lineNumber: index + 1 }))
    .filter((row) => row.text.length > 0);

  if (rows.length === 0) {
    throw invalid('The settlement file is empty', 1);
  }

  const header = splitCsvRow(rows[0].text).map((cell) =>
    cell.toLowerCase().replace(/[\s-]+/g, '_'),
  );
  if (header.join(',') !== HEADER.join(',')) {
    throw invalid(
      `The first line must be the header "${HEADER.join(',')}"`,
      rows[0].lineNumber,
    );
  }

  return rows.slice(1).map(({ text, lineNumber }) => {
    const cells = splitCsvRow(text);
    if (cells.length !== 3) {
      throw invalid('Expected 3 columns', lineNumber);
    }
    const [reference, amount, status] = cells;
    if (reference.length === 0 || reference.length > 191) {
      throw invalid('payment_reference is missing or too long', lineNumber);
    }
    if (!AMOUNT.test(amount)) {
      throw invalid(
        'amount must be a decimal with at most 2 decimal places',
        lineNumber,
      );
    }
    if (status.length === 0 || status.length > 50) {
      throw invalid('status is missing or too long', lineNumber);
    }
    return {
      paymentReference: reference,
      amount: money(amount),
      status: status.toUpperCase(),
    };
  });
}

/** Splits one CSV row; supports "quoted, values" and "" as an escaped quote. */
function splitCsvRow(row: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < row.length; i += 1) {
    const char = row[i];
    if (quoted) {
      if (char === '"' && row[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      cells.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

function invalid(message: string, lineNumber: number): DomainError {
  return new DomainError(
    'INVALID_SETTLEMENT_FILE',
    `${message} (line ${lineNumber})`,
    HttpStatus.BAD_REQUEST,
    { line: lineNumber },
  );
}
