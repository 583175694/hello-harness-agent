"""Compare presentation, normalized HTML, converter input and actual LibreOffice output."""
import json
import os
import shutil
import re
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw


def run(*args):
    return subprocess.run(args, capture_output=True, check=True, text=True, timeout=120).stdout


def metrics(first, second, text_mask):
    delta = np.abs(first - second)
    return dict(mae=round(float(delta.mean()), 3),
                textMae=round(float(delta[text_mask].mean()), 3) if text_mask.any() else None,
                changedPct=round(float((delta.max(axis=2) > 40).mean() * 100), 2))


def lost_ink(first, second, boxes):
    # Also catch blank/tofu output when PDF extraction still returns correct Unicode.
    suspicious = []
    for x, y, width, height in boxes:
        left, top = max(0, int(x)), max(0, int(y))
        if width < 12 or height < 10:
            continue
        def ink(img):
            region = img[top:int(y+height+1), left:int(x+width+1)]
            if not region.size:
                return 0
            background = np.median(region.reshape(-1, 3), axis=0)
            return int((np.abs(region - background).max(axis=2) > 55).sum())
        before, after = ink(first), ink(second)
        if before > 60 and after < before * 0.30:
            suspicious.append([left, top, round(width), round(height)])
    return suspicious


def tokens(text):
    # Only a review signal. PDF extraction may split text or omit rasterized labels.
    return Counter(re.findall(r'[+-]?\d+(?:[,.]\d+)*%?|[\u3400-\u9fff]',
                              text.replace('−', '-').replace('％', '%')))


def compare(directory):
    manifest = json.loads((directory / 'manifest.json').read_text())
    result = dict(chrome=manifest['chrome'], preserveFonts=manifest.get('preserveFonts', False), renderer=run('soffice', '--version').strip(), pages=[])
    with tempfile.TemporaryDirectory() as tmp:
        fonts = Path(tmp) / 'user' / 'fonts'
        fonts.mkdir(parents=True)
        for filename in os.environ.get('PPT_QA_FONTS', '').split(os.pathsep):
            if filename:
                shutil.copy(filename, fonts)
        result['profileFonts'] = sorted(f.name for f in fonts.iterdir())
        run('soffice', '-env:UserInstallation=' + Path(tmp).as_uri(), '--headless',
            '--convert-to', 'pdf', '--outdir', tmp, directory / 'deck.pptx')
        pdf = Path(tmp) / 'deck.pdf'
        result['pdfFonts'] = run('pdffonts', pdf).splitlines()[2:]
        run('pdftoppm', '-scale-to-x', '1280', '-scale-to-y', '720', '-png', pdf, Path(tmp) / 'out')
        pages = sorted(Path(tmp).glob('out-*.png'), key=lambda p: int(p.stem.split('-')[-1]))
        if len(pages) != len(manifest['slides']):
            raise ValueError('Rendered page count mismatch')
        for i, (path, ref) in enumerate(zip(pages, manifest['slides']), 1):
            path.replace(directory / f'D{i}.png')
            images = {k: Image.open(directory / f'{k}{i}.png').convert('RGB') for k in 'ABCD'}
            if any(img.size != (1280, 720) for img in images.values()):
                raise ValueError(f'Invalid canvas on page {i}')
            arrays = {k: np.asarray(img, dtype=np.int16) for k, img in images.items()}
            mask = Image.new('1', (1280, 720))
            for x, y, w, h in ref['boxes']:
                ImageDraw.Draw(mask).rectangle((x, y, x+w, y+h), fill=1)
            row = {pair: metrics(arrays[pair[0]], arrays[pair[1]], np.asarray(mask))
                   for pair in ['AB', 'BC', 'CD', 'AD']}
            text = run('pdftotext', '-f', str(i), '-l', str(i), pdf, '-')
            missing = tokens(ref['text']) - tokens(text)
            row.update(page=i, missingTokens=dict(missing),
                       lowInkBoxes=lost_ink(arrays['A'], arrays['D'], ref['boxes']))
            result['pages'].append(row)
            diff = np.abs(arrays['A'] - arrays['D'])
            Image.fromarray(np.minimum(diff * 2, 255).astype('uint8')).save(directory / f'diff{i}.png')
    result['meanMae'] = {pair: round(float(np.mean([p[pair]['mae'] for p in result['pages']])), 3)
                         for pair in ['AB', 'BC', 'CD', 'AD']}
    (directory / 'fidelity.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
    rows = []
    for item in result['pages']:
        i = item['page']
        imgs = ''.join(f'<a href="{k}{i}.png"><img src="{k}{i}.png"></a>' for k in ['A','B','C','D','diff'])
        scores = ' · '.join(f"{k} {item[k]['mae']}" for k in ['AB','BC','CD','AD'])
        rows.append(f'<h3>{i:02}　{scores}　文字区域 AD {item["AD"]["textMae"]}　待查字符或数字 {sum(item["missingTokens"].values())}　疑似缺字区域 {len(item["lowInkBoxes"])}</h3><div>{imgs}</div>')
    (directory / 'index.html').write_text('<!doctype html><meta charset="utf-8"><title>PPTX 比对</title>'
        '<style>body{font:14px sans-serif;background:#f4f5f7;margin:2%}div{display:grid;grid-template-columns:repeat(5,1fr);gap:6px}img{width:100%}header{position:sticky;top:0;background:white;padding:12px}</style>'
        '<h1>演示稿导出比对</h1><p>平均绝对像素误差 MAE，范围 0–255，越低越接近。PDF 文字提取仅供排查。点图查看原图。</p>'
        '<header><div><b>A 演示态</b><b>B 归一化</b><b>C 转换副本</b><b>D LibreOffice</b><b>A 与 D 差异 ×2</b></div></header>' + ''.join(rows))
    print(result['renderer'], result['meanMae'], 'Review pages:', [p['page'] for p in result['pages'] if p['missingTokens'] or p['lowInkBoxes']])


if __name__ == '__main__':
    compare(Path(sys.argv[1]).resolve())
