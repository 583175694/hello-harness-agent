export { reviewPremiumPlan } from './preflight/premium-review.js';
export * from './types.js';
export { renderDeckToHtml, countTablesInPlan, defaultStyleSpec, layoutCatalog } from './render/render-deck.js';
export {
  PPT_THEMES,
  PPT_THEME_LIST,
  getPptTheme,
  resolveStyleSpec,
  formatThemePromptGuidance,
} from './data/themes.js';
export { PPT_ICON_NAMES, renderSvgIcon, type PptIconName } from './charts/icons.js';
export {
  pptChartSpecSchema,
  renderSvgChart,
  type PptChartSpec,
} from './charts/render-svg-chart.js';
export {
  pptDiagramSpecSchema,
  renderSvgDiagram,
  type PptDiagramSpec,
} from './charts/render-svg-diagram.js';
export { materializePptComponents, type MaterializeResult } from './charts/materialize.js';
export { buildDeck } from './pipeline/build-deck.js';
export { exportHtmlFileToPptx } from './pipeline/export-html-file.js';
export { exportDeckToPptxBuffer } from './export/export-pptx.js';
export {
  inlineLocalMediaImages,
  type InlineLocalMediaOptions,
  type InlineLocalMediaResult,
} from './export/inline-media-images.js';
export {
  prepareImagesForPptx,
  type PrepareImagesOptions,
  type PrepareImagesResult,
} from './export/prepare-images.js';
export { runF0EnvProbe } from './preflight/f0-env.js';
export { lintPresentationHtml, countRootSlides } from './preflight/lint-html.js';
export {
  runVisualLayoutAudit,
  type VisualAuditIssue,
  type VisualLayoutAuditOptions,
  type VisualLayoutAuditResult,
} from './preflight/visual-audit.js';
