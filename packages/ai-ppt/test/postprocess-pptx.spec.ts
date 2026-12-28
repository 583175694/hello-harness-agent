import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { postprocessBorderSvg, postprocessPptxBuffer, postprocessSlideXml } from '../src/export/postprocess-pptx.js';

function wrapSlide(shapesXml: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
    `<p:cSld><p:spTree>${shapesXml}</p:spTree></p:cSld></p:sld>`
  );
}

describe('postprocessSlideXml', () => {
  it('replaces spAutoFit with noAutofit and adds height headroom for multiline body boxes', () => {
    const xml = wrapSlide(
      '<p:sp>' +
        '<p:spPr><a:xfrm><a:off x="647700" y="1990725"/><a:ext cx="3250882" cy="660082"/></a:xfrm><a:ln><a:noFill/></a:ln></p:spPr>' +
        '<p:txBody>' +
        '<a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:spAutoFit/></a:bodyPr>' +
        '<a:p><a:pPr algn="l"><a:lnSpc><a:spcPts val="1732"/></a:lnSpc></a:pPr>' +
        '<a:r><a:rPr sz="1050"><a:latin typeface="Noto Sans CJK SC"/><a:ea typeface="Noto Sans CJK SC"/></a:rPr>' +
        '<a:t>多行正文内容</a:t></a:r></a:p>' +
        '</p:txBody>' +
        '</p:sp>',
    );

    const out = postprocessSlideXml(xml);

    expect(out).not.toContain('<a:spAutoFit/>');
    expect(out).toContain('<a:noAutofit/>');
    // 3250882 * 1.05 = 3413426, 660082 * 1.12 = 739292
    expect(out).toContain('cx="3413426"');
    expect(out).toContain('cy="739292"');
    // 1732 * 0.9 = 1559
    expect(out).toContain('<a:spcPts val="1559"/>');
    // Font family mapped to Microsoft YaHei
    expect(out).toContain('typeface="Microsoft YaHei"');
    expect(out).not.toContain('typeface="Noto Sans CJK SC"');
  });

  it('expands right-aligned single-line boxes leftward while preserving right edge', () => {
    const x = 10_744_200;
    const cx = 990_600;
    const rightEdge = x + cx;
    const xml = wrapSlide(
      '<p:sp>' +
        `<p:spPr><a:xfrm><a:off x="${x}" y="895350"/><a:ext cx="${cx}" cy="171450"/></a:xfrm></p:spPr>` +
        '<p:txBody>' +
        '<a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:spAutoFit/></a:bodyPr>' +
        '<a:p><a:pPr algn="r"/><a:r><a:rPr sz="975"/><a:t>为什么走势这么差</a:t></a:r></a:p>' +
        '</p:txBody>' +
        '</p:sp>',
    );

    const out = postprocessSlideXml(xml);
    const match = /<a:off x="(\d+)" y="895350"\/>\s*<a:ext cx="(\d+)" cy="171450"\/>/u.exec(out);
    expect(match).not.toBeNull();
    const newX = Number(match![1]);
    const newCx = Number(match![2]);
    expect(newCx).toBeGreaterThan(cx);
    expect(newX).toBeLessThan(x);
    expect(newX + newCx).toBe(rightEdge);
  });

  it('expands bordered single-line badge gently and symmetrically when centered', () => {
    const x = 1_000_000;
    const cx = 1_750_000;
    const xml = wrapSlide(
      '<p:sp>' +
        `<p:spPr><a:xfrm><a:off x="${x}" y="457200"/><a:ext cx="${cx}" cy="304800"/></a:xfrm><a:ln w="9525"/></p:spPr>` +
        '<p:txBody>' +
        '<a:bodyPr wrap="none" lIns="133347" tIns="57149" rIns="133347" bIns="57149" anchor="t"><a:spAutoFit/></a:bodyPr>' +
        '<a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="975"/><a:t>12 页 · 指数 / 板块 / 个股</a:t></a:r></a:p>' +
        '</p:txBody>' +
        '</p:sp>',
    );

    const out = postprocessSlideXml(xml);
    const match = /<a:off x="(\d+)" y="457200"\/>\s*<a:ext cx="(\d+)" cy="304800"\/>/u.exec(out);
    expect(match).not.toBeNull();
    const newX = Number(match![1]);
    const newCx = Number(match![2]);
    // 8% of 1_750_000 = 140_000
    expect(newCx).toBe(cx + 140_000);
    expect(newX).toBe(x - 70_000);
  });

  it('preserves square dimensions for small circular number badges', () => {
    const xml = wrapSlide(
      '<p:sp>' +
        '<p:spPr><a:xfrm><a:off x="500000" y="500000"/><a:ext cx="152400" cy="152400"/></a:xfrm>' +
        '<a:solidFill><a:srgbClr val="A16207"/></a:solidFill></p:spPr>' +
        '<p:txBody><a:bodyPr wrap="none"><a:spAutoFit/></a:bodyPr>' +
        '<a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="750"/><a:t>1</a:t></a:r></a:p>' +
        '</p:txBody></p:sp>',
    );

    const out = postprocessSlideXml(xml);
    expect(out).toContain('<a:ext cx="152400" cy="152400"/>');
  });

  it('leaves non-text decorative shapes untouched', () => {
    const xml = wrapSlide(
      '<p:sp>' +
        '<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="12192000" cy="6858000"/></a:xfrm>' +
        '<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></p:spPr>' +
        '</p:sp>',
    );
    expect(postprocessSlideXml(xml)).toBe(xml);
  });

  it('clamps horizontal text expansion inside the tightest enclosing card container', () => {
    const cardX = 6_000_000;
    const cardCx = 5_000_000;
    const cardRight = cardX + cardCx;
    // Left padding 190_500 (20px), right padding 190_500 (20px) -> 5% of 4_619_000 = 230_950 (> 190_500)
    const textX = cardX + 190_500;
    const textCx = cardCx - 381_000;
    const xml = wrapSlide(
      '<p:sp><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="12192000" cy="6858000"/></a:xfrm>' +
        '<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></p:spPr></p:sp>' +
        '<p:sp><p:spPr>' +
        `<a:xfrm><a:off x="${cardX}" y="1000000"/><a:ext cx="${cardCx}" cy="2000000"/></a:xfrm>` +
        '<a:solidFill><a:srgbClr val="F5F7FA"/></a:solidFill></p:spPr></p:sp>' +
        '<p:sp><p:spPr>' +
        `<a:xfrm><a:off x="${textX}" y="1200000"/><a:ext cx="${textCx}" cy="800000"/></a:xfrm>` +
        '<a:ln><a:noFill/></a:ln></p:spPr>' +
        '<p:txBody><a:bodyPr wrap="square"><a:spAutoFit/></a:bodyPr>' +
        '<a:p><a:r><a:rPr sz="1050"/><a:t>卡片内多行正文</a:t></a:r></a:p></p:txBody></p:sp>' +
        '<p:sp><p:spPr>' +
        `<a:xfrm><a:off x="${textX}" y="1050000"/><a:ext cx="${textCx - 100_000}" cy="180000"/></a:xfrm>` +
        '</p:spPr><p:txBody><a:bodyPr wrap="none"><a:spAutoFit/></a:bodyPr>' +
        '<a:p><a:pPr algn="l"/><a:r><a:rPr sz="1050"/><a:t>卡片内长单行标题</a:t></a:r></a:p></p:txBody></p:sp>',
    );

    const out = postprocessSlideXml(xml);
    const matches = [...out.matchAll(/<a:off x="(\d+)" y="(1200000|1050000)"\/>\s*<a:ext cx="(\d+)" cy="\d+"\/>/gu)];
    expect(matches).toHaveLength(2);
    for (const m of matches) {
      const outX = Number(m[1]);
      const outCx = Number(m[3]);
      // Must stay strictly inside cardRight - 57_150 (6px inset)
      expect(outX + outCx).toBeLessThanOrEqual(cardRight - 57_150);
      expect(outX).toBeGreaterThanOrEqual(cardX);
    }
  });

  it('clamps boxed single-line tags so they do not expand into sibling tags', () => {
    const makeTag = (x: number, cx: number, text: string) =>
      '<p:sp>' +
      `<p:spPr><a:xfrm><a:off x="${x}" y="5000000"/><a:ext cx="${cx}" cy="250000"/></a:xfrm>` +
      '<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="DCCFBE"/></a:solidFill></a:ln></p:spPr>' +
      `<p:txBody><a:bodyPr wrap="none"/><a:p><a:pPr algn="l"/><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
    const out = postprocessSlideXml(wrapSlide(`${makeTag(800_000, 700_000, '用户普及')}${makeTag(1_600_000, 800_000, '智能体落地')}`));
    const boxes = Array.from(out.matchAll(/<a:off x="(\d+)" y="(\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\/>/g)).map(
      (m) => ({ x: Number(m[1]), cx: Number(m[3]) }),
    );
    expect(boxes).toHaveLength(2);
    expect(boxes[0]!.x + boxes[0]!.cx).toBeLessThan(boxes[1]!.x);
  });

  it('raises undersized spcPts in mixed-font-size KPI paragraphs to prevent upward border bleed', () => {
    const kpiXml = wrapSlide(
      '<p:sp>' +
        '<p:spPr><a:xfrm><a:off x="800080" y="4225359"/><a:ext cx="4190894" cy="419090"/></a:xfrm></p:spPr>' +
        '<p:txBody><a:bodyPr wrap="none"/>' +
        '<a:p><a:pPr algn="l"><a:lnSpc><a:spcPts val="1125"/></a:lnSpc></a:pPr>' +
        '<a:r><a:rPr sz="3300" b="1"/><a:t>71.4</a:t></a:r>' +
        '<a:r><a:rPr sz="1125"/><a:t>%</a:t></a:r>' +
        '</a:p></p:txBody></p:sp>',
    );
    const out = postprocessSlideXml(kpiXml);
    expect(out).toContain('<a:spcPts val="3696"/>');
  });

  it('clamps borderless multi-column text boxes so they do not expand into sibling columns', () => {
    const makeCol = (x: number, cx: number, text: string) =>
      '<p:sp>' +
      `<p:spPr><a:xfrm><a:off x="${x}" y="5200000"/><a:ext cx="${cx}" cy="600000"/></a:xfrm></p:spPr>` +
      `<p:txBody><a:bodyPr wrap="square"><a:spAutoFit/></a:bodyPr><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
    const out = postprocessSlideXml(
      wrapSlide(
        `${makeCol(700_000, 3_600_000, '准入线：允许带条件上线')}${makeCol(4_400_000, 3_600_000, '当前缺口：沙箱覆盖率 64%')}${makeCol(8_100_000, 3_600_000, '验收方式：红队演练')}`,
      ),
    );
    const boxes = Array.from(
      out.matchAll(/<a:off x="(\d+)" y="(\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\/>/g),
    ).map((m) => ({ x: Number(m[1]), cx: Number(m[3]) }));
    expect(boxes).toHaveLength(3);
    expect(boxes[0]!.x + boxes[0]!.cx).toBeLessThan(boxes[1]!.x);
    expect(boxes[1]!.x + boxes[1]!.cx).toBeLessThan(boxes[2]!.x);
  });

  it('patches zeroed table row heights and graphicFrame cy from measured DOM row heights', () => {
    const tblXml = wrapSlide(
      '<p:graphicFrame>' +
        '<p:xfrm><a:off x="533387" y="1017598"/><a:ext cx="11124922" cy="100000"/></p:xfrm>' +
        '<a:graphic><a:graphicData><a:tbl>' +
        '<a:tr h="0"><a:tc/></a:tr>' +
        '<a:tr h="0"><a:tc/></a:tr>' +
        '</a:tbl></a:graphicData></a:graphic></p:graphicFrame>',
    );
    const out = postprocessSlideXml(tblXml, undefined, [[360_000, 380_000]]);
    expect(out).toContain('<a:tr h="360000">');
    expect(out).toContain('<a:tr h="380000">');
    expect(out).toContain('cy="740000"');
  });
});

describe('postprocessPptxBuffer', () => {
  it('passes through non-zip buffers safely', async () => {
    const raw = Buffer.from('pptx');
    const out = await postprocessPptxBuffer(raw);
    expect(out).toBe(raw);
  });

  it('rewrites slide XML inside a valid PPTX archive', async () => {
    const zip = new JSZip();
    zip.file(
      'ppt/slides/slide1.xml',
      wrapSlide(
        '<p:sp>' +
          '<p:spPr><a:xfrm><a:off x="100000" y="100000"/><a:ext cx="1000000" cy="400000"/></a:xfrm></p:spPr>' +
          '<p:txBody><a:bodyPr wrap="square"><a:spAutoFit/></a:bodyPr>' +
          '<a:p><a:r><a:rPr sz="1050"><a:ea typeface="Noto Sans CJK SC"/></a:rPr><a:t>测试</a:t></a:r></a:p>' +
          '</p:txBody></p:sp>',
      ),
    );
    const input = await zip.generateAsync({ type: 'nodebuffer' });

    const output = await postprocessPptxBuffer(input);
    const reloaded = await JSZip.loadAsync(output);
    const slide1 = await reloaded.file('ppt/slides/slide1.xml')!.async('string');

    expect(slide1).toContain('<a:noAutofit/>');
    expect(slide1).toContain('typeface="Microsoft YaHei"');
  });

  it('rewrites clipped composite border SVGs in ppt/media/ into rounded rect + top arc path without clipPath', async () => {
    const borderSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="380" height="120" viewBox="0 0 380 120">
      <defs><clipPath id="clip_abc123"><rect x="0" y="0" width="380" height="120" rx="5" ry="5" /></clipPath></defs>
      <g clip-path="url(#clip_abc123)">
        <rect x="0" y="0" width="380" height="3" fill="#b3261e" fill-opacity="1" />
        <rect x="379" y="0" width="1" height="120" fill="#f0e0c8" fill-opacity="1" />
        <rect x="0" y="119" width="380" height="1" fill="#f0e0c8" fill-opacity="1" />
        <rect x="0" y="0" width="1" height="120" fill="#f0e0c8" fill-opacity="1" />
      </g>
    </svg>`;
    const plainSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10"/></svg>';

    const zip = new JSZip();
    zip.file('ppt/slides/slide1.xml', wrapSlide(''));
    zip.file('ppt/media/image1.svg', borderSvg);
    zip.file('ppt/media/image2.svg', plainSvg);
    const input = await zip.generateAsync({ type: 'nodebuffer' });

    const output = await postprocessPptxBuffer(input);
    const reloaded = await JSZip.loadAsync(output);
    const outSvg1 = await reloaded.file('ppt/media/image1.svg')!.async('string');
    const outSvg2 = await reloaded.file('ppt/media/image2.svg')!.async('string');

    expect(outSvg1).not.toContain('<clipPath');
    expect(outSvg1).toContain('rx="9.5" ry="9.5"');
    expect(outSvg1).toContain('stroke="#f0e0c8"');
    expect(outSvg1).toContain('<path d="M 1.5 10 A 8.5 8.5');
    expect(outSvg1).toContain('stroke="#b3261e" stroke-width="3"');
    expect(outSvg2).toBe(plainSvg);
    expect(postprocessBorderSvg(plainSvg)).toBe(plainSvg);
  });
});

it('corrects the first baseline without shortening every subsequent line', () => {
  const para = '<a:p><a:pPr><a:lnSpc><a:spcPts val="2250"/></a:lnSpc></a:pPr><a:r><a:rPr sz="1500"/><a:t>正文</a:t></a:r></a:p>';
  const xml = wrapSlide('<p:sp><p:txBody><a:bodyPr wrap="square" anchor="t"><a:spAutoFit/></a:bodyPr>' +
    para.repeat(3) + '</p:txBody></p:sp>');
  const output = postprocessSlideXml(xml);
  expect(output.match(/val="2025"/g)).toHaveLength(1);
  expect(output.match(/val="2250"/g)).toHaveLength(2);
});
