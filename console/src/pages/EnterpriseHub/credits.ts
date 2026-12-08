export interface CreditBalance {
  limit: string | null;
  charged: string;
  reserved: string;
  remaining: string | null;
  conservative: string;
}

const CREDIT_SCALE = 1_000_000n;
const CREDIT_PATTERN = /^\d{1,32}(?:\.\d{1,6})?$/;

export function creditMicros(value: string): bigint {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * CREDIT_SCALE + BigInt(fraction.padEnd(6, "0"));
}

export function isCreditAmount(value: unknown): value is string {
  if (typeof value !== "string" || !CREDIT_PATTERN.test(value)) return false;
  try {
    return creditMicros(value) <= 9_223_372_036_854_775_807n;
  } catch {
    return false;
  }
}

export function isCreditBalance(value: unknown): value is CreditBalance {
  if (!value || typeof value !== "object") return false;
  const balance = value as Partial<CreditBalance>;
  return (
    [balance.charged, balance.reserved, balance.conservative].every(
      isCreditAmount,
    ) &&
    (balance.limit === null || isCreditAmount(balance.limit)) &&
    (balance.remaining === null || isCreditAmount(balance.remaining))
  );
}

export function formatCredits(value: string, locale: string): string {
  const micros = creditMicros(value);
  const hundredths =
    micros > 0n && micros < 10_000n ? 1n : (micros + 5_000n) / 10_000n;
  const integerFormatter = new Intl.NumberFormat(locale);
  const digitFormatter = new Intl.NumberFormat(locale, { useGrouping: false });
  const decimal =
    integerFormatter
      .formatToParts(1.1)
      .find((part) => part.type === "decimal")?.value ?? ".";
  const fraction = (hundredths % 100n).toString().padStart(2, "0");
  const prefix = micros > 0n && micros < 10_000n ? "<" : "";
  return (
    prefix +
    integerFormatter.format(hundredths / 100n) +
    decimal +
    [...fraction].map((digit) => digitFormatter.format(Number(digit))).join("")
  );
}

export function creditProgress(balance: CreditBalance): number | null {
  if (balance.limit === null) return null;
  const limit = creditMicros(balance.limit);
  if (limit === 0n) return 100;
  const occupied =
    creditMicros(balance.charged) + creditMicros(balance.reserved);
  return occupied >= limit ? 100 : Number((occupied * 10_000n) / limit) / 100;
}
