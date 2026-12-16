import { LedgerRepository } from './ledger.repository';

describe('LedgerRepository append-only API', () => {
  it('exposes only the append operation', () => {
    const methods = Object.getOwnPropertyNames(LedgerRepository.prototype)
      .filter((name) => name !== 'constructor')
      .sort();

    expect(methods).toEqual(['append']);
  });
});
