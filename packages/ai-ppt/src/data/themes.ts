import {
  FONT_FAMILY,
  pptThemePresetSchema,
  type PptThemeId,
  type PptThemePreset,
  type StyleSpec,
} from '../types.js';
import { defaultStyleSpec } from './load-data.js';

const DEFAULT_TYPOGRAPHY = {
  coverTitle: 44,
  slideTitle: 28,
  sectionNumber: 72,
  body: 16,
  caption: 13,
  table: 13,
} as const;

const RAW_THEMES: Record<PptThemeId, PptThemePreset> = {
  'honey-orange-memo': {
    id: 'honey-orange-memo',
    name: '琥珀橙备忘录',
    englishName: 'Honey Orange Memo',
    tag: '汇报',
    description: '暖白纸感底色搭配焦糖橙与深炭灰，顶部细眉标与右侧指标锚点，适合管理层汇报、投委尽调与复盘。',
    recommendedFor: ['管理层汇报', '投委尽调', '项目复盘', '经营分析'],
    style: {
      id: 'honey-orange-memo',
      fontFamily: FONT_FAMILY,
      isDark: false,
      coverVariant: 'memo',
      colors: {
        primary: '#C85A17',
        secondary: '#8C3B0C',
        background: '#FAF7F2',
        surface: '#FFFFFF',
        border: '#E8DFD3',
        text: '#1F2328',
        muted: '#6B6258',
        accent: '#D97706',
        tableHeader: '#F4E9DC',
        chartPalette: ['#C85A17', '#D97706', '#2B5B84', '#3D7A5A', '#8C3B0C'],
      },
      typography: { ...DEFAULT_TYPOGRAPHY },
    },
    promptGuidance: {
      visualGrammar:
        '暖白底 #FAF7F2 + 白色卡片 #FFFFFF + 1px 细边框 #E8DFD3 + 焦糖橙 #C85A17 强调。' +
        '每页顶部保留细眉标（如章节/文档标签），用左文右卡或大号 KPI 数字做视觉锚点，克制留白。',
      coverSnippet:
        `<section class="slide" data-layout="cover" style="background:#FAF7F2;color:#1F2328;">\n` +
        `  <div style="height:6px;background:#C85A17;"></div>\n` +
        `  <div style="padding:56px 80px;display:flex;justify-content:space-between;align-items:center;height:660px;">\n` +
        `    <div style="width:700px;"><div style="font-size:13px;color:#C85A17;font-weight:700;letter-spacing:1.5px;">EXECUTIVE MEMO</div><h1 style="font-size:46px;font-weight:700;margin-top:20px;line-height:1.2;">主标题</h1><p style="font-size:20px;color:#6B6258;margin-top:20px;">副标题</p></div>\n` +
        `    <div style="width:340px;background:#FFFFFF;border:1px solid #E8DFD3;border-top:4px solid #C85A17;padding:28px;border-radius:6px;"><div style="font-size:13px;color:#6B6258;">KEY METRIC</div><div style="font-size:52px;font-weight:700;color:#C85A17;margin-top:8px;">33.5%</div></div>\n` +
        `  </div>\n` +
        `</section>`,
      contentSnippet:
        `<div style="background:#FFFFFF;border:1px solid #E8DFD3;border-top:3px solid #C85A17;border-radius:6px;padding:20px;">...</div>`,
    },
  },

  'pine-green-strategy': {
    id: 'pine-green-strategy',
    name: '松绿战略',
    englishName: 'Pine Green Strategy',
    tag: '战略',
    description: '极简白底搭配浅灰绿卡片与深松绿，横向里程碑节点线与底部深绿收口块，适合战略规划、OKR 与行动路线图。',
    recommendedFor: ['战略规划', 'OKR 路线图', '季度行动计划', '组织升级'],
    style: {
      id: 'pine-green-strategy',
      fontFamily: FONT_FAMILY,
      isDark: false,
      coverVariant: 'strategy',
      colors: {
        primary: '#14533C',
        secondary: '#1F7A58',
        background: '#FFFFFF',
        surface: '#F2F6F4',
        border: '#D4E2DC',
        text: '#14221C',
        muted: '#5A6E65',
        accent: '#D97706',
        tableHeader: '#E3EFEA',
        chartPalette: ['#14533C', '#1F7A58', '#D97706', '#2563EB', '#64748B'],
      },
      typography: { ...DEFAULT_TYPOGRAPHY },
    },
    promptGuidance: {
      visualGrammar:
        '纯白画布 #FFFFFF + 浅灰绿卡片 #F2F6F4 + 深松绿 #14533C 主色。' +
        '擅长用横向节点线、阶段标签（Q1/Q2/Q3 或 01/02/03）与底部深绿总结条构建秩序感。',
      coverSnippet:
        `<section class="slide" data-layout="cover" style="background:#FFFFFF;color:#14221C;display:flex;flex-direction:column;justify-content:space-between;">\n` +
        `  <div style="padding:72px 80px 0;"><div style="font-size:13px;color:#1F7A58;font-weight:700;">STRATEGY ROADMAP</div><h1 style="font-size:46px;font-weight:700;color:#14533C;margin-top:18px;">主标题</h1></div>\n` +
        `  <div style="margin:0 80px;border-top:2px solid #D4E2DC;padding-top:20px;display:flex;gap:32px;"><div>01 夯实底座</div><div>02 规模扩张</div><div>03 商业闭环</div></div>\n` +
        `  <div style="background:#14533C;color:#FFFFFF;padding:22px 80px;font-size:14px;">汇报人 / 日期</div>\n` +
        `</section>`,
      contentSnippet:
        `<div style="background:#F2F6F4;border:1px solid #D4E2DC;border-left:4px solid #14533C;border-radius:6px;padding:18px 20px;">...</div>`,
    },
  },

  'black-gold-ledger': {
    id: 'black-gold-ledger',
    name: '黑金账本',
    englishName: 'Black Gold Ledger',
    tag: '金融科技',
    description: '深炭黑底搭配香槟金与极简金色几何线条，底部 KPI 数据条凸显质感，适合金融监测、科技发布与高管汇报。',
    recommendedFor: ['金融/VC 监测', '科技产品发布', '高管决策会', 'AI 行业报告'],
    style: {
      id: 'black-gold-ledger',
      fontFamily: FONT_FAMILY,
      isDark: true,
      coverVariant: 'ledger',
      colors: {
        primary: '#D4AF37',
        secondary: '#E8C96D',
        background: '#111317',
        surface: '#1B1F26',
        border: '#2E3440',
        text: '#F3F4F6',
        muted: '#9CA3AF',
        accent: '#F59E0B',
        tableHeader: '#252A34',
        chartPalette: ['#D4AF37', '#38BDF8', '#34D399', '#F59E0B', '#A78BFA'],
      },
      typography: { ...DEFAULT_TYPOGRAPHY },
    },
    promptGuidance: {
      visualGrammar:
        '深炭黑底 #111317 + 深灰卡片 #1B1F26 + 细边框 #2E3440 + 香槟金 #D4AF37。' +
        '正文必须使用高对比浅灰白 #F3F4F6；禁止使用模糊发光/radial-gradient，改用 1px 金色细线与轻量 SVG 折线装饰。',
      coverSnippet:
        `<section class="slide" data-layout="cover" style="background:#111317;color:#F3F4F6;padding:64px 80px;display:flex;flex-direction:column;justify-content:space-between;">\n` +
        `  <div style="font-size:13px;color:#D4AF37;letter-spacing:2px;">QUARTERLY MONITOR</div>\n` +
        `  <div><h1 style="font-size:46px;font-weight:700;color:#F3F4F6;">主标题</h1><p style="font-size:20px;color:#9CA3AF;margin-top:18px;">副标题</p></div>\n` +
        `  <div style="border-top:1px solid #2E3440;padding-top:24px;display:flex;gap:48px;"><div><div style="font-size:28px;font-weight:700;color:#D4AF37;">142.0B</div><div style="font-size:13px;color:#9CA3AF;">指标说明</div></div></div>\n` +
        `</section>`,
      contentSnippet:
        `<div style="background:#1B1F26;border:1px solid #2E3440;border-top:2px solid #D4AF37;border-radius:6px;padding:20px;color:#F3F4F6;">...</div>`,
    },
  },

  'rice-paper-annual': {
    id: 'rice-paper-annual',
    name: '宣纸年报',
    englishName: 'Rice Paper Annual',
    tag: '年报',
    description: '温润米白宣纸底色搭配墨黑主标题与砖红点缀，底部序号导航栏呈现杂志年报编排感，适合年度总结与白皮书。',
    recommendedFor: ['年度工作总结', '行业年报', '白皮书', '品牌复盘'],
    style: {
      id: 'rice-paper-annual',
      fontFamily: FONT_FAMILY,
      isDark: false,
      coverVariant: 'editorial',
      colors: {
        primary: '#1C1917',
        secondary: '#44403C',
        background: '#F5F2EB',
        surface: '#FDFBF7',
        border: '#DDD6C7',
        text: '#1C1917',
        muted: '#6E665C',
        accent: '#B45309',
        tableHeader: '#EAE4D7',
        chartPalette: ['#1C1917', '#B45309', '#3F6212', '#1D4ED8', '#78716C'],
      },
      typography: { ...DEFAULT_TYPOGRAPHY },
    },
    promptGuidance: {
      visualGrammar:
        '宣纸米白 #F5F2EB + 浅米卡片 #FDFBF7 + 细边框 #DDD6C7 + 墨黑 #1C1917 与琥珀棕 #B45309 点缀。' +
        '通过强字重对比、双线/粗细分割线、底部 01–07 编号栏体现刊物/年报质感。',
      coverSnippet:
        `<section class="slide" data-layout="cover" style="background:#F5F2EB;color:#1C1917;padding:56px 80px;display:flex;flex-direction:column;justify-content:space-between;">\n` +
        `  <div style="border-bottom:2px solid #1C1917;padding-bottom:14px;display:flex;justify-content:space-between;font-size:13px;color:#6E665C;"><span>ANNUAL YEARBOOK</span><span>2026</span></div>\n` +
        `  <div><h1 style="font-size:48px;font-weight:700;line-height:1.18;">主标题</h1><p style="font-size:20px;color:#44403C;margin-top:18px;">副标题</p></div>\n` +
        `  <div style="border-top:1px solid #DDD6C7;padding-top:18px;display:flex;gap:32px;"><div><span style="color:#B45309;font-weight:700;">01</span> 核心洞察</div></div>\n` +
        `</section>`,
      contentSnippet:
        `<div style="background:#FDFBF7;border:1px solid #DDD6C7;padding:20px;border-radius:4px;">...</div>`,
    },
  },

  'wine-red-data': {
    id: 'wine-red-data',
    name: '酒红数据',
    englishName: 'Wine Red Data',
    tag: '数据',
    description: '冷米灰底色搭配酒红主色与左侧极简同心圆几何线条，突出季度指标与研究数据，适合数据分析与季度报告。',
    recommendedFor: ['季度数据报告', '生物/制造行业分析', '财务经营分析', '运营指标复盘'],
    style: {
      id: 'wine-red-data',
      fontFamily: FONT_FAMILY,
      isDark: false,
      coverVariant: 'data',
      colors: {
        primary: '#8B1E3F',
        secondary: '#A83254',
        background: '#F4F3EF',
        surface: '#FFFFFF',
        border: '#DEDBD2',
        text: '#1F2429',
        muted: '#636970',
        accent: '#C2410C',
        tableHeader: '#F3E4E8',
        chartPalette: ['#8B1E3F', '#C2410C', '#1E40AF', '#0F766E', '#6B7280'],
      },
      typography: { ...DEFAULT_TYPOGRAPHY },
    },
    promptGuidance: {
      visualGrammar:
        '冷米灰底 #F4F3EF + 纯白数据卡 #FFFFFF + 酒红 #8B1E3F 标题与关键指标。' +
        '左侧或边栏可用极简 SVG 同心圆/坐标细线（纯 stroke、无 filter），右侧聚焦标题与大号季度数字（如 Q4 2026 | 41 家）。',
      coverSnippet:
        `<section class="slide" data-layout="cover" style="background:#F4F3EF;color:#1F2429;display:flex;height:720px;">\n` +
        `  <div style="width:420px;border-right:1px solid #DEDBD2;display:flex;align-items:center;justify-content:center;"><!-- 极简 SVG 同心圆 --></div>\n` +
        `  <div style="flex:1;padding:80px 72px;display:flex;flex-direction:column;justify-content:space-between;">\n` +
        `    <h1 style="font-size:44px;font-weight:700;color:#8B1E3F;">主标题</h1>\n` +
        `    <div style="border-top:2px solid #8B1E3F;padding-top:20px;display:flex;gap:40px;"><div style="font-size:36px;font-weight:700;">Q4 2026</div></div>\n` +
        `  </div>\n` +
        `</section>`,
      contentSnippet:
        `<div style="background:#FFFFFF;border:1px solid #DEDBD2;border-left:4px solid #8B1E3F;padding:18px 20px;border-radius:4px;">...</div>`,
    },
  },

  'marine-blue-research': {
    id: 'marine-blue-research',
    name: '海蓝研究',
    englishName: 'Marine Blue Research',
    tag: '调研',
    description: '纯白画布搭配深海蓝与青色撞色标题条，高信息密度且表头清晰，适合市场调研、产品方案与学术汇报。',
    recommendedFor: ['市场研究报告', '产品方案评审', '竞品分析', '咨询研究'],
    style: {
      id: 'marine-blue-research',
      fontFamily: FONT_FAMILY,
      isDark: false,
      coverVariant: 'research',
      colors: {
        primary: '#0F4C81',
        secondary: '#0EA5A4',
        background: '#FFFFFF',
        surface: '#F3F8FC',
        border: '#CFE0EE',
        text: '#102438',
        muted: '#586C80',
        accent: '#0284C7',
        tableHeader: '#E3EFF9',
        chartPalette: ['#0F4C81', '#0EA5A4', '#0284C7', '#F59E0B', '#64748B'],
      },
      typography: { ...DEFAULT_TYPOGRAPHY },
    },
    promptGuidance: {
      visualGrammar:
        '纯白底 #FFFFFF + 浅海蓝卡片 #F3F8FC + 深海蓝 #0F4C81 与青色 #0EA5A4 双色块标题区。' +
        '适合高可读性原生表格、数据对比卡片与清晰编号的调研结论。',
      coverSnippet:
        `<section class="slide" data-layout="cover" style="background:#FFFFFF;color:#102438;padding:56px 80px;display:flex;flex-direction:column;justify-content:space-between;">\n` +
        `  <div style="font-size:13px;color:#586C80;display:flex;justify-content:space-between;"><span>RESEARCH REPORT</span><span>2026</span></div>\n` +
        `  <div><div style="background:#0F4C81;color:#FFFFFF;padding:14px 24px;font-size:36px;font-weight:700;display:inline-block;">主标题第一行</div><div style="background:#0EA5A4;color:#FFFFFF;padding:14px 24px;font-size:36px;font-weight:700;margin-top:8px;display:inline-block;">主标题第二行</div></div>\n` +
        `  <div style="border-top:2px solid #0F4C81;padding-top:20px;font-size:14px;color:#586C80;">研究团队 / 汇报日期</div>\n` +
        `</section>`,
      contentSnippet:
        `<div style="background:#F3F8FC;border:1px solid #CFE0EE;border-top:3px solid #0F4C81;padding:18px 20px;border-radius:6px;">...</div>`,
    },
  },
  'ebony-ledger': {
    id: 'ebony-ledger',
    name: '黑曜账本',
    englishName: 'Ebony Ledger',
    tag: '战略',
    description: '深曜石碳黑底搭配冰蓝与银灰线条，冷静克制的高管决策与年度资产配置视觉语言。',
    recommendedFor: ['年度战略', '资本配置', '董事会复盘', '硬科技路演'],
    style: {
      id: 'ebony-ledger',
      fontFamily: FONT_FAMILY,
      isDark: true,
      coverVariant: 'ledger',
      colors: {
        primary: '#60A5FA',
        secondary: '#93C5FD',
        background: '#13161B',
        surface: '#1C2129',
        border: '#2D3542',
        text: '#F3F4F6',
        muted: '#9CA3AF',
        accent: '#38BDF8',
        tableHeader: '#222833',
        chartPalette: ['#60A5FA', '#38BDF8', '#A78BFA', '#34D399', '#FBBF24'],
      },
      typography: { ...DEFAULT_TYPOGRAPHY },
    },
    promptGuidance: {
      visualGrammar: '暗夜曜石底（#13161B）+ 冰蓝细线（#60A5FA）+ 3 张底部数据锚点，保持深色卡片克制留白。',
      coverSnippet:
        `<div class="slide" style="background:#13161B;color:#F3F4F6;padding:64px 72px;">\n  <div style="color:#60A5FA;font-size:12px;letter-spacing:2px;">STRATEGIC LEDGER</div>\n  <h1 style="font-size:44px;color:#FFFFFF;margin-top:24px;">主标题</h1>\n</div>`,
      contentSnippet:
        `<div style="background:#1C2129;border:1px solid #2D3542;border-top:3px solid #60A5FA;padding:20px;border-radius:8px;color:#F3F4F6;">...</div>`,
    },
  },
  'cobalt-brand': {
    id: 'cobalt-brand',
    name: '深蓝锋芒',
    englishName: 'Cobalt Brand',
    tag: '金融科技',
    description: '深夜钴蓝背景与青电光高亮，科技感十足的柱状与指标排版，适合产品发布与金融科技汇报。',
    recommendedFor: ['金融科技', 'AI 平台发布', '实时监测', '季度经营'],
    style: {
      id: 'cobalt-brand',
      fontFamily: FONT_FAMILY,
      isDark: true,
      coverVariant: 'research',
      colors: {
        primary: '#3B82F6',
        secondary: '#22D3EE',
        background: '#0B1220',
        surface: '#141E33',
        border: '#24324D',
        text: '#F8FAFC',
        muted: '#94A3B8',
        accent: '#22D3EE',
        tableHeader: '#1A2742',
        chartPalette: ['#3B82F6', '#22D3EE', '#6366F1', '#10B981', '#F59E0B'],
      },
      typography: { ...DEFAULT_TYPOGRAPHY },
    },
    promptGuidance: {
      visualGrammar: '深夜蓝底（#0B1220）+ 电光青（#22D3EE）与钴蓝（#3B82F6）撞色高亮，强数据对比感。',
      coverSnippet:
        `<div class="slide" style="background:#0B1220;color:#F8FAFC;padding:64px 72px;">\n  <div style="color:#22D3EE;font-size:12px;font-weight:700;">FINTECH BRIEF</div>\n  <h1 style="font-size:44px;color:#FFFFFF;margin-top:20px;">主标题</h1>\n</div>`,
      contentSnippet:
        `<div style="background:#141E33;border:1px solid #24324D;border-left:4px solid #22D3EE;padding:18px 20px;border-radius:8px;color:#F8FAFC;">...</div>`,
    },
  },
  'teal-academic': {
    id: 'teal-academic',
    name: '青黛学术',
    englishName: 'Teal Academic',
    tag: '调研',
    description: '清透青白纸感搭配深青黛主色与暖橙点缀，结构严谨、层次清晰，适合学术答辩与行业白皮书。',
    recommendedFor: ['学术答辩', '技术研究', '政策白皮书', '行业调研'],
    style: {
      id: 'teal-academic',
      fontFamily: FONT_FAMILY,
      isDark: false,
      coverVariant: 'strategy',
      colors: {
        primary: '#0F766E',
        secondary: '#115E59',
        background: '#F5F9F8',
        surface: '#FFFFFF',
        border: '#D6E5E2',
        text: '#132A27',
        muted: '#526B67',
        accent: '#D97706',
        tableHeader: '#E5F1EE',
        chartPalette: ['#0F766E', '#14B8A6', '#D97706', '#2563EB', '#64748B'],
      },
      typography: { ...DEFAULT_TYPOGRAPHY },
    },
    promptGuidance: {
      visualGrammar: '清透青白底（#F5F9F8）+ 深青黛主色（#0F766E）+ 暖橙（#D97706）要点标记，学术感强。',
      coverSnippet:
        `<div class="slide" style="background:#F5F9F8;color:#132A27;padding:64px 72px;">\n  <div style="color:#0F766E;font-size:12px;font-weight:700;">RESEARCH REPORT</div>\n  <h1 style="font-size:42px;margin-top:20px;">主标题</h1>\n</div>`,
      contentSnippet:
        `<div style="background:#FFFFFF;border:1px solid #D6E5E2;border-top:3px solid #0F766E;padding:18px 20px;border-radius:8px;">...</div>`,
    },
  },
  'warm-clay-impact': {
    id: 'warm-clay-impact',
    name: '陶土年报',
    englishName: 'Warm Clay Impact',
    tag: '年报',
    description: '温润陶白底色与赤陶橙、松烟绿撞色，兼顾人文温度与经营成果表达，适合年度影响力与 ESG 报告。',
    recommendedFor: ['年度影响力报告', 'ESG 年报', '品牌年度总结', '公益成果'],
    style: {
      id: 'warm-clay-impact',
      fontFamily: FONT_FAMILY,
      isDark: false,
      coverVariant: 'editorial',
      colors: {
        primary: '#B4532A',
        secondary: '#7C3518',
        background: '#FBF6F0',
        surface: '#FFFFFF',
        border: '#EAE0D5',
        text: '#231F1D',
        muted: '#6E645E',
        accent: '#4D7C5D',
        tableHeader: '#F3EAE0',
        chartPalette: ['#B4532A', '#4D7C5D', '#D97706', '#3B6E8C', '#7C3518'],
      },
      typography: { ...DEFAULT_TYPOGRAPHY },
    },
    promptGuidance: {
      visualGrammar: '陶白底（#FBF6F0）+ 赤陶橙（#B4532A）与苔绿（#4D7C5D），章节编号清晰醒目。',
      coverSnippet:
        `<div class="slide" style="background:#FBF6F0;color:#231F1D;padding:64px 72px;">\n  <div style="color:#B4532A;font-size:12px;font-weight:700;">ANNUAL IMPACT</div>\n  <h1 style="font-size:44px;margin-top:20px;">主标题</h1>\n</div>`,
      contentSnippet:
        `<div style="background:#FFFFFF;border:1px solid #EAE0D5;border-left:4px solid #B4532A;padding:18px 20px;border-radius:8px;">...</div>`,
    },
  },
  'indigo-diligence': {
    id: 'indigo-diligence',
    name: '靛蓝尽调',
    englishName: 'Indigo Diligence',
    tag: '汇报',
    description: '冷白投行备忘录纸感搭配深靛蓝与天青细线，极高信息密度与专业信任感，适合并购尽调与投委汇报。',
    recommendedFor: ['并购尽调', '投委立项', '商业论证', '财务测算'],
    style: {
      id: 'indigo-diligence',
      fontFamily: FONT_FAMILY,
      isDark: false,
      coverVariant: 'memo',
      colors: {
        primary: '#2E4A8F',
        secondary: '#1E3266',
        background: '#F8FAFC',
        surface: '#FFFFFF',
        border: '#DCE4EE',
        text: '#0F172A',
        muted: '#64748B',
        accent: '#0284C7',
        tableHeader: '#EEF3F9',
        chartPalette: ['#2E4A8F', '#0284C7', '#0F766E', '#D97706', '#64748B'],
      },
      typography: { ...DEFAULT_TYPOGRAPHY },
    },
    promptGuidance: {
      visualGrammar: '冷白底（#F8FAFC）+ 深靛蓝（#2E4A8F）主结构 + 极细网格边界，典型投行尽调备忘录感。',
      coverSnippet:
        `<div class="slide" style="background:#F8FAFC;color:#0F172A;padding:64px 72px;">\n  <div style="color:#2E4A8F;font-size:12px;font-weight:700;">DUE DILIGENCE MEMO</div>\n  <h1 style="font-size:42px;margin-top:20px;">主标题</h1>\n</div>`,
      contentSnippet:
        `<div style="background:#FFFFFF;border:1px solid #DCE4EE;border-top:3px solid #2E4A8F;padding:18px 20px;border-radius:6px;">...</div>`,
    },
  },
  'moss-transform': {
    id: 'moss-transform',
    name: '苔绿转型',
    englishName: 'Moss Transformation',
    tag: '数据',
    description: '浅雾灰绿底色搭配苔藓绿与大地金，沉稳耐看的指标对比与组织转型评估模板。',
    recommendedFor: ['采购与运营转型', '组织效能数据', '成本优化', '季度经营分析'],
    style: {
      id: 'moss-transform',
      fontFamily: FONT_FAMILY,
      isDark: false,
      coverVariant: 'data',
      colors: {
        primary: '#3A5A40',
        secondary: '#283E2D',
        background: '#F6F8F5',
        surface: '#FFFFFF',
        border: '#DCE3DA',
        text: '#1B241D',
        muted: '#5D6A5F',
        accent: '#B0893E',
        tableHeader: '#E9EFE7',
        chartPalette: ['#3A5A40', '#588157', '#B0893E', '#2B5B84', '#6B7280'],
      },
      typography: { ...DEFAULT_TYPOGRAPHY },
    },
    promptGuidance: {
      visualGrammar: '浅雾绿底（#F6F8F5）+ 苔藓绿（#3A5A40）与大地金（#B0893E），强调指标卡与对比表格。',
      coverSnippet:
        `<div class="slide" style="background:#F6F8F5;color:#1B241D;padding:64px 72px;">\n  <div style="color:#3A5A40;font-size:12px;font-weight:700;">DATA ASSESSMENT</div>\n  <h1 style="font-size:42px;margin-top:20px;">主标题</h1>\n</div>`,
      contentSnippet:
        `<div style="background:#FFFFFF;border:1px solid #DCE3DA;border-top:3px solid #3A5A40;padding:18px 20px;border-radius:8px;">...</div>`,
    },
  },
};

