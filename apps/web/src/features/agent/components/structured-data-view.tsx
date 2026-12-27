import type { StructuredDataResult } from './structured-data';
import { useMemo, useState } from 'react';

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
