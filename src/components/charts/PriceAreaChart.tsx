"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AreaSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
} from "lightweight-charts";
import { AlertCircle, Loader2, Search, X } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { formatCurrency, formatPercent } from "@/components/ui/PrivacyValue";
import {
  TIME_RANGES,
  TIME_RANGE_LABELS,
  computeSeriesSummary,
  formatDateNb,
  getChartThemeColors,
  normalizeSeries,
  sliceSeriesByRange,
  type PricePoint,
  type TimeRange,
  type TradeMarker,
} from "./chartUtils";

export interface PriceAreaChartProps {
  /** Ticker or label displayed in the emerald chip (e.g. "OSE:EQNR" or "EQNR.OL") */
  ticker: string;
  /** Time series data points ({ time: "YYYY-MM-DD", value: number }) */
  data: PricePoint[];
  /** Optional trade markers (buy / sell / opening_balance / dividend) */
  markers?: TradeMarker[];
  /** Currency code for price formatting (e.g. "NOK", "USD", "SEK") */
  currency?: string;
  /** Chart canvas height in pixels */
  height?: number;
  /** Controlled timeframe selection */
  range?: TimeRange;
  /** Default timeframe when uncontrolled */
  defaultRange?: TimeRange;
  /** Callback when user clicks a timeframe button. If omitted, slices `data` client-side */
  onRangeChange?: (range: TimeRange) => void;
  /** Set true if `data` is already sliced by the parent for the selected range */
  externalRangeSlicing?: boolean;
  /** Optional callback for the ticker chip close icon */
  onRemoveTicker?: () => void;
  /** Optional click handler on the search chip bar (e.g. open quick search) */
  onSearchClick?: () => void;
  /** Mask absolute price/value in Privacy Mode while keeping % visible */
  maskValues?: boolean;
  /** Optional extra action element on the right of the header */
  headerAction?: React.ReactNode;
  /** Hide top ticker chip bar for compact placements */
  hideTickerBar?: boolean;
  /** True when market history could not be fetched (shows honest empty panel, never synthetic curve) */
  isUnavailable?: boolean;
  /** Optional custom explanation when history is unavailable */
  unavailableMessage?: string;
  /** Optional action callback to fix/change ticker when history is unavailable */
  onFixTicker?: () => void;
  /** Custom label for the fix-ticker button (defaults to "Endre ticker") */
  fixTickerLabel?: string;
  /** Subtle loading indicator while fetching range/ticker history without layout shift */
  isLoading?: boolean;
  className?: string;
}

