/* global fetch, AbortSignal */
import process from 'node:process';
import console from 'node:console';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MODEL_CATALOG } from '../apps/api/dist/model/model-catalog.js';
import { PptExportTool } from '../apps/api/dist/tools/ppt-export.tool.js';
import { FileCreateTool } from '../apps/api/dist/tools/file-create.tool.js';
import { SkillRegistryService } from '../apps/api/dist/skills/skill-registry.service.js';
import {
  deckPlanSchema,
  lintPresentationHtml,
  getPptTheme,
} from '../packages/ai-ppt/dist/index.js';

// 固定输入与可选素材。仅向模型发送文字和媒体相对路径。
const photos = {
  'pexels-9352.jpg': '横版黑色表盘和金色指针微距，左侧指针，右侧较暗。仅作时间意象',
  'pexels-10270196.jpeg': '竖版暖色金属表壳与皮带微距，表在中下方。仅作工艺意象',
  'pexels-4964911.jpeg': '横版都市商务人士低头看腕表，人物靠左。通勤场景',
  'pexels-18662969.jpeg': '横版暗背景黑色智能手表，主体在左下，右侧留白。仅作概念示意',
};
const brief =
  `给消费者做 12 页中文 16:9 可编辑 PPT，主题为概念智能腕表「曜时 AURELIS ONE」新品发布会。所有信息均为模拟设定，封面明确标注概念发布。请自主构思叙事及每页设计，不额外编造事实、测量数据或营销承诺。
五级钛金属一体表壳，直径41 mm，厚8.9 mm，含表带重42 g，蓝宝石镜面。心率、睡眠、皮温趋势用于日常观察，无诊断功能。典型使用续航14天，重度7天，连续卫星定位22小时。三个版本：曜石黑氟橡胶表带2799元、月岩银编织表带3299元、暮金棕皮革表带3999元。2027年1月8日上海发布，1月12日预售，1月26日首销，官网和授权门店。讲清设计、日常佩戴、健康、续航、版本选择和发售时间，覆盖以上参数。无需目录。
可选素材来自原会话，拍的是不同表款，不能称为产品实拍。仅作意象或场景示意，在使用处短注，图片不要重复。仅使用以下本地 img 路径，不搜图、不访问外部资源。\n` +
  Object.entries(photos)
    .map(([name, label]) => label + ' /api/media/images/' + name)
    .join('\n');

// 实验组继承原物的视觉语言，版式、图文关系和节奏交给模型。
const { colors: c } = getPptTheme('object-launch').style;
const language = `原物产品发布的设计语言
以工业设计年鉴和高级钟表广告为参考。传达材料触感、尺度与日常佩戴经验。跨页保持一致的页边、对齐轴线和字体层级。暖纸白 ${c.background} 与墨褐 ${c.text} 作主色，可交替明暗。朱砂 ${c.primary} 用于一个值得看见的细节或一次有目的的强转场。图表继承这些颜色。摄影有明确焦点，利用照片留白，避免文字压在物体上。
把规格当作构图素材，让字的大小反映信息权重。标题读起来像人在介绍手表。让单一主角的大画面与可仔细对读的高密度页面交替。用共同基线、细分隔线和有意义的空白组织关系。避免连续重复图文对半、卡片阵列、装饰性编号、假英文栏目、机械口号。按本页的问题决定内容的组合与位置，可自由运用 HTML/CSS，整套首尾有呼应，无预设页序、栏目或版式。只输出成稿，不展示设计要求。`;
const root = process.argv[2];
const model = MODEL_CATALOG.find((x) => x.upstreamModel.includes('deepseek-flash'));
if (!root || !process.env.OPENAI_API_KEY || model?.api !== 'responses')
  throw Error('Need new output directory and configured DeepSeek Flash');
// 实验时对三组统一指定推理强度，避免长推理耗尽 HTML 输出预算。
const effort = process.env.PPT_WATCH_EFFORT ?? model.reasoning.default;
if (!['low', 'high'].includes(effort)) throw Error('Expected low or high reasoning');
const registry = new SkillRegistryService();
const skill = registry.read('ai-ppt-html');
const arms = ['free', 'template', 'language'];
const repair = process.argv[3];
if (repair && !arms.includes(repair)) throw Error('unknown arm');
if (!repair) await mkdir(root);

// 每次生成或针对预检结果修订一次，原始应答独立保存。
async function run(arm) {
  const dir = join(root, arm),
    target = repair ? join(dir, 'retry') : dir;
  await mkdir(target);
  await mkdir(join(target, 'images'));
  for (const name of Object.keys(photos))
    await copyFile(join('artifacts/media-cache/images', name), join(target, 'images', name));
  const fixed = arm === 'template';
  const tool = fixed ? new PptExportTool() : new FileCreateTool();
  const { name, description, parameters } = tool.definition();
  const style = arm === 'free' ? 'freestyle' : 'object-launch';
  const instructions =
    arm === 'language'
      ? registry.render(skill) + '\n' + language
      : await registry.renderForTask(skill, 'styleId: ' + style);
  let input =
    brief +
    '\n' +
    (fixed
      ? '使用原物产品发布（styleId: object-launch），调用 ppt_export 提交完整 deckPlan。'
      : '使用' +
        (arm === 'free' ? '自由风格' : '原物产品发布的设计语言') +
        '。调用 create_file 一次，fileName 为 watch.html，contentMode 为 html，content 为完整的静态 HTML。body 的 data-ppt-style="' +
        style +
        '"。使用 1280×720 的 section.slide，无脚本、无外部依赖。系统随后执行导出。');
  if (repair)
    input +=
      '\n上次输出：' +
      JSON.parse(await readFile(join(dir, 'result.json'), 'utf8')).arguments +
      '\n修正以下问题后完整重交，保持其余内容和设计不变：' +
      process.argv[4];
  const request = {
    model: model.upstreamModel,
    instructions,
    input,
    tools: [{ type: 'function', name, description, parameters, strict: false }],
    tool_choice: 'required',
    reasoning: { effort },
    temperature: model.request.temperature,
    max_output_tokens: model.request.maxTokens,
  };
  await writeFile(join(target, 'request.json'), JSON.stringify(request, null, 2));
  const res = await fetch(model.baseUrl + '/responses', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + process.env.OPENAI_API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(480000),
  });
  const data = await res.json();
  const call = data.output?.find((x) => x.type === 'function_call' && x.name === name);
  console.log(arm, res.status, data.status, data.usage?.output_tokens, data.error?.code);
  await writeFile(
    join(target, 'result.json'),
    JSON.stringify(
      {
        model: data.model,
        status: data.status,
        id: data.id,
        usage: data.usage,
        arguments: call?.arguments,
      },
      null,
      2,
    ),
  );
  if (!call || data.status !== 'completed') throw Error('incomplete response');
  const args = tool.inputSchema.parse(JSON.parse(call.arguments));
  if (fixed) {
    const plan = deckPlanSchema.parse(args.deckPlan);
    if (plan.slides.length !== 12 || plan.meta.styleId !== style) throw Error('unexpected plan');
    await writeFile(join(target, 'deck-plan.json'), JSON.stringify(plan, null, 2));
  } else {
    const html = args.content;
    if (args.contentMode !== 'html' || lintPresentationHtml(html).slideCount !== 12)
      throw Error('unexpected HTML');
    await writeFile(join(target, 'watch.html'), html);
  }
}
for (const result of await Promise.allSettled((repair ? [repair] : arms).map(run)))
  if (result.status === 'rejected') {
    console.error(result.reason.message.slice(0, 450));
    process.exitCode = 1;
  }
