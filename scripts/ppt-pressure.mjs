// Synthetic slides for testing fidelity independent of model output.
const cases = [
  [
    '中英混排与负号',
    '<h2>ARR −12.5%　/　毛利率 +3.2 个百分点</h2><p>Q3 FY2026 · Asia Pacific　1,280.50 万元</p>',
  ],
  [
    '长段落与自动换行',
    '<p style="width:540px">新增收入来自不同客户群体。为了比较续约与新增项目，本季度将两类收入拆分列示，并单独核对交付工时与上一季度的变化。</p>',
  ],
  [
    '原生表格与精度',
    '<table><tr><th>区域</th><th>本季收入</th><th>环比</th></tr><tr><td>华南</td><td>1,050.00</td><td>−15.2%</td></tr><tr><td>华东</td><td>350.00</td><td>+20.1%</td></tr></table>',
  ],
  [
    '图形与细线',
    '<svg width="620" height="180" viewBox="0 0 620 180"><path d="M0 160H620" stroke="#344E78"/><path d="M0 135L130 89L300 110L490 42L620 20" stroke="#2857B5" fill="none" stroke-width="6"/></svg>',
  ],
  [
    '边框与两端对齐',
    '<div style="display:flex;justify-content:space-between;background:#EAF0FF;border-left:6px solid #214BC2;padding:28px"><div>渠道回款</div><div>Q3　1,260 万元</div></div>',
  ],
  [
    '字号混排与手动断行',
    '<p><b style="font-size:54px">83.3%</b> 的增量来自企业客户<br>统计周期为第三季度</p>',
  ],
];
const pages = [18, 21, 24, 27, 30].flatMap((size) =>
  cases.map(
    ([title, body]) =>
      `<section class="slide" style="font-size:${size}px"><h1>${title} · ${size}px</h1>${body}</section>`,
  ),
);
console.log(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}body{font-family:"Noto Sans CJK SC","Noto Sans SC","Microsoft YaHei",sans-serif}
.slide{width:1280px;height:720px;overflow:hidden;position:relative;padding:80px;color:#102344;background:white;line-height:1.5}
h1{font-size:40px;margin-bottom:84px}h2{font-size:38px}table{width:100%;border-collapse:collapse}
td,th{padding:15px;text-align:right;border-bottom:1px solid #627392}th{background:#EAF0FF}
</style><body>${pages.join('\n')}</body></html>`);