export function PriceAreaChart({
  ticker,
  data,
  markers = [],
  currency = "NOK",
  height = 320,
  range: controlledRange,
  defaultRange = "1Å",
  onRangeChange,
  externalRangeSlicing = false,
  onRemoveTicker,
  onSearchClick,
  maskValues = false,
  headerAction,
  hideTickerBar = false,
  isUnavailable = false,
  unavailableMessage,
  onFixTicker,
  fixTickerLabel = "Endre ticker",
  isLoading = false,
  className = "",
}: PriceAreaChartProps) {
  const { theme } = useTheme();
  const { isPrivacyMode } = usePrivacy();
  const [internalRange, setInternalRange] = useState<TimeRange>(defaultRange);
  const activeRange = controlledRange ?? internalRange;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Area"> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);

  const [hovered, setHovered] = useState<{ time: string; value: number } | null>(null);

  const visibleData = useMemo(() => {
    const clean = normalizeSeries(data);
    if (externalRangeSlicing) return clean;
    return sliceSeriesByRange(clean, activeRange);
  }, [data, activeRange, externalRangeSlicing]);

  const summary = useMemo(() => computeSeriesSummary(visibleData), [visibleData]);
  const colors = useMemo(() => getChartThemeColors(theme), [theme]);

  const handleRangeSelect = (next: TimeRange) => {
    if (controlledRange === undefined) {
      setInternalRange(next);
    }
    onRangeChange?.(next);
  };

  // Create chart instance once per mount
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const initialColors = getChartThemeColors(theme);
    const chart = createChart(el, {
      width: el.clientWidth || 600,
      height,
      layout: {
        background: { type: ColorType.Solid, color: initialColors.background },
        textColor: initialColors.text,
        fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif",
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: initialColors.grid, style: LineStyle.Solid },
      },
      rightPriceScale: {
        visible: true,
        borderVisible: false,
        scaleMargins: { top: 0.16, bottom: 0.12 },
      },
      leftPriceScale: {
        visible: false,
      },
      timeScale: {
        borderVisible: true,
        borderColor: initialColors.border,
        timeVisible: false,
        rightOffset: 2,
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: initialColors.crosshair,
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: initialColors.crosshairLabelBg,
        },
        horzLine: {
          color: initialColors.crosshair,
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: initialColors.crosshairLabelBg,
        },
      },
      handleScroll: {
        mouseWheel: false,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        mouseWheel: false,
        pinch: false,
        axisPressedMouseMove: false,
      },
    });

    const areaSeries = chart.addSeries(AreaSeries, {
      lineColor: initialColors.line,
      topColor: initialColors.areaTop,
      bottomColor: initialColors.areaBottom,
      lineWidth: 2,
      lastValueVisible: true,
      priceLineVisible: false,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 4,
      crosshairMarkerBorderColor: initialColors.background,
      crosshairMarkerBackgroundColor: initialColors.line,
    });

    const markersPlugin = createSeriesMarkers(areaSeries, []);

    chartRef.current = chart;
    seriesRef.current = areaSeries;
    markersPluginRef.current = markersPlugin;

    const handleCrosshair = (param: {
      time?: Time;
      seriesData: Map<unknown, unknown>;
    }) => {
      if (!param.time) {
        setHovered(null);
        return;
      }
      const point = param.seriesData.get(areaSeries) as { value?: number } | undefined;
      if (point && typeof point.value === "number") {
        const timeStr = typeof param.time === "string" ? param.time : String(param.time);
        setHovered({ time: timeStr, value: point.value });
      } else {
        setHovered(null);
      }
    };

    chart.subscribeCrosshairMove(handleCrosshair);

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const width = Math.floor(entry.contentRect.width);
        if (width > 0) {
          chart.applyOptions({ width });
        }
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.unsubscribeCrosshairMove(handleCrosshair);
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      markersPluginRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height]);

  // Apply theme & privacy axis formatting dynamically without remounting
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;

    const shouldMaskAxis = maskValues && isPrivacyMode;
    const isNegativePeriod = summary ? summary.changePct < 0 : false;
    const lineColor = isNegativePeriod ? colors.negative : colors.line;
    const areaTop = isNegativePeriod
      ? theme === "light"
        ? "rgba(209, 59, 59, 0.14)"
        : "rgba(229, 83, 83, 0.15)"
      : colors.areaTop;
    const areaBottom = isNegativePeriod ? "rgba(229, 83, 83, 0.0)" : colors.areaBottom;

    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: colors.background },
        textColor: colors.text,
      },
      grid: {
        horzLines: { color: colors.grid },
      },
      timeScale: {
        borderColor: colors.border,
      },
      crosshair: {
        vertLine: {
          color: colors.crosshair,
          labelBackgroundColor: colors.crosshairLabelBg,
        },
        horzLine: {
          color: colors.crosshair,
          labelBackgroundColor: colors.crosshairLabelBg,
        },
      },
      localization: {
        priceFormatter: (price: number) => {
          if (shouldMaskAxis) return "•••";
          return new Intl.NumberFormat("nb-NO", {
            minimumFractionDigits: price >= 1000 ? 0 : 2,
            maximumFractionDigits: price >= 1000 ? 0 : 2,
          }).format(price);
        },
      },
    });

    series.applyOptions({
      lineColor,
      topColor: areaTop,
      bottomColor: areaBottom,
      crosshairMarkerBorderColor: colors.background,
      crosshairMarkerBackgroundColor: lineColor,
    });
  }, [colors, theme, maskValues, isPrivacyMode, summary]);

  // Update series data and markers cleanly
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const markersPlugin = markersPluginRef.current;
    if (!chart || !series) return;

    series.setData(
      visibleData.map((pt) => ({
        time: pt.time as Time,
        value: pt.value,
      }))
    );

    if (markersPlugin) {
      if (visibleData.length === 0 || markers.length === 0) {
        markersPlugin.setMarkers([]);
      } else {
        const minTime = visibleData[0].time;
        const maxTime = visibleData[visibleData.length - 1].time;
        const validDates = visibleData.map((p) => p.time);

        const mapped: SeriesMarker<Time>[] = [];
        for (const m of markers) {
          const iso = m.time.slice(0, 10);
          if (iso < minTime || iso > maxTime) continue;
          // Snap marker to nearest trading date in visibleData
          let snapped = validDates[0];
          for (const d of validDates) {
            if (d <= iso) snapped = d;
            else break;
          }

          if (m.type === "sell") {
            mapped.push({
              time: snapped as Time,
              position: "aboveBar",
              color: colors.negative,
              shape: "arrowDown",
              text: m.label ?? "Salg",
            });
          } else if (m.type === "dividend") {
            mapped.push({
              time: snapped as Time,
              position: "belowBar",
              color: colors.warning,
              shape: "circle",
              text: m.label ?? "Utb",
            });
          } else {
            mapped.push({
              time: snapped as Time,
              position: "belowBar",
              color: colors.accent,
              shape: "arrowUp",
              text: m.label ?? (m.type === "opening_balance" ? "Start" : "Kjøp"),
            });
          }
        }

        mapped.sort((a, b) => (String(a.time) < String(b.time) ? -1 : String(a.time) > String(b.time) ? 1 : 0));
        markersPlugin.setMarkers(mapped);
      }
    }

    if (visibleData.length >= 2) {
      const leftPad = Math.max(0.8, visibleData.length * 0.045);
      const rightPad = Math.max(0.5, visibleData.length * 0.025);
      chart.timeScale().setVisibleLogicalRange({
        from: -leftPad,
        to: visibleData.length - 1 + rightPad,
      });
    } else {
      chart.timeScale().fitContent();
    }
  }, [visibleData, markers, colors.accent, colors.negative, colors.warning]);

  const showUnavailable = Boolean(isUnavailable) || (!isLoading && visibleData.length < 2);
  const displayValue = showUnavailable ? null : hovered ? hovered.value : summary?.endValue ?? null;
  const displayChangeAbs = showUnavailable
    ? null
    : hovered && summary
      ? hovered.value - summary.startValue
      : summary?.changeAbs ?? null;
  const displayChangePct = showUnavailable
    ? null
    : hovered && summary && summary.startValue !== 0
      ? ((hovered.value - summary.startValue) / Math.abs(summary.startValue)) * 100
      : summary?.changePct ?? null;

  const isPositive = (displayChangePct ?? 0) >= 0;
  const shouldMask = maskValues && isPrivacyMode;

  return (
    <div
      className={`bg-surface border border-hairline rounded-[8px] p-4 flex flex-col gap-3 ${className}`}
    >
      {/* Top ticker chip bar matching fiscal.ai */}
      {!hideTickerBar && (
        <div className="flex items-center justify-between gap-2">
          <div
            onClick={onSearchClick}
            className={`flex items-center gap-2 flex-1 min-w-0 h-9 px-2.5 rounded-[6px] bg-canvas border border-hairline ${
              onSearchClick ? "cursor-pointer hover:border-muted" : ""
            }`}
          >
            <Search className="h-3.5 w-3.5 text-muted shrink-0" strokeWidth={1.7} />
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] bg-accent text-white text-[11.5px] font-semibold tracking-[0.01em] shrink-0">
              <span>{ticker}</span>
              {onRemoveTicker && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveTicker();
                  }}
                  aria-label={`Fjern ${ticker}`}
                  className="hover:opacity-75 cursor-pointer"
                >
                  <X className="h-3 w-3" strokeWidth={2} />
                </button>
              )}
            </span>
          </div>
          {headerAction && <div className="shrink-0">{headerAction}</div>}
        </div>
      )}

      {/* Segmented timeframe controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex items-center gap-0.5 p-0.5 rounded-[6px] bg-control border border-hairline"
          role="group"
          aria-label="Tidsperiode"
        >
          {TIME_RANGES.map((r) => {
            const isActive = r === activeRange;
            return (
              <button
                key={r}
                type="button"
                onClick={() => handleRangeSelect(r)}
                className={`h-[26px] px-2 rounded-[4px] text-[11.5px] font-medium tabular-nums-lining transition-colors cursor-pointer ${
                  isActive
                    ? "bg-accent text-white"
                    : "text-secondary hover:text-primary hover:bg-control-active"
                }`}
              >
                {r}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isLoading && (
            <span className="inline-flex items-center gap-1.5 text-[11.5px] text-secondary">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-text" strokeWidth={1.8} />
              <span>Oppdaterer…</span>
            </span>
          )}
          {hideTickerBar && headerAction && <div>{headerAction}</div>}
        </div>
      </div>

      {/* Inline price + change readout */}
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 min-h-[26px]">
        <span className="text-[19px] font-semibold text-primary tabular-nums-lining tracking-[-0.015em]">
          {displayValue !== null
            ? shouldMask
              ? "•••"
              : formatCurrency(displayValue, currency, displayValue >= 1000 ? 0 : 2)
            : "–"}
        </span>
        {displayChangePct !== null && (
          <span
            className={`text-[12.5px] font-medium tabular-nums-lining ${
              isPositive ? "text-accent-text" : "text-negative"
            }`}
          >
            {!shouldMask && displayChangeAbs !== null
              ? `${displayChangeAbs >= 0 ? "+" : "-"}${formatCurrency(
                  Math.abs(displayChangeAbs),
                  currency,
                  2
                )} `
              : ""}
            ({formatPercent(displayChangePct, 1, true)})
          </span>
        )}
        <span className="text-[12px] text-secondary tabular-nums-lining">
          {hovered ? formatDateNb(hovered.time) : TIME_RANGE_LABELS[activeRange]}
        </span>
      </div>

      {/* TradingView Lightweight Charts canvas */}
      <div className="relative w-full" style={{ height }}>
        <div
          ref={containerRef}
          className={`w-full h-full transition-opacity duration-150 ${
            showUnavailable ? "opacity-0 pointer-events-none" : "opacity-100"
          }`}
        />
        {showUnavailable && (
          <div className="absolute inset-0 rounded-[6px] bg-canvas border border-hairline flex flex-col items-center justify-center text-center px-6 gap-2.5">
            <div className="h-9 w-9 rounded-[6px] bg-control border border-hairline flex items-center justify-center text-secondary">
              <AlertCircle className="h-4 w-4" strokeWidth={1.7} />
            </div>
            <div className="max-w-sm">
              <p className="text-[13px] font-medium text-primary">
                Ingen kurshistorikk tilgjengelig for {ticker}
              </p>
              <p className="text-[12px] text-secondary mt-1 leading-relaxed">
                {unavailableMessage ??
                  "Fant ikke ekte kurshistorikk fra markedsdatakilden for valgt periode. Kontroller at tickeren bruker riktig børs-suffiks."}
              </p>
            </div>
            {onFixTicker && (
              <button
                type="button"
                onClick={onFixTicker}
                className="mt-0.5 h-8 px-3 rounded-[6px] bg-control hover:bg-control-active border border-hairline text-[12px] font-medium text-primary transition-colors cursor-pointer"
              >
                {fixTickerLabel}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Clean summary footer matching fiscal.ai */}
      {!showUnavailable && summary && (
        <div className="rounded-[6px] bg-canvas border border-hairline px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] tabular-nums-lining">
          <div className="flex items-center gap-2 text-primary font-medium">
            <span>
              {formatDateNb(summary.startDate)} – {formatDateNb(summary.endDate)} ({activeRange})
            </span>
          </div>
          <div className="flex items-center gap-2 text-secondary">
            <span className="inline-flex items-center gap-1.5 text-primary font-medium">
              <span
                className={`h-2 w-2 rounded-full ${
                  summary.changePct >= 0 ? "bg-accent" : "bg-negative"
                }`}
              />
              <span>{ticker}</span>
            </span>
            <span className="text-muted">·</span>
            <span>
              Totalendring:{" "}
              <strong
                className={`font-semibold ${
                  summary.changePct >= 0 ? "text-accent-text" : "text-negative"
                }`}
              >
                {formatPercent(summary.changePct, 1, true)}
              </strong>
            </span>
            {summary.cagrPct !== null && (
              <>
                <span className="text-muted">·</span>
                <span>
                  CAGR:{" "}
                  <strong className="font-semibold text-primary">
                    {formatPercent(summary.cagrPct, 1, true)}
                  </strong>
                </span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
