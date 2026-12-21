export type Row = Record<string, unknown>;

function record(value: unknown): value is Row {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Keep native fields/items column indices. Never expand an entire table into objects.
export interface Dataset {
  fields: string[];
  hasMore?: boolean;
  length: number;
  get(index: number, field: string): unknown;
  values(index: number): unknown[];
}

export function normalize(raw: unknown): Dataset | undefined {
  if (Array.isArray(raw)) {
    if (!raw.length || raw.length > 20000 || !raw.every(record)) return;
    const keys = new Set<string>();
    for (const row of raw) {
      for (const key of Object.keys(row)) keys.add(key);
      if (keys.size > 256) return;
    }
    const fields = [...keys];
    if (!fields.length || !fields.every(validField)) return;
    const get = (i: number, k: string) => (Object.hasOwn(raw[i]!, k) ? raw[i]![k] : undefined);
    return { fields, length: raw.length, get, values: (i) => fields.map((k) => get(i, k)) };
  }
  if (!record(raw) || (raw.code !== undefined && raw.code !== 0) || !record(raw.data)) return;
  const { fields, items } = raw.data;
  const hasMore = raw.data.has_more ?? raw.has_more;
  if (
    !Array.isArray(fields) ||
    !fields.length ||
    fields.length > 256 ||
    !fields.every(validField) ||
    new Set(fields).size !== fields.length ||
    !Array.isArray(items) ||
    !items.length ||
    items.length > 20000 ||
    !items.every((r) => Array.isArray(r) && r.length === fields.length)
  )
    return;
  const columns = new Map(fields.map((k, i) => [k, i]));
  return {
    fields,
    length: items.length,
    hasMore: typeof hasMore === 'boolean' ? hasMore : undefined,
    get: (i, k) => items[i][columns.get(k) ?? -1],
    values: (i) => items[i],
  };
}

function validField(k: unknown): k is string {
  return typeof k === 'string' && /^[a-zA-Z_][a-zA-Z0-9_]{0,79}$/.test(k);
}

export function* select(data: Dataset, keys: string[]): Generator<Row> {
  for (let i = 0; i < data.length; i++) {
    const row: Row = {};
    for (const key of keys) {
      const v = data.get(i, key);
      if (v !== undefined) row[key] = v;
    }
    yield row;
  }
}

export function dataWarnings(tool: string, data: Dataset) {
  const warnings: string[] = [];
  if (data.hasMore)
    warnings.push(
      '上游 has_more=true，当前仅为部分记录，请按接口支持的条件拆分查询，禁止当作全量。',
    );
  if (
    ['daily', 'index_member_all'].includes(tool) &&
    data.fields.some((f) => f === 'ts_code' || f === 'symbol')
  ) {
    let missing = 0;
    for (let i = 0; i < data.length; i++) {
      if (!data.get(i, 'ts_code') && !data.get(i, 'symbol')) missing++;
    }
    if (missing) warnings.push(missing + ' 行缺少股票代码，请指定 fields 中的 ts_code 重新查询。');
  }
  return warnings;
}

// A single explicit date range may be narrower than the tool's MA warm-up interval.
export function requestedRange(query: string) {
  const matches = [
    ...query.matchAll(
      /(?<!\d)(\d{4})[年./-]?(\d{1,2})[月./-]?(\d{1,2})日?\s*(?:至|到|~|～|—|-)\s*(?:(\d{4})[年./-]?)?(\d{1,2})[月./-]?(\d{1,2})日?(?!\d)/g,
    ),
  ];
  if (matches.length !== 1) return;
  const [, year, m, d, endYear, m2, d2] = matches[0]!;
  const start = year! + m!.padStart(2, '0') + d!.padStart(2, '0');
  const end = (endYear ?? year!) + m2!.padStart(2, '0') + d2!.padStart(2, '0');
  if (start <= end) return { start, end };
}

export function dateView(data: Dataset, range: { start: string; end: string }): Dataset {
  const indices: number[] = [];
  for (let i = 0; i < data.length; i++) {
    const day = data.get(i, 'trade_date');
    if (typeof day !== 'string') return data;
    if (day >= range.start && day <= range.end) indices.push(i);
  }
  if (indices.length === data.length) return data;
  return {
    ...data,
    length: indices.length,
    get: (i, k) => data.get(indices[i]!, k),
    values: (i) => data.values(indices[i]!),
  };
}
