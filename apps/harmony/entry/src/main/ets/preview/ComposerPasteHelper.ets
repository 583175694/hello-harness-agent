/** 与 Web 端 `AGENT_UI_BEHAVIOR.longPasteThresholdCodePoints` 对齐。 */
export const LONG_PASTE_THRESHOLD_CODE_POINTS: number = 4000;

export function countCodePoints(text: string): number {
  return Array.from(text).length;
}

export function exceedsLongPasteThreshold(text: string): boolean {
  return countCodePoints(text) > LONG_PASTE_THRESHOLD_CODE_POINTS;
}

export function nextPastedTextFileName(existingNames: string[]): string {
  const used = new Set<string>(existingNames);
  if (!used.has('pasted-text.txt')) {
    return 'pasted-text.txt';
  }
  let index = 2;
  while (true) {
    const candidate = `pasted-text-${index}.txt`;
    if (!used.has(candidate)) {
      return candidate;
    }
    index += 1;
  }
}
