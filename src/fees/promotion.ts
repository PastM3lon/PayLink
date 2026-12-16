export interface PromotionDefinition {
  id: string;
  billerId: string;
  startDate: string;
  endDate: string;
}

export class Promotion {
  constructor(private readonly definition: PromotionDefinition) {}

  isActive(billerId: string, date: Date): boolean {
    if (this.definition.billerId !== billerId) {
      return false;
    }

    return this.dateKeyInCairo(date) >= this.definition.startDate
      && this.dateKeyInCairo(date) <= this.definition.endDate;
  }

  private dateKeyInCairo(date: Date): string {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);

    const values = Object.fromEntries(
      parts
        .filter((part) => part.type !== 'literal')
        .map((part) => [part.type, part.value]),
    );

    return `${values.year}-${values.month}-${values.day}`;
  }

  overlaps(other: Promotion): boolean {
    if (this.definition.billerId !== other.definition.billerId) {
      return false;
    }

    return this.definition.startDate <= other.definition.endDate
      && other.definition.startDate <= this.definition.endDate;
  }
}
