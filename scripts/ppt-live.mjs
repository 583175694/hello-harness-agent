/* global fetch, AbortSignal */
import process from 'node:process';
import console from 'node:console';
// Run from the repository root with Node 22 --env-file=.env after building api and ai-ppt.
// Only synthetic, public test briefs go to the configured provider. No session or DB writes.
import { mkdir, readFile, writeFile, copyFile, rename } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { MODEL_CATALOG, DEFAULT_MODEL_ID } from '../apps/api/dist/model/model-catalog.js';
import { PptExportTool } from '../apps/api/dist/tools/ppt-export.tool.js';
import { SkillRegistryService } from '../apps/api/dist/skills/skill-registry.service.js';
import { deckPlanSchema } from '../packages/ai-ppt/dist/index.js';
const pages = 10;
const briefs = {
  'quarterly-review': [
    '谷仓烘焙三季度经营复盘，给区域经理决定下季备货。模拟台账，二季度到三季度销售额480万至540万元，毛利额216万至232.2万元，报损率6%至8%。三季度各月销售额170、180、190万元；商场、社区、交通店销售额240、180、120万元，报损率10%、7%、5%。待批方案为商场店末批减产一成，店长试行两周，区域经理复核。目标是商场店报损率降至8%以内，缺货投诉不高于上期。',
  ],
  'field-study': [
    '市图书馆周末要不要增设座位，向馆长提交研究建议。模拟记录，连续四个周六，同一阅览室200席，四次抽查的平均值。时间、在座、仅放物品、空座分别为9点120/20/60、11点154/36/10、14点142/48/10、16点135/25/40。14点另跟踪四周共192个仅放物品座位，30分钟后仍无人返回的有96个，没有记录读者离开的原因。可试行离座计时提醒，不移动私人物品。给出如何验证的建议。',
    'library',
    ['阅览室全景', '书包和书占据空椅', '找座位的读者', '窗前书桌上放书的手'],
  ],
  'object-launch': [
    '为概念阅读灯 暮光 01 做中文发布会。设计草案，酒红色金属，圆盘灯罩，高26厘米，触摸顶部切换三档亮度，色温固定2700 K，内置电池，USB-C充电。用于阅读和床头。只按拟定规格介绍，不编造续航、售价或上市时间。',
    'lamp',
    [
      '浅色左留白右侧全灯',
      '触摸顶部细节',
      '灯罩下方柔光板',
      '夜晚床头左暗右灯',
      '书桌阅读',
      '手握灯杆提灯',
      '底座充电口',
      '暗红背景上方留白全灯',
    ],
  ],
};
// 避免旧版批测命令误触发三套模板的付费请求。
if (process.argv.slice(2).some((arg) => arg.startsWith('--')))
  throw Error('Usage: ppt-live.mjs NEW_DIRECTORY [IMAGE_DIRECTORY]');
const output = process.argv[2];
if (!output || !process.env.OPENAI_API_KEY) throw Error('Need NEW_DIRECTORY and OPENAI_API_KEY');
const images = process.argv[3] ?? 'packages/ai-ppt/fixtures/live/images';
await mkdir(output);
const model = MODEL_CATALOG.find((m) => m.id === DEFAULT_MODEL_ID);
if (model.api !== 'responses') throw Error('Expected Responses API');
const registry = new SkillRegistryService();
const skill = registry.read('ai-ppt-html');
const exporter = new PptExportTool();
const tool = exporter.definition();
async function run([id, [brief, prefix, photos = []]]) {
  const dir = join(output, id);
  await mkdir(dir);
  await mkdir(join(dir, 'images'));
  for (const i of photos.keys()) {
    const name = prefix + '-' + i + '.jpg';
    await copyFile(join(images, name), join(dir, 'images', name));
  }
  const prompt =
    '请制作一份' +
    pages +
    '页可编辑演示文稿（PPT），使用模板（styleId: ' +
    id +
    '）。主题：' +
    brief +
    '\n' +
    photos.map((label, i) => label + ' /api/media/images/' + prefix + '-' + i + '.jpg').join('\n');
  const request = {
    model: model.upstreamModel,
    instructions: await registry.renderForTask(skill, prompt),
    input: prompt + '\n素材为测试用的概念配图。调用 ppt_export 的 deckPlan 路径。',
    tools: [
      {
        type: 'function',
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        strict: false,
      },
    ],
    tool_choice: 'required',
    reasoning: { effort: model.reasoning.default },
    temperature: model.request.temperature,
    max_output_tokens: model.request.maxTokens,
  };
  for (let i = 0; i < 2; i++) {
    const attempt = i ? join(dir, 'retry') : dir;
    if (i) await mkdir(attempt);
    await writeFile(join(attempt, 'request.json'), JSON.stringify(request, null, 2));
    const response = await fetch(model.baseUrl + '/responses', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + process.env.OPENAI_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(240000),
    });
    const data = await response.json();
    console.log(id, response.status, data.status, data.error?.code, data.usage?.output_tokens);
    const call = data.output?.find((x) => x.type === 'function_call' && x.name === tool.name);
    await writeFile(
      join(attempt, 'result.json'),
      JSON.stringify(
        {
          model: data.model,
          id: data.id,
          status: data.status,
          usage: data.usage,
          arguments: call?.arguments,
        },
        null,
        2,
      ),
    );
    if (!response.ok) throw Error(id + ' model HTTP ' + response.status);
    let plan;
    try {
      if (!call || data.status !== 'completed') throw Error('Incomplete ppt_export');
      const args = exporter.inputSchema.parse(JSON.parse(call.arguments));
      plan = deckPlanSchema.parse(args.deckPlan);
      if (plan.meta.styleId !== id || plan.slides.length !== pages)
        throw Error('Wrong theme or page count');
    } catch (error) {
      if (i) throw error;
      request.input +=
        '上一稿工具参数无效，请重新输出完整、合法的 JSON，检查所有括号。' +
        error.message.slice(0, 250);
      continue;
    }

    await writeFile(join(dir, 'deck-plan.json'), JSON.stringify(plan, null, 2));
    try {
      await promisify(execFile)(
        process.execPath,
        ['scripts/ppt-fidelity.mjs', join(dir, 'deck-plan.json'), join(dir, 'out')],
        { timeout: 300000 },
      );
    } catch (error) {
      const report = await readFile(join(dir, 'out', 'export-report.json'), 'utf8')
        .then(JSON.parse)
        .catch(() => null);
      if (i || report?.failureCode !== 'preflight_failed') throw error;
      await rename(join(dir, 'out'), join(dir, 'rejected'));
      await rename(join(dir, 'deck-plan.json'), join(dir, 'rejected-plan.json'));
      request.input +=
        '\n上次提交' +
        JSON.stringify(plan) +
        '\n预检结果' +
        report.failureReason.slice(0, 650) +
        '。请仅压缩超限页面的正文，保留已通过的其余页和数据，重交完整计划。';
      continue;
    }
    console.log(id, plan.slides.map((s) => s.content.variant || s.layoutId).join(' '));
    return;
  }
}
const selected = process.env.PPT_CASES?.split(',');
const queue = Object.entries(briefs).filter(([id]) => !selected || selected.includes(id));
if (!queue.length) throw Error('No matching PPT cases');
const results = [];
while (queue.length) results.push(...(await Promise.allSettled(queue.splice(0, 3).map(run))));
for (const r of results)
  if (r.status === 'rejected') {
    console.error(r.reason.message.slice(0, 350));
    process.exitCode = 1;
  }
