# C1 文件、多模态输入与按需读取

> **定位**：规范用户上传文件/图片的校验、COS 存储、异步解析、视觉输入、长文本粘贴外置，以及模型通过 `read_file`（三 scope）与 `search_file` 按需读取文件与 `tool_result` 外置内容。不支持扫描件 OCR、音视频转写或加密压缩包。

## 1. 架构与核心链路

```text
Web / Native Mobile (选择 / 拖拽 / 图片粘贴 / 长文本粘贴转 TXT)
  └─> POST /api/agent/sessions/:sessionId/files → FileStorage (本地 / COS originalKey)
        └─> FileProcessingService (后台异步解析 + Section 索引 s-{startLine}-{ordinal} + normalizedKey)
              ├─ 图片 (png/jpeg/webp, 最多 4 张) → Model Adapter 视觉输入 (supportsVision)
              └─ 文档 (txt/md/csv/json/pdf/docx/xlsx/pptx/html) → Context 仅放 file_ref
                    ├─ 小文件 (<= 4_000 code points) → read_file(scope="file") 一次返回全文
                    ├─ 大文件 → read_file(scope="file") 返回 outline → 再按 section / lines 分块读
                    └─ 点查 / spill 回读 → search_file(fileId, query) → 配合 read_file(section|lines)
```

- **核心模块**：`apps/api/src/files/{files.controller,files.service,file-processing.service,html-upload.normalizer}.ts`、`apps/api/src/file-storage/`、`apps/api/src/tools/{file-read,file-search}.tool.ts`。

## 2. 关键契约与硬参数

| 项 / 常量 | 现网值 / 契约 | 说明 |
| --- | --- | --- |
| **支持格式** | 图片：`png`, `jpeg/jpg`, `webp`<br>文档：`txt`, `md`, `csv`, `json`, `pdf`, `docx`, `xlsx`, `pptx`, `html` | `docx/xlsx/pptx` 走 `OfficeParser`；`html` 走 `html-upload.normalizer`（`c1-read-v2-html`）提取正文 |
| **文件状态机** | `selected → uploading → processing → ready \| failed \| rejected` | 校验 MIME 与文件签名；Session 删除级联清理 COS |
| **`read_file` 三 scope** | `'file' \| 'section' \| 'lines'` | `read_file_lines` 已下线为模型工具名（仅 Registry 别名兼容历史） |
| **读取限额** | `fileReadSmallMaxCodePoints = 4_000`<br>`fileReadLinesMax = 150`<br>`fileReadResultMaxCharacters = 24_000` | `lines` 为 `1-based inclusive`；`packages/agent-protocol/src/common/constants.ts` |
| **不静默 spill 原则** | 同轮超限报错；历史折叠**免折叠** | 同轮超限返回 `FILE_READ_RESULT_TOO_LARGE` / `FILE_SEARCH_RESULT_TOO_LARGE`；CE 128k 折叠豁免 file-tool |

## 3. 关键工程取舍与边界坑点

1. **无标题 DOCX 允许 `lines` 分块通读**：无 `#` 标题的 docx 若强按段落切 section 会产生上百碎段，允许模型直接 `read_file(scope="lines")` 分块读满；`search_file` 在超长日志与 Fetch spill 回读时仍不可替代。
2. **不可信边界**：外部文件正文与用户指令严格分离，不改变系统指令与工具权限。

## 4. 演进链路（来时路，简述）

| 阶段 | 之前做法 → 遇到问题 | 现网改法 → 效果 |
| --- | --- | --- |
| **按需读取与免折叠** | `read_file_lines` 50 行硬翻页；CE 折叠把历史 `read_file` 指针化导致反复重读 | 升级三 scope `read_file`（`150` 行）+ Section 索引 + CE P0.5 免折叠，读稿轮次大幅下降 |
| **格式与移动端对齐** | 无 Office/HTML 归一化（HTML 噪声极大）；移动端缺长粘贴外置 | 补齐 `docx/xlsx/pptx`、`c1-read-v2-html` 正文提取与三端 `long-paste txt`（`2ca9f30`） |

## 5. 测试入口

- `apps/api/test/unit/files/`、`apps/api/test/unit/tools/{file-read,file-search}.tool.spec.ts`、`apps/api/test/integration/app.integration.spec.ts`。
