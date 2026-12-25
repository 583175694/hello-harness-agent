import { useMemo, useState } from 'react';
import { parseJsonPreviewText } from '../../../lib/parse-json-preview';

export type StructuredTableData = {
  kind: 'table';
  columns: string[];
  rows: Array<{ values: string[]; numericFlags: boolean[] }>;
  totalRows: number;
  meta?: Array<{ key: string; value: string }>;
};

export type StructuredKvData = {
  kind: 'kv';
  entries: Array<{ key: string; value: string }>;
};

export type StructuredDataResult = StructuredTableData | StructuredKvData;

const TABLE_ARRAY_KEYS = ['items', 'rows', 'data', 'list', 'results', 'lines'] as const;
const MAX_OBJECT_COLUMNS = 12;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumericValue(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return false;
    return /^-?\d+(?:\.\d+)?%?$/.test(trimmed);
  }
  return false;
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function extractTopMeta(
  obj: Record<string, unknown>,
  skipKeys: Set<string>,
): Array<{ key: string; value: string }> {
  const entries: Array<{ key: string; value: string }> = [];
  for (const [key, value] of Object.entries(obj)) {
    if (skipKeys.has(key)) continue;
    if (value === null || value === undefined) continue;
    if (typeof value === 'object') continue;
    entries.push({ key, value: String(value) });
  }
  return entries;
}

function buildObjectArrayTable(
  records: Array<Record<string, unknown>>,
  totalRows: number,
  meta?: Array<{ key: string; value: string }>,
): StructuredTableData | null {
  const columnSet = new Set<string>();
  for (const record of records) {
    for (const key of Object.keys(record)) {
      columnSet.add(key);
      if (columnSet.size >= MAX_OBJECT_COLUMNS) break;
    }
    if (columnSet.size >= MAX_OBJECT_COLUMNS) break;
  }
  const columns = [...columnSet];
  if (!columns.length) return null;
  const rows = records.map((record) => ({
    values: columns.map((col) => formatCellValue(record[col])),
    numericFlags: columns.map((col) => isNumericValue(record[col])),
  }));
  return {
    kind: 'table',
    columns,
    rows,
    totalRows,
    meta: meta?.length ? meta : undefined,
  };
}

export function extractStructuredData(previewText?: string): StructuredDataResult | null {
  if (!previewText) return null;
  const trimmed = previewText.trimStart();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  const parsed = parseJsonPreviewText(previewText);
  if (!parsed || typeof parsed !== 'object') return null;
  if (!Array.isArray(parsed) && '_unparsed' in parsed) return null;

  // Shape B (top-level array of objects)
  if (Array.isArray(parsed)) {
    if (parsed.length > 0 && parsed.every((item) => isPlainObject(item))) {
      return buildObjectArrayTable(parsed as Array<Record<string, unknown>>, parsed.length);
    }
    return null;
  }

  const obj = parsed as Record<string, unknown>;

  // Shape A: { fields: string[], items|rows|data: unknown[][] } (e.g. Tushare)
  if (
    Array.isArray(obj.fields) &&
    obj.fields.length > 0 &&
    obj.fields.every((field) => typeof field === 'string')
  ) {
    const columns = obj.fields as string[];
    const arrayKey = (['items', 'rows', 'data'] as const).find((key) =>
      Array.isArray(obj[key]),
    );
    if (arrayKey) {
      const rawRows = obj[arrayKey] as unknown[];
      if (rawRows.every((row) => Array.isArray(row))) {
        const tupleRows = rawRows as unknown[][];
        const declaredCount =
          typeof obj.rows === 'number' && Number.isFinite(obj.rows) ? obj.rows : tupleRows.length;
        const meta = extractTopMeta(obj, new Set(['fields', arrayKey]));
        return {
          kind: 'table',
          columns,
          rows: tupleRows.map((row) => ({
            values: columns.map((_, idx) => formatCellValue(row[idx])),
            numericFlags: columns.map((_, idx) => isNumericValue(row[idx])),
          })),
          totalRows: Math.max(declaredCount, tupleRows.length),
          meta: meta.length ? meta : undefined,
        };
      }
    }
  }

  // Shape B (nested array of objects under items/rows/data/list/results/lines)
  for (const key of TABLE_ARRAY_KEYS) {
    const candidate = obj[key];
    if (
      Array.isArray(candidate) &&
      candidate.length > 0 &&
      candidate.every((item) => isPlainObject(item))
    ) {
      const declaredCount =
        typeof obj.rows === 'number' && Number.isFinite(obj.rows)
          ? obj.rows
          : typeof obj.total === 'number' && Number.isFinite(obj.total)
            ? obj.total
            : candidate.length;
      const meta = extractTopMeta(obj, new Set([key]));
      return buildObjectArrayTable(
        candidate as Array<Record<string, unknown>>,
        Math.max(declaredCount, candidate.length),
        meta,
      );
    }
  }

  // Shape C: Flat/shallow key-value object
  const entries: Array<{ key: string; value: string }> = [];
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) continue;
    if (typeof value === 'object' && value !== null) {
      const serialized = formatCellValue(value);
      if (serialized.length > 120) return null;
      entries.push({ key, value: serialized });
    } else {
      entries.push({ key, value: formatCellValue(value) });
    }
    if (entries.length > 20) return null;
  }
  if (entries.length > 0) {
    return { kind: 'kv', entries };
  }

  return null;
}

export function StructuredDataView({
  data,
  truncated = false,
  defaultRowLimit = 10,
  compact = false,
}: {
  data: StructuredDataResult;
  truncated?: boolean;
  defaultRowLimit?: number;
  compact?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);

  const visibleRows = useMemo(() => {
    if (data.kind !== 'table') return [];
    return expanded ? data.rows : data.rows.slice(0, defaultRowLimit);
  }, [data, expanded, defaultRowLimit]);

  if (data.kind === 'kv') {
    return (
      <dl className={`structured-kv ${compact ? 'structured-kv--compact' : ''}`}>
        {data.entries.map((entry) => (
          <div className="structured-kv__item" key={entry.key}>
            <dt>{entry.key}</dt>
            <dd title={entry.value}>{entry.value}</dd>
          </div>
        ))}
      </dl>
    );
  }

  const hasMoreRows = data.rows.length > defaultRowLimit;
  const hasTruncatedTotal = truncated || data.totalRows > data.rows.length;

  return (
    <div className={`structured-table-block ${compact ? 'structured-table-block--compact' : ''}`}>
      <div className="structured-table-wrap">
        <table className="structured-table">
          <thead>
            <tr>
              {data.columns.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.length ? (
              visibleRows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.values.map((cell, colIndex) => (
                    <td
                      key={colIndex}
                      className={row.numericFlags[colIndex] ? 'is-numeric' : undefined}
                      title={cell}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={data.columns.length} className="structured-table__empty">
                  暂无数据行
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {hasMoreRows || hasTruncatedTotal ? (
        <div className="structured-table__footer">
          <span className="structured-table__note">
            {hasTruncatedTotal
              ? `共 ${data.totalRows} 条，当前预览 ${data.rows.length} 条`
              : `共 ${data.rows.length} 条`}
          </span>
          {hasMoreRows ? (
            <button
              type="button"
              className="structured-table__more"
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? '收起' : `展开全部 ${data.rows.length} 条`}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
