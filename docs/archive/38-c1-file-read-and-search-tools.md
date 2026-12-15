# C1 文件按需读取与搜索（`read_file` / `search_file`）

> **定位**：规范用户上传文件与 `tool_result` 外置文件的按需读取（`read_file` 三 scope + `search_file`）、Section 索引与 Context Engineering 不静默外置边界。

## 1. 架构与核心链路

```text
文件上传 / create_file / Fetch spill (origin = tool_result)
  └─> FileProcessingService：生成 normalized 正文 + Section 索引 (s-{startLine}-{ordinal})
        └─> 模型通过 file_ref 获取元数据
              ├─ 小文件 (<= 4_000 code points) → read_file(scope="file") 一次返回全文
              ├─ 大文件 → read_file(scope="file") 返回 outline/sections → 再按 section 或 lines 分块读
              └─ 点查定位 → search_file(fileId, query) → 配合 read_file(scope="section"|"lines")
```

- **核心模块**：`apps/api/src/tools/{file-read,file-search}.tool.ts`、`packages/agent-protocol/src/common/constants.ts`。

## 2. 关键契约与硬参数

| 常量 / 规则 | 现网值 | 说明 |
| --- | --- | --- |
| `read_file` 三 scope | `'file' \| 'section' \| 'lines'` | `read_file_lines` 已下线为模型工具名，仅 Registry 别名兼容历史 transcript |
| `fileReadSmallMaxCodePoints` | **`4_000`** | 小文件阈值（Unicode code points）；`scope="file"` 直接给全文 |
| `fileReadLinesMax` | **`150`** | `scope="lines"` 单次最大行数（`1-based inclusive`） |
| `fileReadResultMaxCharacters` | **`24_000`** | 单次返回字符上限 |
| HTML 上传归一化 | `html-upload.normalizer.ts` (`c1-read-v2-html`) | 提取可读正文转 Markdown，剥离脚本/样式噪声 |
| **不静默 spill 原则** | 同轮超限报错；历史折叠**免折叠** | `read_file` / `search_file` 超限返回 `FILE_READ_RESULT_TOO_LARGE` / `FILE_SEARCH_RESULT_TOO_LARGE`；CE 128k 折叠豁免 file-tool（保留 inline） |

## 3. 关键工程取舍与边界坑点

1. **无标题 DOCX 允许 `lines` 分块通读**：无 `#` 标题的 docx 若强按段落切 section 会产生上百碎段，反而比 `lines` 分块更费轮次；允许模型用 `read_file(scope="lines")` 分块读满。
2. **保留独立 `search_file`**：虽全文审阅可 0 次调用 `search_file`，但在超长日志、点查核对与 Fetch spill 回读时不可替代。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题（证据） | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **P0 / P0.5**<br>2026-09 | `read_file_lines`（cap 50 行）；CE 会把历史 `read_file` 折叠为 stored 指针 | 模型机械从第 1 行翻页；历史折叠后被迫反复回读 `tool_call_*.json` | 统一为三 scope `read_file`（`150` 行）+ Section 索引 + CE P0.5 **豁免 file-tool 折叠** | 读稿轮次大幅下降，消除循环重读 |
| **HTML 归一化**<br>2026-11 | 上传 `.html` 直接按原始标签入库 | 充斥 `<div>`/style 噪声，浪费读取额度 | 增加 `html-upload.normalizer.ts`（`c1-read-v2-html`）提取可读正文（`65ce8f5`） | 上传网页附件可干净按需读取 |

## 5. 配置与测试入口

- **单测**：`apps/api/test/unit/tools/{file-read,file-search}.tool.spec.ts`、`apps/api/test/unit/files/html-upload.normalizer.spec.ts`。
