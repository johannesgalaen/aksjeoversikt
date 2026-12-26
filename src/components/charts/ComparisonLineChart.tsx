"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AreaSeries,
  ColorType,
  CrosshairMode,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from "lightweight-charts";
import { useTheme } from "@/contexts/ThemeContext";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { formatNOK, formatPercent } from "@/components/ui/PrivacyValue";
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
} from "./chartUtils";

export interface BenchmarkSeriesInput {
  id: string;
  label: string;
  data: PricePoint[];
  defaultVisible?: boolean;
}

export interface ComparisonLineChartProps {
  /** Primary series label (e.g. "Portefølje") */
  primaryLabel?: string;
  /** Primary series data (e.g. portfolio value in NOK or index points) */
  primaryData: PricePoint[];
  /** Optional benchmark series (e.g. OSEBX, S&P 500) */
  benchmarks?: BenchmarkSeriesInput[];
  /** Chart height in pixels */
  height?: number;
  /** Default selected range */
  defaultRange?: TimeRange;
  /** Controlled range */
  range?: TimeRange;
  onRangeChange?: (range: TimeRange) => void;
  /** Currency label when showing absolute primary values */
  currency?: string;
  /** Mask primary NOK value when Privacy Mode is active (percentages remain visible) */
  maskPrimaryValue?: boolean;
  className?: string;
}

function toPercentSeries(points: PricePoint[]): PricePoint[] {
  if (points.length === 0) return [];
  const base = points[0].value;
  if (!Number.isFinite(base) || base === 0) return points.map((p) => ({ time: p.time, value: 0 }));
  return points.map((p) => ({
    time: p.time,
    value: Number((((p.value - base) / Math.abs(base)) * 100).toFixed(2)),
  }));
}

