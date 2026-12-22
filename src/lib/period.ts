export interface BillingPeriod {
  year: number;
  month: number;
  label: string;
}

export function getCurrentPeriod(date: Date = new Date()): BillingPeriod {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  return {
    year,
    month,
    label: formatPeriodLabel(year, month),
  };
}

export function formatPeriodLabel(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function formatMonthName(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month - 1, 1));
  return d.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
