import Decimal from 'decimal.js';

export type Money = Decimal;
export type MoneyInput = Decimal | string;

/**
 * Creates a Decimal money value without accepting a JavaScript number.
 */
export function money(value: MoneyInput): Money {
  return new Decimal(value);
}
