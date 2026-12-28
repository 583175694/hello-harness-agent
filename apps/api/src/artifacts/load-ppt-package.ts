/**
 * `@harness/ai-ppt` is ESM while the API compiles to CommonJS. A static import
 * would be rewritten to require() and fail at boot, so resolve it at call time.
 * `new Function` keeps TypeScript from down-levelling this genuinely dynamic import.
 */
export function loadPptPackage(): Promise<typeof import('@harness/ai-ppt')> {
  const dynamicImport = new Function('specifier', 'return import(specifier)') as (
    specifier: string,
  ) => Promise<typeof import('@harness/ai-ppt')>;
  return dynamicImport('@harness/ai-ppt');
}