export function ComparisonLineChart({
  primaryLabel = "Portefølje",
  primaryData,
  benchmarks = [],
  height = 290,
  defaultRange = "1Å",
  range: controlledRange,
  onRangeChange,
  maskPrimaryValue = true,
  className = "",
}: ComparisonLineChartProps) {
  const { theme } = useTheme();
  const { isPrivacyMode } = usePrivacy();
  const [internalRange, setInternalRange] = useState<TimeRange>(defaultRange);
  const activeRange = controlledRange ?? internalRange;

  const [enabledBenchmarks, setEnabledBenchmarks] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const b of benchmarks) {
      initial[b.id] = b.defaultVisible ?? true;
    }
    return initial;
  });

  const [hoveredReadout, setHoveredReadout] = useState<{
    time: string;
    primaryPct: number | null;
    primaryRaw: number | null;
    benchmarks: Record<string, number>;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const primarySeriesRef = useRef<ISeriesApi<"Area"> | null>(null);
  const benchSeriesRefs = useRef<Map<string, ISeriesApi<"Line">>>(new Map());

  const colors = useMemo(() => getChartThemeColors(theme), [theme]);

  const activeBenchmarkList = useMemo(
    () => benchmarks.filter((b) => enabledBenchmarks[b.id]),
    [benchmarks, enabledBenchmarks]
  );

  const slicedPrimary = useMemo(
    () => sliceSeriesByRange(normalizeSeries(primaryData), activeRange),
    [primaryData, activeRange]
  );

  const primaryRawByDate = useMemo(() => {
    const map = new Map<string, number>();
    for (const pt of slicedPrimary) map.set(pt.time, pt.value);
    return map;
  }, [slicedPrimary]);

  const primaryPctSeries = useMemo(() => toPercentSeries(slicedPrimary), [slicedPrimary]);

  const benchmarkPctSeriesMap = useMemo(() => {
    const startDate = slicedPrimary[0]?.time;
    const endDate = slicedPrimary[slicedPrimary.length - 1]?.time;
    const map = new Map<string, PricePoint[]>();
    for (const b of benchmarks) {
      const clean = normalizeSeries(b.data);
      const bounded =
        startDate && endDate
          ? clean.filter((pt) => pt.time >= startDate && pt.time <= endDate)
          : sliceSeriesByRange(clean, activeRange);
      map.set(b.id, toPercentSeries(bounded));
    }
    return map;
  }, [benchmarks, slicedPrimary, activeRange]);

  const primarySummary = useMemo(() => computeSeriesSummary(slicedPrimary), [slicedPrimary]);

  const handleRangeSelect = (next: TimeRange) => {
    if (controlledRange === undefined) setInternalRange(next);
    onRangeChange?.(next);
  };

  const toggleBenchmark = (id: string) => {
    setEnabledBenchmarks((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Mount chart once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const initialColors = getChartThemeColors(theme);
    const chart = createChart(el, {
      width: el.clientWidth || 640,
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
      localization: {
        priceFormatter: (val: number) => {
          const sign = val > 0 ? "+" : "";
          const formatted = new Intl.NumberFormat("nb-NO", {
            minimumFractionDigits: 1,
            maximumFractionDigits: 1,
          }).format(val);
          return `${sign}${formatted}%`;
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

    const primarySeries = chart.addSeries(AreaSeries, {
      lineColor: initialColors.line,
      topColor: initialColors.areaTop,
      bottomColor: initialColors.areaBottom,
      lineWidth: 2,
      lastValueVisible: true,
      priceLineVisible: false,
    });

    chartRef.current = chart;
    primarySeriesRef.current = primarySeries;
    const benchMap = benchSeriesRefs.current;

    const handleCrosshair = (param: { time?: Time; seriesData: Map<unknown, unknown> }) => {
      if (!param.time) {
        setHoveredReadout(null);
        return;
      }
      const timeStr = typeof param.time === "string" ? param.time : String(param.time);
      const pPoint = param.seriesData.get(primarySeries) as { value?: number } | undefined;
      const benchVals: Record<string, number> = {};
      benchMap.forEach((series, id) => {
        const bPoint = param.seriesData.get(series) as { value?: number } | undefined;
        if (bPoint && typeof bPoint.value === "number") {
          benchVals[id] = bPoint.value;
        }
      });

      setHoveredReadout({
        time: timeStr,
        primaryPct: pPoint && typeof pPoint.value === "number" ? pPoint.value : null,
        primaryRaw: null,
        benchmarks: benchVals,
      });
    };

    chart.subscribeCrosshairMove(handleCrosshair);

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const width = Math.floor(entry.contentRect.width);
        if (width > 0) chart.applyOptions({ width });
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.unsubscribeCrosshairMove(handleCrosshair);
      chart.remove();
      chartRef.current = null;
      primarySeriesRef.current = null;
      benchMap.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height]);

  // Update theme colors dynamically
  useEffect(() => {
    const chart = chartRef.current;
    const primarySeries = primarySeriesRef.current;
    if (!chart || !primarySeries) return;

    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: colors.background },
        textColor: colors.text,
      },
      grid: { horzLines: { color: colors.grid } },
      timeScale: { borderColor: colors.border },
      crosshair: {
        vertLine: { color: colors.crosshair, labelBackgroundColor: colors.crosshairLabelBg },
        horzLine: { color: colors.crosshair, labelBackgroundColor: colors.crosshairLabelBg },
      },
    });

    primarySeries.applyOptions({
      lineColor: colors.line,
      topColor: colors.areaTop,
      bottomColor: colors.areaBottom,
    });
  }, [colors]);

  // Sync primary & benchmark series data
  useEffect(() => {
    const chart = chartRef.current;
    const primarySeries = primarySeriesRef.current;
    if (!chart || !primarySeries) return;

    primarySeries.setData(
      primaryPctSeries.map((pt) => ({ time: pt.time as Time, value: pt.value }))
    );

    const benchPalette = [colors.benchmark1, colors.benchmark2, colors.textMuted];
    const activeIds = new Set(activeBenchmarkList.map((b) => b.id));

    // Remove disabled benchmark series
    for (const [id, series] of benchSeriesRefs.current.entries()) {
      if (!activeIds.has(id)) {
        chart.removeSeries(series);
        benchSeriesRefs.current.delete(id);
      }
    }

    // Add or update enabled benchmark series
    activeBenchmarkList.forEach((b, index) => {
      const strokeColor = benchPalette[index % benchPalette.length];
      let series = benchSeriesRefs.current.get(b.id);
      if (!series) {
        series = chart.addSeries(LineSeries, {
          color: strokeColor,
          lineWidth: 1,
          lineStyle: index === 0 ? LineStyle.Solid : LineStyle.Dashed,
          lastValueVisible: true,
          priceLineVisible: false,
        });
        benchSeriesRefs.current.set(b.id, series);
      } else {
        series.applyOptions({ color: strokeColor });
      }
      const pts = benchmarkPctSeriesMap.get(b.id) ?? [];
      series.setData(pts.map((pt) => ({ time: pt.time as Time, value: pt.value })));
    });

    if (primaryPctSeries.length >= 2) {
      const leftPad = Math.max(0.8, primaryPctSeries.length * 0.045);
      const rightPad = Math.max(0.5, primaryPctSeries.length * 0.025);
      chart.timeScale().setVisibleLogicalRange({
        from: -leftPad,
        to: primaryPctSeries.length - 1 + rightPad,
      });
    } else {
      chart.timeScale().fitContent();
    }
  }, [primaryPctSeries, activeBenchmarkList, benchmarkPctSeriesMap, colors]);

  const benchColors = [colors.benchmark1, colors.benchmark2, colors.textMuted];
  const latestPrimaryPct = primarySummary?.changePct ?? null;
  const displayPrimaryPct = hoveredReadout?.primaryPct ?? latestPrimaryPct;
  const hoveredRawVal = hoveredReadout ? primaryRawByDate.get(hoveredReadout.time) ?? null : null;
  const displayPrimaryValue = hoveredRawVal ?? primarySummary?.endValue ?? null;

  return (
    <div
      className={`bg-surface border border-hairline rounded-[8px] p-4 flex flex-col gap-3 ${className}`}
    >
      {/* Top controls: timeframe selector + benchmark toggles */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-[5px] bg-accent-soft border border-accent/30 text-accent-text text-[11.5px] font-semibold">
            <span className="h-2 w-2 rounded-full bg-accent" />
            {primaryLabel}
          </span>

          {benchmarks.map((b, idx) => {
            const isOn = Boolean(enabledBenchmarks[b.id]);
            const dotColor = benchColors[idx % benchColors.length];
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => toggleBenchmark(b.id)}
                className={`inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-[5px] text-[11.5px] font-medium border transition-colors cursor-pointer ${
                  isOn
                    ? "bg-control-active text-primary border-hairline"
                    : "bg-control/60 text-muted border-transparent hover:text-secondary"
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: isOn ? dotColor : "var(--text-muted)" }}
                />
                <span>{b.label}</span>
              </button>
            );
          })}
        </div>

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
                className={`h-[24px] px-2 rounded-[4px] text-[11.5px] font-medium tabular-nums-lining transition-colors cursor-pointer ${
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
      </div>

      {/* Inline readout */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 min-h-[24px]">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          {displayPrimaryPct !== null && (
            <span
              className={`text-[18px] font-semibold tabular-nums-lining tracking-[-0.015em] ${
                displayPrimaryPct >= 0 ? "text-accent-text" : "text-negative"
              }`}
            >
              {formatPercent(displayPrimaryPct, 1, true)}
            </span>
          )}
          {displayPrimaryValue !== null && (
            <span className="text-[12.5px] text-secondary tabular-nums-lining">
              {maskPrimaryValue && isPrivacyMode ? "•••" : formatNOK(displayPrimaryValue, 0)}
            </span>
          )}
          <span className="text-[12px] text-muted tabular-nums-lining">
            {hoveredReadout ? formatDateNb(hoveredReadout.time) : TIME_RANGE_LABELS[activeRange]}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[12px] tabular-nums-lining">
          {activeBenchmarkList.map((b, idx) => {
            const series = benchmarkPctSeriesMap.get(b.id) ?? [];
            const val =
              hoveredReadout?.benchmarks[b.id] ??
              (series.length > 0 ? series[series.length - 1].value : null);
            if (val === null) return null;
            return (
              <span key={b.id} className="inline-flex items-center gap-1.5 text-secondary">
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: benchColors[idx % benchColors.length] }}
                />
                <span>{b.label}:</span>
                <strong className="font-medium text-primary">{formatPercent(val, 1, true)}</strong>
              </span>
            );
          })}
        </div>
      </div>

      {/* TradingView Lightweight Charts canvas */}
      <div className="relative w-full" style={{ height }}>
        <div ref={containerRef} className="w-full h-full" />
        {slicedPrimary.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center text-[12.5px] text-secondary bg-surface/90">
            Ingen porteføljehistorikk tilgjengelig ennå.
          </div>
        )}
      </div>

      {/* Summary footer */}
      {primarySummary && (
        <div className="rounded-[6px] bg-canvas border border-hairline px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] tabular-nums-lining">
          <span className="text-primary font-medium">
            {formatDateNb(primarySummary.startDate)} – {formatDateNb(primarySummary.endDate)} ({activeRange})
          </span>
          <div className="flex items-center gap-2 text-secondary">
            <span>
              Totalendring:{" "}
              <strong
                className={`font-semibold ${
                  primarySummary.changePct >= 0 ? "text-accent-text" : "text-negative"
                }`}
              >
                {formatPercent(primarySummary.changePct, 1, true)}
              </strong>
            </span>
            {primarySummary.cagrPct !== null && (
              <>
                <span className="text-muted">·</span>
                <span>
                  CAGR:{" "}
                  <strong className="font-semibold text-primary">
                    {formatPercent(primarySummary.cagrPct, 1, true)}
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
