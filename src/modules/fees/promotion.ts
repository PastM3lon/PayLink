export interface PromotionDefinition {
  id: string;
  billerId: string;
  startDate: string;
  endDate: string;
}

export class Promotion {
  constructor(private readonly definition: PromotionDefinition) {}

  isActive(billerId: string, date: Date, timeZone: string): boolean {
    if (this.definition.billerId !== billerId) {
      return false;
    }

    const dateKey = this.dateKeyInTimeZone(date, timeZone);
    return dateKey >= this.definition.startDate
      && dateKey <= this.definition.endDate;
  }

  private dateKeyInTimeZone(date: Date, timeZone: string): string {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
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
