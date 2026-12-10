import { readFile } from 'node:fs/promises';
import { getConfiguredModel } from '../model/model-catalog';

export type PptVisualCriticResult = {
  skipped: boolean;
  verdict?: 'pass' | 'revise';
  issues?: string[];
  reason?: string;
};

export type PptVisualCriticInput = {
  contactSheetPath: string;
  slideCount: number;
  fetchImpl?: typeof fetch;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
};

const CRITIC_PROMPT =
  'You are a strict presentation visual reviewer. Inspect this 2-column contact sheet of 16:9 slides. ' +
  'Check for overlapping text/elements, clipped text, severe contrast failures, or broken charts. ' +
  'Respond ONLY with compact JSON: {"verdict":"pass"|"revise","issues":["Slide N: short issue"]}. ' +
  'Use "revise" only for clear visual defects.';

export async function runPptVisualCritic(
  input: PptVisualCriticInput,
): Promise<PptVisualCriticResult> {
  if (process.env.PPT_VISUAL_CRITIC_ENABLED === '0') {
    return { skipped: true, reason: 'disabled' };
  }
  const apiKey = (input.apiKey ?? process.env.OPENAI_API_KEY)?.trim();
  if (!apiKey) {
    return { skipped: true, reason: 'missing_api_key' };
  }

  let pngBuf: Buffer;
  try {
    pngBuf = await readFile(input.contactSheetPath);
  } catch {
    return { skipped: true, reason: 'contact_sheet_unreadable' };
  }

  const visionModel = getConfiguredModel('deepseek-flash');
  const baseUrl = (input.baseUrl ?? visionModel?.baseUrl ?? 'https://tokenhub.tencentmaas.com/v1').replace(/\/+$/, '');
  const modelId = input.model ?? visionModel?.upstreamModel ?? 'deepseek/deepseek-flash';
  const fetchFn = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? 15_000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchFn(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelId,
        temperature: 0,
        max_tokens: 400,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: `${CRITIC_PROMPT} Total slides: ${input.slideCount}.` },
              {
                type: 'image_url',
                image_url: {
                  url: `data:image/png;base64,${pngBuf.toString('base64')}`,
                  detail: 'high',
                },
              },
            ],
          },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      return { skipped: true, reason: `http_${res.status}` };
    }
    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawText = payload.choices?.[0]?.message?.content?.trim() ?? '';
    const jsonMatch = /\{[\s\S]*\}/.exec(rawText);
    if (!jsonMatch) {
      return { skipped: true, reason: 'invalid_json_response' };
    }
    const parsed = JSON.parse(jsonMatch[0]) as {
      verdict?: unknown;
      issues?: unknown;
    };
    const verdict = parsed.verdict === 'revise' ? 'revise' : 'pass';
    const issues = Array.isArray(parsed.issues)
      ? parsed.issues.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];
    return { skipped: false, verdict, issues };
  } catch (error) {
    const reason =
      error instanceof Error && error.name === 'AbortError' ? 'timeout' : 'request_failed';
    return { skipped: true, reason };
  } finally {
    clearTimeout(timer);
  }
}
