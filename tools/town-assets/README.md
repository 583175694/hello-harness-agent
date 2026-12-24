# 小镇素材生成器

双击打开 `index.html` 即可预览和下载两张 PNG。只需浏览器，离线可用。复制整个目录也可以单独使用。修改绘制代码后刷新页面即可，导出不会自动替换工作台素材。

- `map.js` 在 1120 × 630 画布上绘制地形、树木、建筑和家具。随机种子固定，修改绘制顺序可能改变植被分布。移动门口或建筑时，记得同步检查工作台的 `motion.ts` 路线和 `town.tsx` 点击区域。
- `people.js` 里的 `cast` 设置每个人的发色和衣服颜色。`draw` 按字符矩阵画角色，每个字符对应调色板 `p` 中的一种颜色，点号表示留空。工作台的道具和走动由前端单独绘制，因此导出使用自然站姿。
- `people.png` 为 96 × 192 透明图集，每格 32 × 32。列依次为正面、右侧、背面，左侧由前端水平翻转。行依次为小麦、小悠、阿森、小葵、阿枫、小满。原始角色编号与展示顺序不同，导出时由 `order` 转换。

## 在仓库中校验

从仓库根目录运行 `node tools/town-assets/check.mjs`。仅校验需要工作区已安装的 Playwright 和 Chromium。缺少浏览器时可运行 `pnpm --filter @harness/api exec playwright install chromium`。

校验会比较生成图和 `apps/web/src/features/agent/components/town/` 下同名 PNG 的尺寸、每个像素的 RGBA 值。两项 `count` 都为 0 即一致。有差异时输出首个不同像素的坐标，并以非零状态退出。确认要更新后，将下载的 PNG 复制到该目录，再次校验。