export const PPT_THEMES: Record<PptThemeId, PptThemePreset> = {
  'honey-orange-memo': pptThemePresetSchema.parse(RAW_THEMES['honey-orange-memo']),
  'pine-green-strategy': pptThemePresetSchema.parse(RAW_THEMES['pine-green-strategy']),
  'black-gold-ledger': pptThemePresetSchema.parse(RAW_THEMES['black-gold-ledger']),
  'rice-paper-annual': pptThemePresetSchema.parse(RAW_THEMES['rice-paper-annual']),
  'wine-red-data': pptThemePresetSchema.parse(RAW_THEMES['wine-red-data']),
  'marine-blue-research': pptThemePresetSchema.parse(RAW_THEMES['marine-blue-research']),
  'ebony-ledger': pptThemePresetSchema.parse(RAW_THEMES['ebony-ledger']),
  'cobalt-brand': pptThemePresetSchema.parse(RAW_THEMES['cobalt-brand']),
  'teal-academic': pptThemePresetSchema.parse(RAW_THEMES['teal-academic']),
  'warm-clay-impact': pptThemePresetSchema.parse(RAW_THEMES['warm-clay-impact']),
  'indigo-diligence': pptThemePresetSchema.parse(RAW_THEMES['indigo-diligence']),
  'moss-transform': pptThemePresetSchema.parse(RAW_THEMES['moss-transform']),
};

