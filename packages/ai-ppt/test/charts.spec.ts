import { describe, expect, it } from 'vitest';
import {
  FONT_FAMILY,
  PPT_ICON_NAMES,
  lintPresentationHtml,
  materializePptComponents,
  renderSvgChart,
  renderSvgDiagram,
  renderSvgIcon,
  type PptChartSpec,
} from '../src/index.js';

const BASE_WRAP = (body: string, styleId = 'quarterly-review') => `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8" /><style>
.slide { width: 1280px; height: 720px; overflow: hidden; position: relative; font-family: ${FONT_FAMILY}; }
</style></head>
<body data-ppt-style="${styleId}"><section class="slide">${body}</section></body>
</html>`;

describe('SVG charts, diagrams, icons, and materializer', () => {
  const chartSpecs: PptChartSpec[] = [
    {
      type: 'bar',
      title: '季度收入',
      unit: '亿',
      labels: ['Q1', 'Q2', 'Q3', 'Q4'],
      series: [{ name: '收入', values: [12, 16, 21, 28] }],
    },
    {
      type: 'horizontal-bar',
      title: '区域排名',
      unit: '万',
      labels: ['华东', '华南', '华北'],
      series: [{ name: '订单', values: [420, 310, 260] }],
    },
    {
      type: 'stacked-bar',
      title: '收入结构',
      labels: ['2024', '2025', '2026'],
      series: [
        { name: '订阅', values: [40, 58, 82] },
        { name: '服务', values: [20, 24, 28] },
      ],
    },
    {
      type: 'line',
      title: '留存趋势',
      unit: '%',
      labels: ['M1', 'M3', 'M6', 'M12'],
      series: [{ name: '留存', values: [92, 86, 81, 78] }],
    },
    {
      type: 'donut',
      title: '客户分布',
      centerLabel: '1,240',
      labels: ['大型企业', '成长型', 'SMB'],
      series: [{ name: '客户数', values: [520, 480, 240] }],
    },
    {
      type: 'waterfall',
      title: '利润桥图',
      unit: 'M',
      labels: ['期初', '新签', '增购', '流失', '期末'],
      series: [{ name: 'ARR', values: [100, 45, 22, -12, 155] }],
    },
    {
      type: 'gantt',
      title: '项目排期',
      labels: ['W1', 'W2', 'W3', 'W4'],
      series: [{ name: '周期', values: [0, 4] }],
      tasks: [
        { label: '需求对齐', start: 0, end: 1.5 },
        { label: '核心研发', start: 1, end: 3 },
        { label: '上线验收', start: 3.5, end: 4, milestone: true },
      ],
    },
    {
      type: 'funnel',
      title: '转化漏斗',
      labels: ['访问', '注册', '试用', '付费'],
      series: [{ name: '用户', values: [10000, 3200, 1100, 420] }],
    },
    {
      type: 'radar',
      title: '能力评估',
      labels: ['性能', '安全', '易用', '成本', '生态'],
      series: [
        { name: '我方', values: [90, 88, 92, 85, 80] },
        { name: '竞品', values: [78, 80, 74, 70, 75] },
      ],
    },
  ];

  it('renders all 9 chart types across report and research themes without forbidden SVG/CSS', () => {
    for (const styleId of ['quarterly-review', 'field-study']) {
      for (const spec of chartSpecs) {
        const svg = renderSvgChart(spec, styleId);
        expect(svg).toContain('<svg');
        expect(svg).not.toContain('<filter');
        expect(svg).not.toContain('clip-path');
        expect(svg).not.toContain('radialGradient');

        const lint = lintPresentationHtml(BASE_WRAP(svg, styleId));
        expect(lint.passed, `${styleId} ${spec.type}: ${lint.issues.join('; ')}`).toBe(true);
      }
    }
  });

  it('renders both architecture and flywheel diagrams cleanly', () => {
    const arch = renderSvgDiagram(
      {
        type: 'architecture',
        title: '平台分层架构',
        layers: [
          { label: '应用层', items: ['问答助手', 'PPT 引擎', '数据看板'], accent: true },
          { label: '底座层', items: ['模型路由', '沙箱执行', '存储服务'] },
        ],
      },
      'object-launch',
    );
    expect(arch).toContain('平台分层架构');
    expect(arch).toContain('PPT 引擎');

    const flywheel = renderSvgDiagram(
      {
        type: 'flywheel',
        title: '增长飞轮',
        centerTitle: '商业闭环',
        nodes: [
          { title: '产品体验', subtitle: '留存提升' },
          { title: '口碑传播', subtitle: '获客降低' },
          { title: '数据沉淀', subtitle: '智能进化' },
        ],
      },
      'field-study',
    );
    expect(flywheel).toContain('商业闭环');
    expect(flywheel).toContain('产品体验');
  });

  it('renders all 24 business icons', () => {
    expect(PPT_ICON_NAMES).toHaveLength(24);
    for (const name of PPT_ICON_NAMES) {
      const svg = renderSvgIcon(name, { size: 18, color: '#C85A17' });
      expect(svg).toBeDefined();
      expect(svg).toContain('<svg');
      expect(svg).toContain('stroke="#C85A17"');
    }
    expect(renderSvgIcon('non-existent-icon')).toBeUndefined();
  });

  it('materializes data-chart, data-diagram, data-icon, and table micro-visualizations', () => {
    const rawHtml = BASE_WRAP(
      `
      <div class="ppt-chart" data-chart='{"type":"bar","labels":["A","B"],"series":[{"name":"S","values":[10,20]}]}'></div>
      <div class="ppt-diagram" data-diagram='{"type":"flywheel","nodes":[{"title":"A"},{"title":"B"},{"title":"C"}]}'></div>
      <span class="ppt-icon" data-icon="rocket" data-size="24"></span>
      <span data-delta="+18.4%"></span>
      <span data-delta="-3.2%"></span>
      <span data-status="full"></span>
      <span data-status="partial"></span>
      <span data-status="none"></span>
      <div data-bar="76" data-bar-label="76%"></div>
      <div class="ppt-chart" data-chart='{invalid json}'></div>
      `,
      'field-study',
    );

    const res = materializePptComponents(rawHtml);
    expect(res.chartCount).toBe(1);
    expect(res.html).toContain('data-ppt-series="');
    expect(res.html).toContain('&quot;values&quot;:[10,20]');
    expect(materializePptComponents(res.html).chartCount).toBe(0);
    expect(res.diagramCount).toBe(1);
    expect(res.iconCount).toBe(1);
    expect(res.microCount).toBe(6);
    expect(res.errors).toHaveLength(1);
    expect(res.html).toContain('+18.4%\u00A0▲');
    expect(res.html).toContain('-3.2%\u00A0▼');
    expect(res.html).toContain('#123E37');
    expect(res.html).toContain('viewBox="0 0 20 20"');
    expect(res.html).toContain('viewBox="0 0 136 18"');
    expect(lintPresentationHtml(res.html).passed).toBe(true);
  });

  it('supports gantt without series, auto-normalizes 1-based months and 0..180 days, and preserves 2 decimals', () => {
    const ganttMonths = renderSvgChart({
      type: 'gantt',
      title: '2027 H1 排期',
      labels: ['1月', '2月', '3月', '4月', '5月', '6月'],
      tasks: [
        { label: '架构定稿 / ADR 评审', start: 1, end: 1.6 },
        { label: '全量切换 / 1.0 下线', start: 5.8, end: 6, milestone: true },
      ],
    });
    expect(ganttMonths).toContain('架构定稿 / ADR 评审');
    expect(ganttMonths).toContain('max-height:100%');

    const ganttDays = renderSvgChart({
      type: 'gantt',
      labels: ['D0', 'D30', 'D60', 'D90', 'D120', 'D150', 'D180'],
      tasks: [
        { label: '产品打通 ｜ 数据迁移与双栈并行', start: 70, end: 140 },
        { label: '商用验收 ｜ 180 天复盘', start: 170, end: 180 },
      ],
    });
    expect(ganttDays).toContain('<rect');
    expect(ganttDays).toContain('max-height:100%');

    const decimalBar = renderSvgChart({
      type: 'bar',
      unit: '亿',
      labels: ['2024', '2025'],
      series: [{ name: '营收', values: [0.65, 1.97] }],
    });
    expect(decimalBar).toContain('0.65亿');
    expect(decimalBar).toContain('1.97亿');
  });

  it('wraps long architecture layer labels into two lines and constrains SVG height', () => {
    const arch = renderSvgDiagram({
      type: 'architecture',
      layers: [
        { label: '④ 多模型网关与可观测底座', items: ['路由', '缓存', '追踪'] },
        { label: '应用层', items: ['助手', '工作流'] },
      ],
    });
    expect(arch).toContain('<tspan');
    expect(arch).toContain('max-height:100%');
  });
});
