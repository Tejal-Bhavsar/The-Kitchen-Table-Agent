/**
 * Small server-rendered SVG charts for the dashboard (D-063). One series each,
 * so one color and no legend; the title names the series. Every bar has a
 * hover tooltip (<title>) and a hit area taller than the bar; every chart has
 * a table view underneath for screen readers and exact numbers.
 */

export interface Datum {
  label: string;
  value: number;
  /** Shown in the tooltip and the table. */
  display: string;
}

/** Every chart is drawn at one width, so text is the same size in all of them. */
const W = 520;

/** Vertical bars over time or per item, with an optional dashed goal line. */
export function Columns({ data, height = 200, goal, goalLabel, axisLabel, floor = 1 }: { data: Datum[]; height?: number; goal?: number; goalLabel?: string; axisLabel: (v: number) => string; floor?: number }) {
  const top = 16;
  const bottom = 24;
  const left = 44;
  const plotH = height - top - bottom;
  const max = Math.max(goal ?? 0, ...data.map((d) => d.value), floor);
  const nice = niceMax(max);
  const step = (W - left) / Math.max(data.length, 1);
  const barW = Math.max(2, Math.min(28, step - 2)); // 2px surface gap between bars
  const y = (v: number) => top + plotH - (v / nice) * plotH;
  const ticks = [0, nice / 2, nice];
  return (
    <svg viewBox={`0 0 ${W} ${height}`} className="chart" role="img" aria-label={`${data.length} bars`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={left} x2={W} y1={y(t)} y2={y(t)} className="grid" />
          <text x={left - 6} y={y(t)} className="tick" textAnchor="end" dominantBaseline="middle">{axisLabel(t)}</text>
        </g>
      ))}
      {goal !== undefined ? (
        <g>
          <line x1={left} x2={W} y1={y(goal)} y2={y(goal)} className="goal" />
          <text x={W - 4} y={y(goal) - 5} className="tick" textAnchor="end">{goalLabel}</text>
        </g>
      ) : null}
      {data.map((d, i) => {
        const x = left + i * step + (step - barW) / 2;
        const h = Math.max(d.value > 0 ? 2 : 0, (d.value / nice) * plotH);
        return (
          <g key={`${d.label}-${i}`} className="mark">
            <title>{`${d.label}: ${d.display}`}</title>
            <rect x={left + i * step} y={top} width={step} height={plotH} className="hit" />
            {h > 0 ? <path d={roundedTop(x, top + plotH - h, barW, h)} className="bar" /> : null}
          </g>
        );
      })}
      {data.length <= 16
        ? data.map((d, i) => ((data.length - 1 - i) % Math.ceil(data.length / 7) === 0 ? (
            <text key={`l-${i}`} x={left + i * step + step / 2} y={height - 6} className="tick" textAnchor="middle">{d.label}</text>
          ) : null))
        : null}
    </svg>
  );
}

/** Horizontal bars for categories, labelled directly with their values. */
export function Bars({ data }: { data: Datum[] }) {
  const rowH = 26;
  const labelW = 170;
  const valueW = 48;
  const height = data.length * rowH + 4;
  const max = Math.max(...data.map((d) => d.value), 1);
  const plotW = W - labelW - valueW;
  return (
    <svg viewBox={`0 0 ${W} ${height}`} className="chart" role="img" aria-label={`${data.length} bars`}>
      {data.map((d, i) => {
        const yy = i * rowH + 4;
        const w = d.value > 0 ? Math.max(3, (d.value / max) * plotW) : 0;
        return (
          <g key={d.label} className="mark">
            <title>{`${d.label}: ${d.display}`}</title>
            <rect x={0} y={yy} width={W} height={rowH - 2} className="hit" />
            <text x={labelW - 8} y={yy + rowH / 2} className="cat" textAnchor="end" dominantBaseline="middle">{d.label}</text>
            {w > 0 ? <path d={roundedRight(labelW, yy + 5, w, rowH - 12)} className="bar" /> : null}
            <text x={labelW + w + 6} y={yy + rowH / 2} className="val" dominantBaseline="middle">{d.display}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function DataTable({ caption, rows, columns, summary = "Table view" }: { caption: string; rows: Array<Array<string | number>>; columns: string[]; summary?: string }) {
  return (
    <details className="tableview">
      <summary>{summary}</summary>
      <table>
        <caption className="sr">{caption}</caption>
        <thead><tr>{columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </details>
  );
}

function niceMax(v: number): number {
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** A bar with 4px rounded top corners, square at the baseline. */
function roundedTop(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** A bar with 4px rounded right corners, square at the baseline on the left. */
function roundedRight(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, h / 2, w);
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
}
