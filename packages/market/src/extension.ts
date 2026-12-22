import type { AgentExtension, ExtensionRun } from '@harness/agent-extension';
import type { MessageWidget } from '@harness/agent-protocol';
import { supportsTushare } from './adapters/tushare/endpoints.js';
import { createTushareMcpMiddleware } from './adapters/tushare/middleware.js';
import { isMarketWidgetType, MARKET_WIDGET_TYPES, type MarketSlice } from './contracts/index.js';
import { TushareResultProcessor } from './projections/tushare-result-processor.js';
import { MarketRecap } from './prompts/market-recap.js';

function extractQueryDates(query: string): Set<string> {
  const dates = new Set<string>();
  for (const m of query.matchAll(/(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/g)) {
    dates.add(`${m[1]}${m[2]}${m[3]}`);
  }
  for (const m of query.matchAll(/(20\d{2})\s*[年\-/.]\s*(\d{1,2})\s*[月\-/.]\s*(\d{1,2})/g)) {
    dates.add(`${m[1]}${m[2]!.padStart(2, '0')}${m[3]!.padStart(2, '0')}`);
  }
  return dates;
}

function extractQueryMonths(query: string): Set<string> {
  const months = new Set<string>();
  for (const m of query.matchAll(/(?:20\d{2}\s*年\s*)?(\d{1,2})\s*月/g)) {
    months.add(m[1]!.padStart(2, '0'));
  }
  return months;
}

function extractQueryCodes(query: string): Set<string> {
  const codes = new Set<string>();
  for (const m of query.matchAll(/(?<!\d)(\d{6}\.(?:SH|SZ|BJ))/gi)) {
    codes.add(m[1]!.toUpperCase());
  }
  return codes;
}

function widgetDate(slice: MarketSlice): string | undefined {
  return (
    slice.rankings?.date ??
    slice.breadth?.date ??
    slice.boards?.date ??
    slice.industries?.date ??
    slice.series?.[0]?.points.at(-1)?.trade_date ??
    slice.turnover?.at(-1)?.date
  );
}

function widgetSecurityCode(slice: MarketSlice): string | undefined {
  return slice.stock?.code ?? slice.flow?.code ?? slice.financials?.[0]?.code;
}

function widgetMonths(slice: MarketSlice): Set<string> {
  const months = new Set<string>();
  for (const p of slice.stock?.points ?? []) months.add(p.date.slice(4, 6));
  for (const p of slice.flow?.points ?? []) months.add(p.date.slice(4, 6));
  return months;
}

function asNonAppendingReusable(widget: MessageWidget): MessageWidget {
  return {
    ...widget,
    fallback: {
      ...(widget.fallback ?? {}),
      placement: 'none',
    },
  };
}

function matchesSecurityIntent(widgetType: string, query: string): boolean {
  const wantsFlowOnly = /(?:只要|只需|仅(?:要|展示|附|看)?)\s*资金流/.test(query);
  const wantsStockOnly = /(?:只要|只需|仅(?:要|展示|附|看)?)\s*(?:日线|股价|K线)/.test(query);
  const wantsFinancialsOnly = /(?:只要|只需|仅(?:要|展示|附|看)?)\s*(?:财报|财务)/.test(query);

  if (widgetType === MARKET_WIDGET_TYPES.stock) {
    if (wantsFlowOnly || wantsFinancialsOnly) return false;
    return /日线|股价|K线|走势|行情/.test(query);
  }
  if (widgetType === MARKET_WIDGET_TYPES.flow) {
    if (wantsStockOnly || wantsFinancialsOnly) return false;
    return /资金流|净流/.test(query);
  }
  if (widgetType === MARKET_WIDGET_TYPES.financials) {
    if (wantsFlowOnly || wantsStockOnly) return false;
    return /财报|营收|利润|负债|现金流/.test(query);
  }
  return true;
}

function selectReusableWidgets(
  historicalWidgets: ReadonlyArray<MessageWidget> | undefined,
  query: string,
): Map<string, MessageWidget> {
  const reusable = new Map<string, MessageWidget>();
  if (!historicalWidgets?.length || !query) return reusable;
  const queryDates = extractQueryDates(query);
  const queryMonths = extractQueryMonths(query);
  const queryCodes = extractQueryCodes(query);
  const isFollowUp = /同日|同一天|刚才|上面|继续|结合|再查|补充|复用/.test(query);

  for (const widget of historicalWidgets) {
    if (!isMarketWidgetType(widget.type)) continue;
    if (
      widget.type === MARKET_WIDGET_TYPES.names ||
      widget.type === MARKET_WIDGET_TYPES.turnover ||
      widget.type === MARKET_WIDGET_TYPES.calendar
    ) {
      continue;
    }
    const slice = widget.data as MarketSlice | undefined;
    if (!slice || typeof slice !== 'object') continue;
    const secCode = widgetSecurityCode(slice);
    if (secCode) {
      // Security widgets require matching code, matching chart-type intent, and compatible months.
      if (!queryCodes.has(secCode.toUpperCase())) continue;
      if (!matchesSecurityIntent(widget.type, query)) continue;
      if (queryMonths.size > 0) {
        const wMonths = widgetMonths(slice);
        if (wMonths.size > 0 && ![...queryMonths].some((m) => wMonths.has(m))) continue;
      }
      reusable.set(widget.id, asNonAppendingReusable(widget));
      continue;
    }
    const wDate = widgetDate(slice);
    if (wDate) {
      if (queryDates.has(wDate) || (queryDates.size === 0 && isFollowUp)) {
        reusable.set(widget.id, asNonAppendingReusable(widget));
      }
    } else if (queryDates.size === 0 && isFollowUp) {
      reusable.set(widget.id, asNonAppendingReusable(widget));
    }
  }
  return reusable;
}

export function createMarketExtension(): AgentExtension {
  return {
    id: 'market',
    middlewares: [createTushareMcpMiddleware()],
    createRun(ctx): ExtensionRun | null {
      const hasTushareTools = ctx.tools.some((tool) => supportsTushare(tool));
      const recap = MarketRecap.create(ctx.tools, ctx.initialUserMessage);
      const reusableById = selectReusableWidgets(ctx.historicalWidgets, ctx.initialUserMessage);

      // Activate projection/policy whenever Tushare tools exist in the run,
      // even if the initial prompt didn't trigger market recap hints.
      if (!hasTushareTools && !recap && !reusableById.size) return null;

      const processor = new TushareResultProcessor(ctx.tools);
      const emittedIds = new Set<string>();
      let attachedReusableInBatch = false;

      return {
        deferUnphasedTextDuringToolRounds: Boolean(recap),

        getInitialHints() {
          return recap ? [recap.hint] : [];
        },

        getToolPolicy(tool) {
          if (!supportsTushare(tool)) return undefined;
          return {
            parallelSafe: true,
            cache: 'inflight-only',
            traceContent: false,
          };
        },

        projectResults(batch, { latestUserMessage }) {
          const projections = processor.project(batch, latestUserMessage, recap);
          for (const proj of projections) {
            for (const w of proj.widgets ?? []) {
              emittedIds.add(w.id);
            }
          }
          // When a follow-up turn reuses market data (e.g. only calls stock_basic to enrich names),
          // attach eligible historical market widgets with placement='none' so explicit slots render.
          if (recap && !attachedReusableInBatch && projections.length > 0 && reusableById.size > 0) {
            const extraWidgets: MessageWidget[] = [];
            for (const [id, widget] of reusableById) {
              if (emittedIds.has(id)) continue;
              extraWidgets.push(widget);
              emittedIds.add(id);
              recap.record(widget.data as MarketSlice, [widget]);
            }
            if (extraWidgets.length > 0) {
              attachedReusableInBatch = true;
              const last = projections[projections.length - 1]!;
              projections[projections.length - 1] = {
                ...last,
                widgets: [...(last.widgets ?? []), ...extraWidgets],
              };
            }
          }
          return projections;
        },

        getPostBatchHints() {
          const instruction = recap?.chartInstruction();
          return instruction ? [instruction] : [];
        },

        getCompletionAdvice({ latestUserMessage, hasActivePlan, hasExplicitSkills }) {
          if (
            recap &&
            latestUserMessage === ctx.initialUserMessage &&
            !hasActivePlan &&
            !hasExplicitSkills &&
            recap.canFinish(latestUserMessage)
          ) {
            return { shouldEnterFinalAnswer: true };
          }
          return undefined;
        },

        getFinalAnswerInstruction() {
          return recap?.hasChartCatalog
            ? '工具阶段结束。仅用已有材料回答，按最新图表目录在各分析段落下插入相关图表标记，不要调用工具。'
            : undefined;
        },

        resolveReusableWidgets(finalText, alreadyEmitted) {
          if (!reusableById.size || !finalText.includes('[[')) return [];
          const matched: MessageWidget[] = [];
          for (const match of finalText.matchAll(/^\s*\[\[(?:slot|chart):([\w.-]+)\]\]\s*$/gm)) {
            const id = match[1];
            if (!id || alreadyEmitted.has(id)) continue;
            const widget = reusableById.get(id);
            if (widget) matched.push(widget);
          }
          return matched;
        },
      };
    },
  };
}
