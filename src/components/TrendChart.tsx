import { useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import type { TrendPeriod, TrendPoint } from '@/data/types';
import { formatAxis } from '@/lib/format';
import type { Parameter, ThresholdBand } from '@/shared/risk';
import { fonts, makeStyles, useTheme } from '@/theme';

interface TrendChartProps {
  points: TrendPoint[];
  /** Picks the Figma line color (temperature tan, humidity blue, ammonia gray) */
  parameter: Parameter;
  /** Bands of the charted parameter — drawn as green/yellow/red zones */
  bands: ThresholdBand[];
  period: TrendPeriod;
  height?: number;
  /** Full spoken summary for TalkBack (charts are not readable otherwise) */
  accessibilityLabel: string;
}

const PAD = { left: 40, right: 12, top: 12, bottom: 28 };
const FONT = fonts.ui;

/** Split points into runs of consecutive non-empty buckets; a null bucket breaks the line. */
export function segments(points: TrendPoint[]): { i: number; p: TrendPoint }[][] {
  const out: { i: number; p: TrendPoint }[][] = [];
  let cur: { i: number; p: TrendPoint }[] = [];
  points.forEach((p, i) => {
    if (p.avg_value === null) {
      if (cur.length) out.push(cur);
      cur = [];
    } else {
      cur.push({ i, p });
    }
  });
  if (cur.length) out.push(cur);
  return out;
}

/**
 * Line chart of bucket averages with a min–max range, threshold bands shaded
 * behind it, dotted lines at the edges of the safe range (Figma), and
 * VISIBLE gaps (gray columns, broken line) where no data was recorded —
 * e.g. during a power outage. Gaps are never interpolated.
 */
export function TrendChart({ points, parameter, bands, period, height = 200, accessibilityLabel }: TrendChartProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);

  const onLayout = (e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width));

  const geometry = useMemo(() => {
    if (width === 0 || points.length === 0) return null;
    const values = points.flatMap((p) => [p.min_value, p.max_value]).filter((v): v is number => v !== null);
    const safe = bands.find((b) => b.risk_level === 'low');
    const anchors = [safe?.min_value, safe?.max_value].filter((v): v is number => v !== null && v !== undefined);
    let lo = Math.min(...values, ...anchors);
    let hi = Math.max(...values, ...anchors);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
    const span = Math.max(hi - lo, 1);
    lo = Math.max(0, lo - span * 0.15);
    hi = hi + span * 0.15;

    const plotW = width - PAD.left - PAD.right;
    const plotH = height - PAD.top - PAD.bottom;
    const step = plotW / Math.max(points.length, 1);
    const x = (i: number) => PAD.left + step * (i + 0.5);
    const y = (v: number) => PAD.top + plotH - ((v - lo) / (hi - lo)) * plotH;
    const clampY = (v: number | null, fallback: number) =>
      v === null ? fallback : Math.min(Math.max(y(v), PAD.top), PAD.top + plotH);

    const bandRects = bands.map((b) => {
      const top = clampY(b.max_value, PAD.top);
      const bottom = clampY(b.min_value, PAD.top + plotH);
      return {
        key: `${b.risk_level}-${b.min_value}`,
        y: top,
        h: Math.max(0, bottom - top),
        color: colors.risk[b.risk_level].band,
      };
    });

    const segs = segments(points);
    const lines = segs.map((seg) =>
      seg.map(({ i, p }, k) => `${k === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.avg_value!).toFixed(1)}`).join(' '),
    );
    const ranges = segs
      .filter((seg) => seg.length > 1)
      .map((seg) => {
        const top = seg
          .map(({ i, p }, k) => `${k === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.max_value!).toFixed(1)}`)
          .join(' ');
        const bottom = [...seg]
          .reverse()
          .map(({ i, p }) => `L${x(i).toFixed(1)},${y(p.min_value!).toFixed(1)}`)
          .join(' ');
        return `${top} ${bottom} Z`;
      });
    const dots = segs.filter((s) => s.length === 1).map((s) => ({ cx: x(s[0].i), cy: y(s[0].p.avg_value!) }));
    const gaps = points
      .map((p, i) => (p.avg_value === null ? { x: PAD.left + step * i, w: step } : null))
      .filter((g): g is { x: number; w: number } => g !== null);

    const ticks = Array.from({ length: 5 }, (_, k) => lo + ((hi - lo) * k) / 4);
    const labelEvery = Math.max(1, Math.ceil(points.length / 5));
    const xLabels = points
      .map((p, i) => ({ i, label: formatAxis(p.bucket_start, period) }))
      .filter(({ i }) => i % labelEvery === 0);

    const safeLines = anchors.map((v) => y(v)).filter((v) => v >= PAD.top && v <= PAD.top + plotH);

    return { plotH, bandRects, lines, ranges, dots, gaps, ticks, xLabels, safeLines, x, y };
  }, [width, points, bands, height, period, colors]);

  return (
    <View
      style={[styles.wrap, { height }]}
      onLayout={onLayout}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      {geometry ? (
        <Svg width={width} height={height}>
          <Rect
            x={PAD.left}
            y={PAD.top}
            width={width - PAD.left - PAD.right}
            height={geometry.plotH}
            fill={colors.chart.plot}
          />
          {/* threshold zones */}
          {geometry.bandRects.map((b) => (
            <Rect key={b.key} x={PAD.left} y={b.y} width={width - PAD.left - PAD.right} height={b.h} fill={b.color} />
          ))}
          {/* grid + y axis */}
          {geometry.ticks.map((v) => (
            <G key={v}>
              <Line
                x1={PAD.left}
                x2={width - PAD.right}
                y1={geometry.y(v)}
                y2={geometry.y(v)}
                stroke={colors.chart.grid}
                strokeWidth={1}
              />
              <SvgText
                x={PAD.left - 6}
                y={geometry.y(v) + 4}
                fontSize={11}
                fontFamily={FONT}
                fill={colors.chart.axis}
                textAnchor="end"
              >
                {Math.round(v)}
              </SvgText>
            </G>
          ))}
          {/* data gaps: gray columns so outages are obvious */}
          {geometry.gaps.map((g) => (
            <Rect
              key={`gap-${g.x}`}
              x={g.x}
              y={PAD.top}
              width={g.w + 0.5}
              height={geometry.plotH}
              fill={colors.skeleton}
              opacity={0.75}
            />
          ))}
          {/* edges of the safe range */}
          {geometry.safeLines.map((ly) => (
            <Line
              key={`safe${ly}`}
              x1={PAD.left}
              x2={width - PAD.right}
              y1={ly}
              y2={ly}
              stroke={colors.chart.threshold}
              strokeWidth={2}
              strokeDasharray="2 5"
              strokeLinecap="round"
            />
          ))}
          {geometry.ranges.map((d, k) => (
            <Path key={`r${k}`} d={d} fill={colors.chart.range} />
          ))}
          {geometry.lines.map((d, k) => (
            <Path
              key={`l${k}`}
              d={d}
              stroke={colors.chart.line[parameter]}
              strokeWidth={2.5}
              fill="none"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          {geometry.dots.map((c) => (
            <Circle key={`d${c.cx}`} cx={c.cx} cy={c.cy} r={3} fill={colors.chart.line[parameter]} />
          ))}
          {geometry.xLabels.map(({ i, label }) => (
            <SvgText
              key={`x${i}`}
              x={geometry.x(i)}
              y={height - 8}
              fontSize={11}
              fontFamily={FONT}
              fill={colors.chart.axis}
              textAnchor="middle"
            >
              {label}
            </SvgText>
          ))}
        </Svg>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles(() =>
  StyleSheet.create({
    wrap: { width: '100%' },
  }),
);
