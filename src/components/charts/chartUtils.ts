import type { Theme } from "@/contexts/ThemeContext";

export type TimeRange = "1M" | "3M" | "6M" | "YTD" | "1Å" | "3Å" | "5Å" | "MAKS";

export const TIME_RANGES: readonly TimeRange[] = [
  "1M",
  "3M",
  "6M",
  "YTD",
  "1Å",
  "3Å",
  "5Å",
  "MAKS",
] as const;

export const TIME_RANGE_LABELS: Record<TimeRange, string> = {
  "1M": "siste 1 mnd",
  "3M": "siste 3 mnd",
  "6M": "siste 6 mnd",
  YTD: "hittil i år",
  "1Å": "siste 1 år",
  "3Å": "siste 3 år",
  "5Å": "siste 5 år",
  MAKS: "maks periode",
};

export interface PricePoint {
  /** ISO date string "YYYY-MM-DD" */
  time: string;
  value: number;
}

export interface TradeMarker {
  /** ISO date string "YYYY-MM-DD" */
  time: string;
  type: "buy" | "sell" | "opening_balance" | "dividend";
  label?: string;
  price?: number;
}

export interface SeriesSummary {
  startDate: string;
  endDate: string;
  startValue: number;
  endValue: number;
  changeAbs: number;
  changePct: number;
  cagrPct: number | null;
  years: number;
}

export interface ChartThemeColors {
  background: string;
  text: string;
  textMuted: string;
  grid: string;
  border: string;
  crosshair: string;
  crosshairLabelBg: string;
  line: string;
  areaTop: string;
  areaBottom: string;
  accent: string;
  negative: string;
  warning: string;
  benchmark1: string;
  benchmark2: string;
}

export function getChartThemeColors(theme: Theme): ChartThemeColors {
  if (theme === "light") {
    return {
      background: "#FFFFFF",
      text: "#5A6270",
      textMuted: "#7A8291",
      grid: "#EBEEF2",
      border: "#E0E3E9",
      crosshair: "#9CA3AF",
      crosshairLabelBg: "#111318",
      line: "#15995E",
      areaTop: "rgba(21, 153, 94, 0.16)",
      areaBottom: "rgba(21, 153, 94, 0.0)",
      accent: "#15995E",
      negative: "#D13B3B",
      warning: "#B7791F",
      benchmark1: "#B7791F",
      benchmark2: "#6B7280",
    };
  }

  return {
    background: "#1B1D22",
    text: "#9CA3AF",
    textMuted: "#6B7280",
    grid: "#22252B",
    border: "#2A2D34",
    crosshair: "#6B7280",
    crosshairLabelBg: "#2E323A",
    line: "#22C57E",
    areaTop: "rgba(34, 197, 126, 0.16)",
    areaBottom: "rgba(34, 197, 126, 0.0)",
    accent: "#1EB974",
    negative: "#E55353",
    warning: "#D99B26",
    benchmark1: "#D99B26",
    benchmark2: "#9CA3AF",
  };
}

/**
 * Ensures points are valid YYYY-MM-DD, finite numbers, strictly sorted ascending,
 * and deduplicated by date (keeping the last value for duplicate timestamps).
 */
export function normalizeSeries(points: PricePoint[]): PricePoint[] {
  const byDate = new Map<string, number>();
  for (const pt of points) {
    if (!pt || typeof pt.time !== "string" || !Number.isFinite(pt.value)) continue;
    const dateKey = pt.time.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    byDate.set(dateKey, pt.value);
  }
  return Array.from(byDate.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([time, value]) => ({ time, value }));
}

export function sliceSeriesByRange(points: PricePoint[], range: TimeRange): PricePoint[] {
  const clean = normalizeSeries(points);
  if (clean.length <= 2 || range === "MAKS") return clean;

  const lastDate = new Date(`${clean[clean.length - 1].time}T00:00:00Z`);
  const cutoff = new Date(lastDate.getTime());

  switch (range) {
    case "1M":
      cutoff.setUTCMonth(cutoff.getUTCMonth() - 1);
      break;
    case "3M":
      cutoff.setUTCMonth(cutoff.getUTCMonth() - 3);
      break;
    case "6M":
      cutoff.setUTCMonth(cutoff.getUTCMonth() - 6);
      break;
    case "YTD":
      cutoff.setUTCMonth(0, 1);
      break;
    case "1Å":
      cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
      break;
    case "3Å":
      cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 3);
      break;
    case "5Å":
      cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 5);
      break;
    default:
      return clean;
  }

  const cutoffIso = cutoff.toISOString().slice(0, 10);
  const sliced = clean.filter((pt) => pt.time >= cutoffIso);
  if (sliced.length >= 2) return sliced;
  return clean.slice(-Math.min(clean.length, 2));
}

export function computeSeriesSummary(points: PricePoint[]): SeriesSummary | null {
  if (points.length === 0) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const changeAbs = last.value - first.value;
  const changePct = first.value !== 0 ? ((last.value - first.value) / Math.abs(first.value)) * 100 : 0;

  const startMs = Date.parse(`${first.time}T00:00:00Z`);
  const endMs = Date.parse(`${last.time}T00:00:00Z`);
  const days = Math.max(0, (endMs - startMs) / (1000 * 60 * 60 * 24));
  const years = days / 365.25;

  let cagrPct: number | null = null;
  if (years >= 0.25 && first.value > 0 && last.value > 0) {
    cagrPct = (Math.pow(last.value / first.value, 1 / years) - 1) * 100;
  }

  return {
    startDate: first.time,
    endDate: last.time,
    startValue: first.value,
    endValue: last.value,
    changeAbs,
    changePct,
    cagrPct,
    years,
  };
}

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

export function formatDateNb(iso: string): string {
  const parts = iso.slice(0, 10).split("-");
  if (parts.length !== 3) return iso;
  const year = parts[0];
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  if (monthIdx < 0 || monthIdx > 11 || Number.isNaN(day)) return iso;
  return `${day}. ${MONTHS_NB[monthIdx]} ${year}`;
}