export const PPT_THEME_LIST: PptThemePreset[] = [
  PPT_THEMES['honey-orange-memo'],
  PPT_THEMES['pine-green-strategy'],
  PPT_THEMES['black-gold-ledger'],
  PPT_THEMES['rice-paper-annual'],
  PPT_THEMES['wine-red-data'],
  PPT_THEMES['marine-blue-research'],
  PPT_THEMES['ebony-ledger'],
  PPT_THEMES['cobalt-brand'],
  PPT_THEMES['teal-academic'],
  PPT_THEMES['warm-clay-impact'],
  PPT_THEMES['indigo-diligence'],
  PPT_THEMES['moss-transform'],
];

export function getPptTheme(styleId?: string): PptThemePreset | undefined {
  if (!styleId) return undefined;
  return (PPT_THEMES as Record<string, PptThemePreset | undefined>)[styleId];
}

export function resolveStyleSpec(styleId?: string): StyleSpec {
  if (!styleId || styleId === 'default' || styleId === 'freestyle' || styleId === 'harness-default-zh') {
    return defaultStyleSpec;
  }
  return getPptTheme(styleId)?.style ?? defaultStyleSpec;
}

export function formatThemePromptGuidance(styleId?: string): string | undefined {
  const theme = getPptTheme(styleId);
  if (!theme) return undefined;
  const c = theme.style.colors;
  return [
    `## 本次选定的 PPT 视觉模板：${theme.name}（\`${theme.id}\` / ${theme.englishName}）`,
    `- **适用场景**：${theme.recommendedFor.join('、')}`,
    `- **Design Tokens**：`,
    `  - 背景 \`${c.background}\` / 卡片表面 \`${c.surface ?? c.background}\` / 边框 \`${c.border ?? c.tableHeader}\``,
    `  - 主色 \`${c.primary}\` / 辅色 \`${c.secondary}\` / 强调色 \`${c.accent}\``,
    `  - 正文 \`${c.text}\` / 次要文字 \`${c.muted}\` / 表头底色 \`${c.tableHeader}\``,
    `- **视觉语法**：${theme.promptGuidance.visualGrammar}`,
    `- **封面参考骨架（需遵守 1280×720 与字体/CSS 硬契约）**：`,
    '```html',
    theme.promptGuidance.coverSnippet,
    '```',
    `- **内容卡片参考样式**：`,
    '```html',
    theme.promptGuidance.contentSnippet,
    '```',
  ].join('\n');
}
