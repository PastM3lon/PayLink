import Decimal from "decimal.js";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FeeCalculator } from "./fee-calculator";
import { InMemoryFeeConfiguration } from "./fee-configuration";
import { JsonFeeConfiguration } from "./json-fee-configuration";

const insidePromotion = new Date("2026-12-10T10:00:00.000Z");
const afterPromotion = new Date("2026-12-16T10:00:00.000Z");

function createCalculator(): {
  calculator: FeeCalculator;
  configuration: InMemoryFeeConfiguration;
} {
  const configuration = new InMemoryFeeConfiguration(
    {
      electricity: { type: "fixed", parameters: { amount: "2.50" } },
      water: { type: "fixed", parameters: { amount: "2.50" } },
      mobile: {
        type: "percentage",
        parameters: { percentage: "1.5", minimum: "1.00" },
      },
      internet: {
        type: "tiered",
        parameters: {
          threshold: "200.00",
          lowFee: "2.00",
          highFee: "4.00",
        },
      },
    },
    [
      {
        id: "electroco-promo",
        billerId: "ElectroCo",
        startDate: "2026-12-10",
        endDate: "2026-12-15",
      },
    ],
  );

  return {
    calculator: new FeeCalculator(configuration),
    configuration,
  };
}

describe("US-16 fee calculation", () => {
  it("AC-1: calculates the electricity fee", () => {
    const { calculator } = createCalculator();
    const quote = calculator.calculate("ElectroCo", "electricity", "350.00", afterPromotion);

    expect(quote.fee.toFixed(2)).toBe("2.50");
    expect(quote.total.toFixed(2)).toBe("352.50");
  });

  it("AC-2: calculates the water fee", () => {
    const { calculator } = createCalculator();
    const quote = calculator.calculate("AquaCo", "water", "120.00");

    expect(quote.fee.toFixed(2)).toBe("2.50");
    expect(quote.total.toFixed(2)).toBe("122.50");
  });

  it("AC-3: calculates the 1.5 percent mobile fee", () => {
    const { calculator } = createCalculator();
    const quote = calculator.calculate("TopUpNet", "mobile", "100.00");

    expect(quote.fee.toFixed(2)).toBe("1.50");
    expect(quote.total.toFixed(2)).toBe("101.50");
  });

  it("AC-4: applies the mobile fee minimum", () => {
    const { calculator } = createCalculator();
    const quote = calculator.calculate("TopUpNet", "mobile", "10.00");

    expect(quote.fee.toFixed(2)).toBe("1.00");
    expect(quote.total.toFixed(2)).toBe("11.00");
  });

  it("AC-5: rounds a mobile fee half-up", () => {
    const { calculator } = createCalculator();
    const quote = calculator.calculate("TopUpNet", "mobile", "67.00");

    expect(quote.fee.toFixed(2)).toBe("1.01");
  });

  it("AC-6: applies the internet low tier at 200 EGP", () => {
    const { calculator } = createCalculator();
    const quote = calculator.calculate("AquaCo", "internet", "200.00");

    expect(quote.fee.toFixed(2)).toBe("2.00");
  });

  it("AC-7: applies the internet high tier above 200 EGP", () => {
    const { calculator } = createCalculator();
    const quote = calculator.calculate("AquaCo", "internet", "200.01");

    expect(quote.fee.toFixed(2)).toBe("4.00");
  });

  it("AC-8: makes the configured biller fee zero inside an inclusive promotion", () => {
    const { calculator } = createCalculator();
    const start = calculator.calculate("ElectroCo", "electricity", "350.00", insidePromotion);
    const end = calculator.calculate("ElectroCo", "electricity", "350.00", new Date("2026-12-15T21:30:00.000Z"));

    expect(start.fee.toFixed(2)).toBe("0.00");
    expect(start.total.toFixed(2)).toBe("350.00");
    expect(end.fee.toFixed(2)).toBe("0.00");
    expect(end.total.toFixed(2)).toBe("350.00");
  });

  it("AC-9: does not apply the promotion to another biller or after its end date", () => {
    const { calculator } = createCalculator();
    const otherBiller = calculator.calculate("AquaCo", "electricity", "350.00", insidePromotion);
    const expired = calculator.calculate("ElectroCo", "electricity", "350.00", afterPromotion);

    expect(otherBiller.fee.toFixed(2)).toBe("2.50");
    expect(expired.fee.toFixed(2)).toBe("2.50");
  });

  it("AC-10: stores fee and total as exact two-decimal Decimal values", () => {
    const { calculator } = createCalculator();
    const quote = calculator.calculate("AquaCo", "electricity", "350.00");

    expect(quote.billAmount).toBeInstanceOf(Decimal);
    expect(quote.fee).toBeInstanceOf(Decimal);
    expect(quote.total).toBeInstanceOf(Decimal);
    expect(quote.fee.toFixed(2)).toBe("2.50");
    expect(quote.total.toFixed(2)).toBe("352.50");
  });

  it("AC-11: uses a changed fee configuration without code changes", () => {
    const directory = mkdtempSync(join(tmpdir(), "paylink-fees-"));
    const filePath = join(directory, "fees.json");
    writeFileSync(
      filePath,
      JSON.stringify({
        rules: {
          electricity: {
            type: "fixed",
            parameters: { amount: "3.00" },
          },
        },
        promotions: [],
      }),
    );

    try {
      const calculator = new FeeCalculator(new JsonFeeConfiguration(filePath));
      const quote = calculator.calculate("ElectroCo", "electricity", "350.00", afterPromotion);

      expect(quote.fee.toFixed(2)).toBe("3.00");
      expect(quote.total.toFixed(2)).toBe("353.00");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
