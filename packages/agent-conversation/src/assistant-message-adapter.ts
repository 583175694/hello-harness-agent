import { parseAnswerSlots } from './answer-slots.js';
import type {
  AssistantArtifactBlock,
  AssistantContentBlock,
  AssistantTextBlock,
  AssistantToolActivityBlock,
  AssistantReasoningBlock,
} from '@harness/agent-protocol';

export type AssistantProcessItem =
  { kind: 'text'; block: AssistantTextBlock } | { kind: 'tool'; block: AssistantToolActivityBlock } | { kind: 'reasoning'; block: AssistantReasoningBlock };

export type AssistantMessagePresentation = {
  process: AssistantProcessItem[];
  pendingText: string;
  finalText: string;
  artifacts: AssistantArtifactBlock[];
};

// Tool rounds belong to the process timeline. The trailing text-only round is the final answer.
export function presentAssistantBlocks(
  blocks: AssistantContentBlock[],
): AssistantMessagePresentation {
  const visible = blocks;
  const artifacts = visible.filter(
    (block): block is AssistantArtifactBlock => block.type === 'artifact',
  );
  const timeline = visible.filter((block): block is AssistantTextBlock | AssistantToolActivityBlock | AssistantReasoningBlock => block.type === 'text' || block.type === 'tool_activity' || block.type === 'reasoning');
  const toolRounds = new Set(
    timeline.flatMap((block) =>
      block.type === 'tool_activity' && block.roundSequence !== undefined
        ? [block.roundSequence]
        : [],
    ),
  );
  const lastToolIndex = timeline.findLastIndex((block) => block.type === 'tool_activity');
  const process: AssistantProcessItem[] = [];
  const pending: string[] = [];
  const final: string[] = [];

  timeline.forEach((block, index) => {
    if (block.type === 'tool_activity') {
      process.push({ kind: 'tool', block });
      return;
    }
    if (block.type === 'reasoning') { process.push({ kind: 'reasoning', block }); return; }
    if (block.phase === 'pending') {
      pending.push(block.content);
      return;
    }
    if (block.phase === 'process') {
      process.push({ kind: 'text', block });
      return;
    }
    if (block.phase === 'final') {
      final.push(block.content);
      return;
    }
    const belongsToToolRound =
      block.roundSequence !== undefined && toolRounds.has(block.roundSequence);
    const legacyProcessText = block.roundSequence === undefined && index <= lastToolIndex;
    if (belongsToToolRound || legacyProcessText) process.push({ kind: 'text', block });
    else final.push(block.content);
  });

  if (timeline.some((b) => b.type === 'tool_activity' && (Boolean(b.widgets?.length) || Boolean(b.market)))) {
    for (const entry of process) {
      if (entry.kind === 'tool' || !entry.block.content.includes('[[')) continue;
      const clean = parseAnswerSlots(entry.block.content, [], 'process');
      entry.block = {
        ...entry.block,
        content: clean.map((p) => (p.kind === 'text' ? p.content : '')).join(''),
      };
    }
  }
  return { process, pendingText: pending.join(''), finalText: final.join(''), artifacts };
}
