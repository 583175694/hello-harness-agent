import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  ApiProblem,
  fetchMyUsage,
  type TokenUsageSource,
  type UserUsageSummary,
} from '../../../api/client';

type UsageRange = 'today' | '7d' | '30d';

const RANGE_OPTIONS: ReadonlyArray<{ id: UsageRange; label: string }> = [
  { id: 'today', label: '今日' },
  { id: '7d', label: '近 7 天' },
  { id: '30d', label: '近 30 天' },
];

const SOURCE_LABELS: Record<TokenUsageSource, string> = {
  chat: '对话',
  compaction: '上下文压缩',
  session_title: '会话命名',
  memory_embedding: '记忆向量化',
};

function formatCompactTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toLocaleString('zh-CN');
}

function formatExactTokens(value: number): string {
  return `${value.toLocaleString('zh-CN')} tokens`;
}

function resolveRangeWindow(range: UsageRange): { from: string; to: string } {
  const now = new Date();
  let fromDate: Date;
  if (range === 'today') {
    fromDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  } else if (range === '7d') {
    fromDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  } else {
    fromDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  }
  return {
    from: fromDate.toISOString(),
    to: now.toISOString(),
  };
}

type UsageSettingsSectionProps = {
  authUser: { id: string } | null | undefined;
};

export function UsageSettingsSection({ authUser }: UsageSettingsSectionProps) {
  const [range, setRange] = useState<UsageRange>('7d');
  const [summary, setSummary] = useState<UserUsageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const rangeLabel = useMemo(
    () => RANGE_OPTIONS.find((item) => item.id === range)?.label ?? '近 7 天',
    [range],
  );

  const triggerRefresh = useCallback(() => {
    setRefreshTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!authUser) {
      setSummary(null);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const window = resolveRangeWindow(range);
    fetchMyUsage(window, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setSummary(data);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof ApiProblem ? err.problem.detail : '加载用量统计失败。');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [authUser, range, refreshTick]);

  if (!authUser) {
    return <p className="settings-dialog__page-intro">请先登录后查看用量统计。</p>;
  }

  const totals = summary?.totals;
  const cacheHitRate =
    totals && totals.promptTokens > 0
      ? `${((totals.cachedTokens / totals.promptTokens) * 100).toFixed(1)}%`
      : '—';
  const dailyReversed = summary ? [...summary.daily].reverse() : [];

  return (
    <div className="settings-usage">
      <div className="settings-usage__toolbar">
        <h2 className="settings-dialog__page-heading">我的用量</h2>
        <div className="settings-usage__controls">
          <div className="settings-usage__range-group" role="group" aria-label="统计时间范围">
            {RANGE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`settings-usage__range-btn${range === option.id ? ' is-active' : ''}`}
                aria-pressed={range === option.id}
                onClick={() => setRange(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="settings-dialog__icon-btn"
            aria-label="刷新用量"
            disabled={loading}
            onClick={triggerRefresh}
          >
            <RefreshCw size={15} className={loading ? 'settings-usage__spin' : undefined} />
          </button>
        </div>
      </div>

      {error ? <div className="settings-dialog__error-banner">{error}</div> : null}

      {loading && !summary ? (
        <div className="settings-dialog__empty-card">正在加载用量统计…</div>
      ) : null}

      {totals ? (
        <div className="settings-usage__cards">
          <div className="settings-usage__card">
            <div className="settings-usage__card-label">总消耗</div>
            <div
              className="settings-usage__card-value"
              title={formatExactTokens(totals.totalTokens)}
            >
              {formatCompactTokens(totals.totalTokens)}
            </div>
            <div className="settings-usage__card-sub">
              输入 {formatCompactTokens(totals.promptTokens)} · 输出{' '}
              {formatCompactTokens(totals.completionTokens)}
            </div>
          </div>

          <div className="settings-usage__card">
            <div className="settings-usage__card-label">缓存命中</div>
            <div
              className="settings-usage__card-value"
              title={formatExactTokens(totals.cachedTokens)}
            >
              {formatCompactTokens(totals.cachedTokens)}
            </div>
            <div className="settings-usage__card-sub">命中率 {cacheHitRate}</div>
          </div>

          <div className="settings-usage__card">
            <div className="settings-usage__card-label">调用次数</div>
            <div className="settings-usage__card-value">
              {totals.recordCount.toLocaleString('zh-CN')}
            </div>
            <div className="settings-usage__card-sub">{rangeLabel}</div>
          </div>
        </div>
      ) : null}

      {!loading && summary && summary.totals.recordCount === 0 ? (
        <div className="settings-dialog__empty-card">当前时间范围内暂无 Token 消耗记录</div>
      ) : null}

      {summary && summary.totals.recordCount > 0 ? (
        <>
          <section className="settings-usage__block">
            <h3 className="settings-usage__block-title">按模型分布</h3>
            <ul className="settings-usage__list">
              {summary.byModel.map((item) => {
                const sharePct =
                  summary.totals.totalTokens > 0
                    ? Math.round((item.totalTokens / summary.totals.totalTokens) * 100)
                    : 0;
                return (
                  <li key={`${item.provider}:${item.model}`} className="settings-usage__row">
                    <div className="settings-usage__row-main">
                      <div className="settings-usage__row-top">
                        <code className="settings-usage__model-name">{item.model}</code>
                        <span
                          className="settings-usage__row-tokens"
                          title={formatExactTokens(item.totalTokens)}
                        >
                          {formatCompactTokens(item.totalTokens)} tokens
                        </span>
                      </div>
                      <div className="settings-usage__bar-track" aria-hidden="true">
                        <div
                          className="settings-usage__bar-fill"
                          style={{ width: `${Math.max(sharePct, 2)}%` }}
                        />
                      </div>
                      <div className="settings-usage__row-meta">
                        <span>{item.recordCount.toLocaleString('zh-CN')} 次调用</span>
                        <span>占比 {sharePct}%</span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="settings-usage__block">
            <h3 className="settings-usage__block-title">按功能来源</h3>
            <ul className="settings-usage__list">
              {summary.bySource.map((item) => (
                <li key={item.source} className="settings-usage__row settings-usage__row--compact">
                  <span className="settings-usage__source-name">
                    {SOURCE_LABELS[item.source] ?? item.source}
                  </span>
                  <span className="settings-usage__row-meta-inline">
                    <span>{item.recordCount.toLocaleString('zh-CN')} 次</span>
                    <strong title={formatExactTokens(item.totalTokens)}>
                      {formatCompactTokens(item.totalTokens)}
                    </strong>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="settings-usage__block">
            <h3 className="settings-usage__block-title">每日明细</h3>
            <ul className="settings-usage__list">
              {dailyReversed.map((day) => (
                <li key={day.date} className="settings-usage__row settings-usage__row--compact">
                  <span className="settings-usage__date">{day.date}</span>
                  <span className="settings-usage__row-meta-inline">
                    <span>
                      输入 {formatCompactTokens(day.promptTokens)} / 输出{' '}
                      {formatCompactTokens(day.completionTokens)}
                    </span>
                    <strong title={formatExactTokens(day.totalTokens)}>
                      {formatCompactTokens(day.totalTokens)}
                    </strong>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </div>
  );
}
