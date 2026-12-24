import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { ProbeSample, TemperatureUnit } from '../../types';
import { formatTemp, fromCelsius } from '../../services/temperature';

interface ProbeChartProps {
  samples: ProbeSample[];
  targetC: number;
  unit: TemperatureUnit;
  label: string;
}

const DEFAULT_WIDTH = 480;
const HEIGHT = 170;
const PLOT = { left: 38, right: 14, top: 14, bottom: 24 };
const MAX_POINTS = 160;

/** Round numbers that split a range into about four parts */
function ticks(low: number, high: number): number[] {
  const step = [5, 10, 20, 25, 50, 100].find((size) => (high - low) / size <= 4.5) ?? 200;
  const result = [];
  for (let value = Math.ceil(low / step) * step; value <= high; value += step) result.push(value);
  return result;
}

/** Food temperature over time against the target. One series, so the caption names it. */
export function ProbeChart({ samples, targetC, unit, label }: ProbeChartProps) {
  const [hovered, setHovered] = useState<number | null>(null);

  // Drawn at the size it's shown, so the labels stay readable on a phone
  const figure = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  useEffect(() => {
    if (!figure.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(figure.current);
    return () => observer.disconnect();
  }, []);

  const chart = useMemo(() => {
    const all = samples.flatMap(([t, c]) => (c === null ? [] : [{ t, value: fromCelsius(c, unit) }]));
    const every = Math.ceil(all.length / MAX_POINTS);
    const points = all.filter((_, i) => i % every === 0 || i === all.length - 1);
    if (points.length < 2) return null;

    const target = fromCelsius(targetC, unit);
    const values = [...points.map(({ value }) => value), target];
    const pad = unit === 'F' ? 10 : 5;
    const low = Math.min(...values) - pad;
    const high = Math.max(...values) + pad;
    const start = points[0].t;
    const minutes = Math.max((points[points.length - 1].t - start) / 60_000, 1);

    const x = (t: number) => PLOT.left + ((t - start) / 60_000 / minutes) * (width - PLOT.left - PLOT.right);
    const y = (value: number) => PLOT.top + ((high - value) / (high - low)) * (HEIGHT - PLOT.top - PLOT.bottom);
    return {
      points: points.map((point) => ({ ...point, x: x(point.t), y: y(point.value), minute: (point.t - start) / 60_000 })),
      yTicks: ticks(low, high).map((value) => ({ value, y: y(value) })),
      targetY: y(target),
      minutes,
    };
  }, [samples, targetC, unit, width]);

  if (!chart) {
    return (
      <figure ref={figure} style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-tertiary)' }}>
        The chart starts once there are a few readings.
      </figure>
    );
  }

  const { points } = chart;
  const last = points[points.length - 1];
  const shown = hovered === null ? null : points[Math.min(hovered, points.length - 1)];

  function follow(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * width;
    let nearest = 0;
    points.forEach((point, i) => {
      if (Math.abs(point.x - at) < Math.abs(points[nearest].x - at)) nearest = i;
    });
    setHovered(nearest);
  }

  const text = { fontSize: 12, fill: 'var(--text-tertiary)' };
  // The target's name sits on whichever side of its line has no data in the way
  const targetLabelY = chart.targetY > PLOT.top + 14 ? chart.targetY - 5 : chart.targetY + 14;

  return (
    <figure ref={figure} style={{ margin: 0 }}>
      <figcaption style={{ fontSize: '0.8125rem', color: 'var(--text-tertiary)', marginBottom: '0.25rem', minHeight: '1.25rem' }}>
        {shown
          ? <><strong style={{ color: 'var(--text-primary)' }}>{Math.round(shown.value)}°{unit}</strong> after {shown.minute < 1 ? 'under a minute' : `${Math.round(shown.minute)} min`}. Target {formatTemp(targetC, unit)}</>
          : label}
      </figcaption>
      <svg
        viewBox={`0 0 ${width} ${HEIGHT}`}
        role="img"
        aria-label={`${label}: now ${Math.round(last.value)}°${unit}, started at ${Math.round(points[0].value)}°${unit}, target ${formatTemp(targetC, unit)}`}
        width={width}
        height={HEIGHT}
        style={{ maxWidth: '100%', display: 'block', touchAction: 'pan-y' }}
        onPointerMove={follow}
        onPointerDown={follow}
        onPointerLeave={() => setHovered(null)}
      >
        {chart.yTicks.map(({ value, y }) => (
          <g key={value}>
            <line x1={PLOT.left} x2={width - PLOT.right} y1={y} y2={y} stroke="var(--border-primary)" strokeWidth={1} />
            <text x={PLOT.left - 6} y={y + 4} textAnchor="end" {...text} style={{ fontVariantNumeric: 'tabular-nums' }}>{value}</text>
          </g>
        ))}
        <text x={PLOT.left} y={HEIGHT - 6} {...text}>start</text>
        <text x={width - PLOT.right} y={HEIGHT - 6} textAnchor="end" {...text}>
          {Math.round(chart.minutes)} min
        </text>

        <line
          x1={PLOT.left} x2={width - PLOT.right} y1={chart.targetY} y2={chart.targetY}
          stroke="var(--text-secondary)" strokeWidth={1.5} strokeDasharray="6 4"
        />
        <text x={PLOT.left + 6} y={targetLabelY} {...text} fill="var(--text-secondary)">
          Target {formatTemp(targetC, unit)}
        </text>

        <path
          d={points.map(({ x, y }, i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join('')}
          fill="none" stroke="var(--chart-line)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
        />
        {shown && (
          <line x1={shown.x} x2={shown.x} y1={PLOT.top} y2={HEIGHT - PLOT.bottom} stroke="var(--border-secondary)" strokeWidth={1} />
        )}
        <circle
          cx={(shown ?? last).x} cy={(shown ?? last).y} r={5}
          fill="var(--chart-line)" stroke="var(--card-bg)" strokeWidth={2}
        />
      </svg>
    </figure>
  );
}
