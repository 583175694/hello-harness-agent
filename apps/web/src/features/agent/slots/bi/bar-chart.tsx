import type { SlotRendererProps } from '../slot-registry';

interface BarData {
  categories: string[];
  values: number[];
  unit?: string;
}

function parseBarData(raw: unknown): BarData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.categories) || !Array.isArray(obj.values)) return null;
  if (!obj.categories.length || !obj.values.length) return null;
  if (!obj.categories.every((c): c is string => typeof c === 'string' && c.length > 0)) {
    return null;
  }
  if (!obj.values.every((v): v is number => typeof v === 'number' && Number.isFinite(v))) {
    return null;
  }
  return {
    categories: obj.categories,
    values: obj.values,
    ...(typeof obj.unit === 'string' ? { unit: obj.unit } : {}),
  };
}

export default function BarChartWidget({ widget }: SlotRendererProps) {
  const data = parseBarData(widget.data);
  if (!data) {
    return (
      <div className="rounded-lg border border-border-subtle bg-surface-subtle px-3 py-2 text-xs text-text-secondary">
        {widget.fallback?.text ?? widget.title}
      </div>
    );
  }
  const { categories, values, unit } = data;
  const max = Math.max(...values.map((v) => Math.abs(v)), 1);
  return (
    <section
      className="my-2 rounded-xl border border-border-subtle bg-surface-elevated p-3"
      data-slot-type={widget.type}
      aria-label={widget.title}
    >
      <header className="mb-2 flex items-center justify-between text-xs font-medium text-text-primary">
        <span>{widget.title}</span>
        {unit ? <span className="text-text-muted">{unit}</span> : null}
      </header>
      <div className="space-y-1.5">
        {categories.map((label, idx) => {
          const val = values[idx] ?? 0;
          const pct = Math.min(100, Math.round((Math.abs(val) / max) * 100));
          return (
            <div key={label} className="grid grid-cols-[5rem_1fr_auto] items-center gap-2 text-xs">
              <span className="truncate text-text-secondary">{label}</span>
              <div className="h-2 overflow-hidden rounded-full bg-surface-subtle">
                <div
                  className="h-full rounded-full bg-accent-primary"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className="tabular-nums text-text-primary">
                {val}
                {unit ? ` ${unit}` : ''}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
