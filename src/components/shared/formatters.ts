import type { BadgeVariant } from "@/components/ui/Badge";
import type { TimeRange } from "@/components/charts/chartUtils";
import type {
  DividendFrequency,
  HistoryRange,
  QuarterDocumentType,
  ThesisImpact,
  TransactionType,
  TriggerStatus,
  ValuationModelType,
} from "@/lib/types";

const MONTHS_NB = [
  "jan",
  "feb",
  "mar",
  "apr",
  "mai",
  "jun",
  "jul",
  "aug",
  "sep",
  "okt",
  "nov",
  "des",
];

export function toApiHistoryRange(range: TimeRange): HistoryRange {
  switch (range) {
    case "1Å":
      return "1Y";
    case "3Å":
      return "3Y";
    case "5Å":
      return "5Y";
    case "MAKS":
      return "MAX";
    default:
      return range;
  }
}

export function fromApiHistoryRange(range: HistoryRange): TimeRange {
  switch (range) {
    case "1Y":
      return "1Å";
    case "3Y":
      return "3Å";
    case "5Y":
      return "5Å";
    case "MAX":
      return "MAKS";
    default:
      return range;
  }
}

export function formatSignedNOK(value: number, decimals = 0): string {
  if (!Number.isFinite(value)) return "–";
  const sign = value > 0 ? "+" : "";
  const formatted = new Intl.NumberFormat("nb-NO", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
  return `${sign}${formatted} kr`;
}

export function formatCompactCurrency(
  value: number | null | undefined,
  currency = "NOK"
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  const abs = Math.abs(value);
  const unit = currency === "NOK" ? "kr" : currency;

  if (abs >= 1_000_000_000_000) {
    const num = new Intl.NumberFormat("nb-NO", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 2,
    }).format(value / 1_000_000_000_000);
    return `${num} bill. ${unit}`;
  }
  if (abs >= 1_000_000_000) {
    const num = new Intl.NumberFormat("nb-NO", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(value / 1_000_000_000);
    return `${num} mrd. ${unit}`;
  }
  if (abs >= 1_000_000) {
    const num = new Intl.NumberFormat("nb-NO", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(value / 1_000_000);
    return `${num} mill. ${unit}`;
  }
  const num = new Intl.NumberFormat("nb-NO", {
    maximumFractionDigits: 0,
  }).format(value);
  return `${num} ${unit}`;
}

/**
 * Quarterly revenue & FCF in metrics.yaml are stored in millions of local currency
 * (e.g. 289500 = 289,5 mrd NOK, 31500 = 31,5 mrd NOK, 850 = 850 mill).
 */
export function formatQuarterMillions(
  valueInMillions: number | null | undefined,
  currency?: string
): string {
  if (
    valueInMillions === null ||
    valueInMillions === undefined ||
    !Number.isFinite(valueInMillions)
  ) {
    return "–";
  }
  const abs = Math.abs(valueInMillions);
  const suffix = currency ? ` ${currency}` : "";
  if (abs >= 1000) {
    const num = new Intl.NumberFormat("nb-NO", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(valueInMillions / 1000);
    return `${num} mrd.${suffix}`;
  }
  const num = new Intl.NumberFormat("nb-NO", {
    maximumFractionDigits: 0,
  }).format(valueInMillions);
  return `${num} mill.${suffix}`;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "–";
  const parts = iso.slice(0, 10).split("-");
  if (parts.length !== 3) return iso;
  const year = parts[0];
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  if (monthIdx < 0 || monthIdx > 11 || Number.isNaN(day)) return iso;
  return `${day}. ${MONTHS_NB[monthIdx]} ${year}`;
}

export function daysUntilIso(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const parsed = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed)) return null;
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((parsed - todayUtc) / (24 * 60 * 60 * 1000));
}

export function formatCountdownLabel(days: number | null): string {
  if (days === null) return "–";
  if (days === 0) return "I dag";
  if (days === 1) return "I morgen";
  if (days > 1) return `Om ${days} d`;
  if (days === -1) return "I går";
  return `${Math.abs(days)} d siden`;
}

export function formatTickerChip(ticker: string, exchange?: string | null): string {
  const cleanTicker = ticker.toUpperCase();
  const cleanEx = exchange?.trim().toUpperCase();
  if (!cleanEx) return cleanTicker;
  const baseSymbol = cleanTicker.split(".")[0];
  return `${cleanEx}:${baseSymbol}`;
}

export function getTriggerMeta(status: TriggerStatus): {
  label: string;
  variant: BadgeVariant;
} {
  switch (status) {
    case "buy_zone":
      return { label: "Kjøpssone", variant: "positive" };
    case "sell_zone":
      return { label: "Salgssone", variant: "negative" };
    default:
      return { label: "Innenfor", variant: "neutral" };
  }
}

export function getThesisImpactVariant(impact: ThesisImpact): BadgeVariant {
  switch (impact) {
    case "Styrket":
      return "positive";
    case "Svekket":
      return "negative";
    default:
      return "neutral";
  }
}

export function getModelLabel(model: ValuationModelType): string {
  switch (model) {
    case "driver":
      return "Drivermodell";
    case "dcf":
      return "Enkel DCF";
    case "target_price":
      return "Målpris";
  }
}

export function getModelShortLabel(model: ValuationModelType): string {
  switch (model) {
    case "driver":
      return "Driver";
    case "dcf":
      return "DCF";
    case "target_price":
      return "Målpris";
  }
}

export function getTransactionTypeLabel(type: TransactionType): string {
  switch (type) {
    case "opening_balance":
      return "Åpningsbalanse";
    case "buy":
      return "Kjøp";
    case "sell":
      return "Salg";
    case "dividend":
      return "Utbytte";
    case "deposit":
      return "Innskudd";
    case "withdrawal":
      return "Uttak";
    case "interest":
      return "Rente";
  }
}

export function getTransactionTypeVariant(type: TransactionType): BadgeVariant {
  switch (type) {
    case "buy":
    case "dividend":
    case "deposit":
    case "interest":
      return "positive";
    case "sell":
    case "withdrawal":
      return "negative";
    default:
      return "neutral";
  }
}

export function getDividendFrequencyLabel(freq: DividendFrequency): string {
  switch (freq) {
    case "monthly":
      return "Månedlig";
    case "quarterly":
      return "Kvartalsvis";
    case "semi_annual":
      return "Halvårlig";
    case "annual":
      return "Årlig";
    case "irregular":
      return "Uregelmessig";
  }
}

export function getQuarterDocTypeLabel(type: QuarterDocumentType): string {
  switch (type) {
    case "report":
      return "Rapport (PDF)";
    case "presentation":
      return "Presentasjon";
    case "transcript":
      return "Transcript";
    case "webcast":
      return "Webcast";
  }
}

export function getNewsCategoryLabel(category: "regulatory" | "insider" | "news"): string {
  switch (category) {
    case "regulatory":
      return "Børsmelding";
    case "insider":
      return "Innsidehandel";
    case "news":
      return "Nyhet";
  }
}

export function getNewsCategoryVariant(
  category: "regulatory" | "insider" | "news"
): BadgeVariant {
  switch (category) {
    case "regulatory":
      return "positive";
    case "insider":
      return "warning";
    default:
      return "neutral";
  }
}

export function cagrToneClass(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "text-muted";
  }
  if (value >= 12) return "text-accent-text";
  if (value < 0) return "text-negative";
  return "text-primary";
}

export function signedToneClass(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "text-muted";
  }
  if (value > 0) return "text-accent-text";
  if (value < 0) return "text-negative";
  return "text-secondary";
}
