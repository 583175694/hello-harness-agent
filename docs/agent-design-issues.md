# Agent 设计问题记录

> 每条：**现象 → 证据 → 方案**（无方案则标「待定」）。编号 `#1`–`#14` 固定。

## 速览

| # | 分类 | 问题（一句话） | 方案 |
|:-:|------|----------------|------|
| 1 | 工具面 | 自研 `web_fetch` 被关，Prompt 仍指向它，模型落到第三方 MCP | 已落地 |
| 2 | 工具面 | MCP 直通区是静态切片，与当前任务无关 | 已落地 |
| 3 | 上下文 | 压缩触发线过低，且压缩一次的成本接近收益 | 已落地（160k 触发线 + 20% 净收益护栏） |
| 4 | 上下文 | 前缀不稳定，Prompt 缓存命中率低 | 已落地（128k 按需折叠 + `tools[]` 只增末尾追加 + 估算/记忆稳态） |
| 5 | 调度 | 同批工具串行、无 URL 去重 | 已落地（只读受控并发 cap=4 + 同 Run 只读幂等去重 + 严格保序） |
| 6 | 生命周期 | 每 Run 全量 reconcile MCP，无目录缓存 | 已落地（SWR 目录缓存 + 并发 reconcile + 执行期容错） |
| 7 | 反馈 | 长时无可见进度，靠事后 nudge 补救 | 待定 |
| 8 | 停止 | 停止靠轮数上限，无「证据已够」判据 | 待定 |
| 9 | 记忆 | 每轮先付 embedding，空召回也全价 | 已落地（空库 0ms 短路 + 查询 2.5s 超时 + 60s 熔断兜底） |
| 10 | 信息获取 | 搜索单一主源无兜底；`web_fetch` 不支持 PDF，且误杀跨语种与短正文页 | 部分已落地（`web_fetch` PDF/跨语种/短正文门禁已落地；搜索多源路由待定） |
| 11 | 可信度 | 缺乏证据完整性感知与诚实拒答（Abstention）门禁，未读正文易凭标题编造 | 已落地（`evidenceScope` 枚举信号 + 通用 Abstention 边界规则） |
| 12 | 上下文 | 长会话压缩摘要无结构化槽位、历史写入低水位折叠过薄与多主题 Context Rot | 待定（后续专项） |
| 13 | 产物/PPT | PPT 风格单一，版式与语言组织同质化，需支持风格多样化 | 待定 |
| 14 | 产物/多媒体 | 制作动画能力简陋，需调研并补齐动画生成能力 | 待定 |

---

### #1 · 工具面 — 网页读取链路主动退化

**现象**  
`web_fetch` 被关，Prompt 仍要求用它；实际走第三方 MCP，慢且结果被 8k 上限大幅截断。

**证据**

- `tool-availability.ts:7` → `false`；`web-fetch/` 链路仍完整。
- `chat.constants.ts:6-8` 仍写「直接用 `web_fetch`」。
- 单 Run：5 次第三方 fetch **75.9s（≈60%）**，37KB 返回后再被砍 **≈80%**。

**方案（已落地 · `1f09272`）**

1. **打开 `web_fetch`**：`tool-availability.ts:7` → `true`。
2. **直连链路**：guard → LRU → 直连（`1f09272` 初版 `transportTimeoutMs` **6s**/URL；后续于 `03c3a3f`/`7f1b574` 弃用 Crawlee 改用 Node 原生 `fetch` 并调整为 **10s**/URL + 标准 Chrome UA）→ 既有 `web-fetch/` 管线；单项失败返回稳定 `code` + `detail`（超时、HTTP 错误、类型、正文空、与 query 不相关等）。
3. **JSON 直通**：`allowedContentTypes` 纳入 `application/json`；成功响应仿 `text/plain` 进 normalizer → chunker → ranker；补/改单测（原 JSON fixture 期望成功）。
4. **Prompt**（`chat.constants.ts`）：说明 `web_fetch` 用于公开、可直连的 HTML 与 JSON API；补充原则——需渲染、强风控或直连失败时，可再选 tools 里其它抓取 / 浏览器能力。
5. **编排**：`web_fetch` 之后是否调用 MCP 或其它工具，由模型根据失败信息与当前 tools 描述决定。

**实测基线（2026-11-20）** · 生产 `175.178.23.83` vs 本机，评 #1 收益：

| 目标 | 生产 | 本机 | 备注 |
|------|------|------|------|
| `push2*.eastmoney.com` | 0.15–0.18s / 200 | 0.18–0.46s / 200 | JSON；实现 JSON 直通后可走内置链路 |
| `news.qq.com/rain/...` | 0.06s / 501 | 0.08s / 501 | WAF |
| `api.github.com` | 1.26s / 200 | 0.61s / 200 | |
| `en.wikipedia.org` | 12s 超时 | 2.35s / 200 | 生产境外不通 |

境内 RTT **0.15–0.45s**；75.9s 主要来自模型反复调第三方 MCP（对照 #1 目标）。

---

### #2 · 工具面 — MCP 目录暴露是静态切片

**现象**  
`MCP_DIRECT_CAP=32` 固定直通区按 `serverName` 字母序死切，与任务无关（`Tinyfish` 占满 32，`tushareMcp` 285 个全被延后）；首字前等待长，多轮工具无界累积膨胀（实测 54→62→70 个）。

**证据**

- `deferred_search` 固定切分；`tool-exposure.service.ts:20` 按 **serverName 字母序**，`Tinyfish` 占满 32，`tushareMcp` 285 个全进 deferred。
- 全量 MCP 定义约 **110k token**，cap 不能简单加大。
- 实测预选方案（2026-11-23）：线上算 328 个工具向量导致 `MCP latch` 耗时 **22.43s**；且多轮后工具从 54 飙到 70 个，上下文再次膨胀。

**方案（已落地 · 2026-11-24）**

1. **零冷启动延迟：全量 Deferred + 纯本地内存 BM25 检索**  
   - 除显式白名单（`enabledTools`）外，所有 MCP 工具默认归入 `deferred`，仅内置核心工具进 `tools[]`（首轮仅 ~30 个工具，模型注意力极度集中，Token 节省 85%+）；
   - 依赖 Host 本地内存 BM25 检索（双语 2-gram + Exact Match 强保底），检索耗时仅 **< 5ms**。
2. **能力感知声明（System Capability Hint）**  
   - 在 System Prompt 动态注入紧凑的 MCP 服务能力纲要（Server 级摘要，仅消耗 ~50 token）：  
     `"MCP Services: tushareMcp (financial/stock/index data), Tinyfish (web automation). Use tool_search to discover tools."`
   - 解决通用模型（如 DeepSeek）“不知道系统有哪些生态工具”的认知盲区，精准激发自然语言检索。
3. **精准检索物化与同轮激活（Materialization & Same-Turn Execution）**  
   - 模型通过思考链生成高精度专业检索词（如 `index daily quotes`，比用户模糊 Prompt 精准 10 倍）；
   - `tool_search` 限制默认返回数（`limit: 4~6`，防止单次搜出冗余 Schema）；
   - 同轮多工具调用支持：当批次内 `tool_search` 优先执行并立即写入 `activatedTools`，同轮随后的具体 MCP 调用不被拦截。
4. **执行感知控容与淘汰（防多轮 54→70 膨胀）**  
   - `activatedTools` 设定硬上限（如 `MAX_ACTIVATED = 8`）；
   - **真调用才留存**：上一轮被 `tool_search` 召回但模型未真正调用的工具，在下一轮自动失效移出 `tools[]`；只有真正被执行过的工具才在会话中锁定留存；
   - 暴露工具按 `publicName` 字典序稳定输出，保住 Prompt Cache（防 Issue #4）。

**实测验证（2026-11-24 · `6a3fe10`）**

| 指标 | 改造前（32 静态直通） | 改造后（全量 Deferred） |
|------|----------------------|------------------------|
| 首轮暴露工具数 | 54 个（32 未用 Tinyfish） | **22 个**（0 冗余 MCP） |
| 首轮 `promptTokens` | 21,114 | **6,111**（-71%） |
| 首轮 Cache 命中率 | 24% | **92%** |
| 整次 Run 压缩 / 总耗时 | 1 次 / 64.43s | **0 次 / 20.95s** |

---

### #3 · 上下文 — 压缩策略失效

**现象**  
1M 窗口下 40k 即压；一次压缩 ~7.5s 全模型调用，压完仍贴近触发线。

**证据**

- `model-catalog.ts:37-40`；实测 `43250 → 38101（88%）`，**7.51s**；27 轮长任务（`8fb56298`）第 6 轮 `41069 → 38941（95%）`，耗时 **5.14s**，且当轮缓存命中率直接跌至 **2%**。

**方案（已落地 · 2026-11-24）**

1. **拉高压缩触发线**：`DEEPSEEK_COMPACTION_TRIGGER_TOKENS` 由 `40_000` 调整至 **`160_000`**（约占 566k 输入预算的 28%），避免常规 20–30 轮长任务在远未接近预算时过早压缩。
2. **净收益护栏**：`ContextEngineeringService.compileRound()` 压缩完成后校验净缩减比例；若未超 `promptBudget` 且净缩减不足 **20%**，放弃本次压缩并保留原前缀，防止花 5 秒仅省几个百分点还击穿缓存。

---

### #4 · 上下文 — 前缀不稳定，缓存被击穿

**现象**  
压缩、记忆块位置、随机 fileId、指针不落库、全量 reasoning 回放等导致前缀漂移。

**证据**

- `context-engineering.service.ts:38,117,232,813,1018`、`activated-tool-pool.ts`、`tool-exposure.service.ts:69`、`model-transcript-integrity.ts:14`。
- 27 轮长任务实测（`8fb56298`）：整体命中率仅 **43%**（`280,832 / 659,645`），而前缀稳定轮（R22/R24/R27）命中率高达 **97%–99%**；主要击穿点为每轮无条件折叠旧工具结果、`tools[]` 跨轮淘汰与中间插入、记忆块头部漂移及 `reasoning_content` 漏估（估算 24.7k vs 实际 39.1k）。

**方案（已落地 · 路线 A · 2026-11-24）**

1. **旧工具结果按需折叠（取代每轮强制改历史）**  
   - `compileRound` 不再在每轮无条件调用 `collapseOldToolResults(messages, sessionId, 3)`；仅当 `estimatedInputTokens >= 128_000`（压缩线 160k 的 80%）时才对历史旧工具结果执行折叠外置；
   - 常规长任务（含收尾 HTML 生成与导出）全程保持历史消息不可变，既保住 **90%+ KV-Cache 命中**，又省掉每轮 200ms–2.4s 的外置落盘开销。
2. **稳住 `tools[]` 前缀（只增不减 + 末尾追加）**  
   - 单 Run 内 `ActivatedToolPool` 改为**只增不减**（取消跨轮未调用淘汰，硬上限调为 **`12`**，总暴露工具恒定 $\le 34$）；
   - `buildMcpDefinitions` 对 Direct 工具保持字典序，新激活的 MCP 工具**按激活先后顺序追加到数组末尾**（不再插在中间破坏 `tools[]` 前半段缓存），同时保留原生 Function Call 的 100% 参数 Schema 准确率。
3. **补齐 `reasoning` 估算与记忆块稳态**  
   - `toTokenizerMessage` 将带 `toolCalls` 的 `assistant.reasoning` 纳入 token 估算，实测误差收敛至 `< 3%`（76.2k vs 78.2k）；
   - Run 内记忆检索结果在首轮冻结（仅 query 变更如 steer 时重查），消除跨轮召回波动导致的 `messages[1]` 前缀漂移与重复 embedding 延迟。

**实测验证（2026-11-24 · `066b2177`）**

| 指标 | 优化前（`8fb56298`, 27 轮） | 优化后（`066b2177`, 12 轮） |
|------|----------------------------|----------------------------|
| 整体 Prompt 缓存命中率 | 43%（280k / 659k） | **74%**（430k / 580k，稳态轮 88%–99%） |
| 过早压缩次数 | 1 次（R6 41k，耗时 5.14s，命中跌至 2%） | **0 次**（触发线 160k） |
| Token 估算误差 | ~14k（漏算 reasoning） | **2.5%**（76.2k vs 78.2k） |
| 记忆检索次数 | 每轮重查 | **1 次/Run**（594ms，占比 0%） |

---

### #5 · 调度 — 工具串行且无去重

**现象**  
工具批逐个 `await`；重复 URL 重复付费。

**证据**

- `agent-runtime.service.ts:1109` 起串行。

**方案（已落地 · 2026-11-24）**

1. **同批只读受控并发（`TOOL_BATCH_MAX_CONCURRENCY = 4`）**：`tool-batch-scheduler.ts` 对免审批只读工具（`web_search`、`web_fetch`、`read_file`、`read_file_lines`、`search_file`、`get_current_time`、`job_list` 及 `auto_execute` MCP 工具）按连续分段并发执行；`tool_search` 维持先行激活，写/副作用/审批类工具维持串行。
2. **严格保序**：复用 `PendingToolResult` 与 `emitPendingToolEventsInCallOrder` / `sortPendingToolResultsByCallOrder`，前端思维链、Workbench 步骤与喂给模型的 `messages[]` 严格保持模型原始声明顺序。
3. **同 Run 只读幂等去重**：对非时间敏感的只读工具按 `hashCanonical(toolName, toolInput)` 维护 Run 级缓存（含同批 in-flight 复用），重复查询直接复用成功结果；失败/取消结果不缓存以保留重试能力。
4. **批耗时口径校准**：工具批次耗时按真实墙钟耗时记录，避免并发时重复累加。

---

### #6 · 生命周期 — MCP 每 Run 全量 reconcile

**现象**  
每 Run 串行 `listTools`，无目录缓存。

**证据**

- `mcp-run-latch.service.ts:31`；`mcp-connection.manager.ts:142,182,401` → 实测日志 **4.50s–6.56s**（其中 `Tinyfish` 单次 `listTools` 占 4–5s，且多 Server 串行执行、每次重算全量 token 估算耗时 ~400ms）。

**方案（已落地 · 2026-11-24）**

1. **Run Latch 默认走 SWR 目录缓存 + 配置指纹校验**  
   - `reconcile(userId, { force?: boolean })` 对比 DB 启用配置指纹（`configFingerprint`：含启用 server 列表、url、enabled/disabledTools、`updatedAt`）。
   - **指纹未变 + 已连上 + 在 TTL 内（如 5 分钟）**：直接跳过 `listTools`，**0ms 返回现有内存快照**（连同 `estimatedTokens` 一并按 generation 缓存，省掉 ~400ms 重算）。
   - **指纹未变但 TTL 过期（SWR）**：本次 Run 仍直接用旧快照秒开，同时触发**后台异步刷新**（single-flight 去重，防止并发 Run 重复刷），刷完后原子替换 `PublishedCatalog` 供下一次 Run 使用。
   - **首次冷启动 / 配置指纹变更 / Settings 保存 / `mcp_add_server`**：走 `force: true` 同步刷新，保证配置修改即时生效。
2. **多 Server 并发拉取（`Promise.all`）**  
   - 真正需要 reconcile 时，各 Server 并发连接与 `listTools`，冷启动耗时从「总和」降到「最慢单个 Server」。
3. **执行期容错保底**  
   - 若缓存期间远端 MCP 重启导致工具调用报连接异常，执行层触发单 Server 重连并标记该用户缓存失效，下一次自动刷新。

**实测验证（2026-11-24）**

| 指标 | 优化前（每 Run 串行 reconcile） | 冷启动（`cache=sync` 并发） | 热 Run（`cache=hit`） |
|------|--------------------------------|---------------------------|-----------------------|
| MCP latch 耗时 | 6.56s | 5.10s（Tinyfish 4.64s ∥ tushare 1.01s） | **45ms（提速 145 倍）** |
| Run 启动到模型循环 | 6.63s | 5.20s | **96ms** |
| 全量 Token 估算 | 437ms | 437ms | **0ms（命中缓存）** |
| 首轮 Reasoning / Cache 命中 | 1.08s / 24% | 887ms / 95% | **710ms / 97%** |

---

### #7 · 反馈 — 长时黑屏

**现象**  
正文首见 **117.58s**；nudge 在第 10 轮才插。

**证据**

- 首条推理 **4.15s**；`runtime-policy.ts:26` `deliveryNudgeAfterRounds: 10`。

**方案**  
待定。

---

### #8 · 停止 — 仅靠轮数上限

**现象**  
40 轮调查 / `agentToolMaxCalls=40`，无证据饱和判据。

**证据**

- 各 runtime 常量，无饱和度检测。

**方案**  
待定。

---

### #9 · 记忆 — 先 embedding 后筛选

**现象**  
每轮远程 embedding ~500ms，召回 0 仍全价。

**证据**

- `agent-runtime.service.ts:302`、`memory.retriever.service.ts:53`、`memory.constants.ts:17`；日志召回 **0** 张；实测 `565ec01b` 在未启 embedding 服务时首轮硬卡 **30.02s**（占总耗时 16%，首字延迟拖至 31.46s）。

**方案（已落地 · 极简兜底 · 2026-11-24）**

暂不改动记忆核心业务逻辑（留待后续重构），仅在检索入口加三层轻量化兜底：
1. **空库 0ms 短路**：`MemoryRetrieverService.retrieve` 先查 `repository.countActive(userId)`，为 0 时直接返回空结果，不发起远程 embedding。
2. **读写超时分离**：`MemoryEmbeddingService.embedQuery` 使用独立紧超时 `queryEmbeddingTimeoutMs = 2_500ms`（后台写入 `embedDocument` 保持 `30_000ms`），杜绝单次检索卡死首字 30 秒。
3. **查询轻量熔断**：`embedQuery` 连续失败 **2 次**后开启 **60s 冷却熔断**（冷却期内 0ms 快速降级为空召回，60s 后自动半开探测恢复）。（叠加 `#4` 中已落地的 Run 级记忆冻结，同 Run 内不再每轮重复检索。）

---

### #10 · 信息获取 — 搜索单一主源，`web_fetch` 缺失 PDF 且误杀跨语种/短正文

**现象**  
跨语种、专业或 PDF 类公开资料召回率明显落后于竞品；部分可访问网页在抓取管线内被静默丢弃。

**证据**

- `search.service.ts:28-34`：仅路由单一主供应商（`bocha` / `serp` 二选一），无多源路由或 fallback；`web-search.tool.ts:11-44` 仅单 `query` 参数。
- `web-fetch.constants.ts:32-37`、`crawlee-web-content.fetcher.ts:157-167`：`allowedContentTypes` 不含 `application/pdf`，正式文档 PDF 直接报 `fetchUnsupportedContentType`。
- `passage.ranker.ts:42-54`、`web-fetch.service.ts:139-147`：字符 2/3-gram overlap 在跨语种 query 下归零，直接触发 `fetchContentNotRelevant` 丢弃整页。
- `document-quality.gate.ts:8-35`：正文 `< 1000` 字且页头含登录/订阅词样即判 `fetchAccessBlocked`，误伤短公告/短文档/摘要页；`web-fetch.constants.ts:10` 单页超时 6s，`crawlee-web-content.fetcher.ts:117` 自定义 UA 易触发 WAF，且生产机境外不通（见 `#1` 实测）。

**方案（部分已落地 · 2026-11-25 · `feature/retrieval-grounding`）**

1. **在线 PDF 解析（已落地）**：`web-fetch.constants.ts` 放开 `application/pdf`（红线 `maxPdfResponseBytes=10MB`、`maxPdfPages=60`、`pdfParseTimeoutMs=15s`，`processingVersion` 升至 `markdown-v3`）；`crawlee-web-content.fetcher.ts` 校验 `%PDF-` 魔数（兼容 `.pdf` 的 `application/octet-stream`）并透传 `rawBuffer`；新增 `pdf-content.extractor.ts` 复用 `pdf-parse` 以进程内串行队列（并发度 1）分页提取、超页/超字截断并保留 `truncated: true`。
2. **跨语种与混合词元排序（已落地）**：`passage.ranker.ts` 补充拉丁词元/数字匹配，并新增 `rankForFetch` 对跨语种零命中降级返回最多 3 段低权重 `fallback_excerpt`（`score=0.001`），`batch-passage.budgeter.ts` 首轮按得分降序分配配额保护命中文档预算；`packages/agent-protocol/src/web-fetch/contracts.ts` 新增向后兼容可选字段 `passageSelection`。
3. **短正文门禁校准（已落地）**：`document-quality.gate.ts` 收敛为强阻断词 `STRONG_ACCESS_PATTERN`，`<500` 字拦截，`500–1000` 字区间结合标题特征与有效长行（`≥40` 字 `<3` 行）二次判据，避免误杀合法短摘要/公告页。
4. **搜索多源路由与垂类数据源（待定）**：`search.service.ts` 多源路由/Fallback 暂缓；垂类数据源统一走外接 MCP + `tool_search` 解耦。

**实测验证（2026-11-25）**

| Run | 目标 | 结果 |
|---|---|---|
| `a24c3e63` | `https://arxiv.org/pdf/1706.03762` | 首次 `2.54s` 提取 `11,679 字 / 6 段`；后续 4 次定向精读全命中缓存（`网络请求=0`，耗时 `23–54ms`） |
| `210ecde4` | `https://arxiv.org/abs/1706.03762` | `331ms` 提取 `2,639 字 / 5 段`，未被短正文门禁误杀 |

---

### #11 · 可信度 — 缺乏证据完整性感知与诚实拒答机制

**现象**  
搜索返回空命中或仅残缺摘要、未读到目标正文时，模型仍按标题/片段补全具体内容；面对“是否存在/有无先例”类否定判断时，未声明检索边界即草率下结论。

**证据**

- `chat.constants.ts:14-16`：仅约束“联网失败时说明证据限制”，未覆盖“工具执行成功但未获取目标对象正文”的盲区。
- `search.constants.ts:14`：`web_search` 仅返回 ≤800 字 snippet，工具输出协议未携带证据完整度标识（如 `snippet_only` / `no_exact_match`），且 Runtime 收尾无引用/证据落地校验。

**方案（已落地 · 2026-11-25 · `feature/retrieval-grounding`）**

1. **纯客观证据枚举信号**：`agent-runtime.service.ts` 新增 `deriveEvidenceScope`，在 `serializeToolSuccess` 为 `web_search`（`empty` / `snippets_only`）与 `web_fetch`（`unavailable` / `partial_excerpts` / `matched_passages`）注入顶层 `evidenceScope` 枚举，不向不可信工具数据混入自然语言指令，且零破坏前端/DB 契约。
2. **克制的通用 Abstention 规则**：`chat.constants.ts`、`web-search.tool.ts`、`web-fetch.tool.ts` 明确证据边界——多条摘要已确认简单事实时直接作答防过度拒答；总结特定文档/页面/报告细节未读正文时如实说明证据不足，严禁凭标题推断（说明缺失后可另行标注推测）；否定性存在判断须声明检索范围。

**实测验证（2026-11-25）**

- **Run `a24c3e63`**：模型在仅拿到 PDF 首尾章节后，主动基于缓存定向补查中间章节与 Table 2 原文，未凭记忆补全。
- **Run `210ecde4`**：同会话上文刚读完完整 PDF 的前提下，针对 `arxiv.org/abs/1706.03762` 仍严格忠实于当前页面原文，首句明确指出 abs 页无 attention 机制实质说明且未串台脑补。

---

### #12 · 上下文 — 长会话压缩摘要失真、写入低水位折叠与多主题 Context Rot

**现象**  
多轮长对话或用户发散追问后，容易遗忘前文关键约束/实体、产生幻觉，或在后续生成正文时丢失前文关键点。

**证据**

- 已缓解项：`1e9aa21`（`#3`/`#4`）已将压缩线从 `40k` 提至 `160k`、旧工具结果折叠改为 `128k` 按需触发，常规中短会话过早压缩已显著缓解。
- 未解决项：
  - `context-engineering.service.ts:66,501-525`、`openai-compatible-model.adapter.ts:562`：超过 `160k` 触发压缩时，`COMPACTION_PROMPT` 仍为泛化自由文本摘要且无结构化槽位，压缩关闭 thinking，超长 unit 走首尾硬截断。
  - `context-engineering.service.ts:114-119,727-767`：`collapseHistoricalWriteArguments` 在低水位下仍会无条件折叠较早的 `create_file` / `create_report` 正文（≥2000 字），全局仅保留最近 1 次，模型不主动 `read_file` 时易丢失早期版本细节。
  - `run.repository.ts:481-581`：`loadTranscript` 全量线性拼接会话历史，多主题发散后的废弃分支与旧工具噪音在未触发压缩时同样稀释注意力（Context Rot）；另需结合长程收尾路径（`agent-runtime.service.ts:272,488`）一并核查关键信息保留。

**方案**  
待定（后续 Context Engineering 专项，优先级后置）。方向：深入参考 Codex、Claude Code、Anthropic Context Engineering 等业界实践，在守住 `#4` 缓存命中率的前提下，体系化重做结构化压缩槽位、外置指针元信息与写入折叠阈值策略，以及长会话抗 Context Rot 机制。

---

### #13 · 产物/PPT — PPT 风格多样化

**现象**  
用户反馈生成的 PPT 看起来都是同一个风格（类似之前用 Kimi 做的体验：左上角一个大标题，里面的语言组织和版式都很像），同质化明显。

**证据**

- 2026-12-15 用户反馈（miaowoo 🐱）：生成的 PPT 版式（左上角大标题）与语言组织同质化，观感上都是同一风格。
- 当前首页「PPT 演示」入口虽已初步支持风格选择，但整体风格差异化与排版/表达多样性仍不够明显。

**方案**  
待定（后续需深入打磨 PPT 视觉风格体系、页面版式变化以及不同场景下的内容语言组织策略，避免千篇一律的模板感）。

---

### #14 · 产物/多媒体 — 制作动画

**现象**  
用户期待后续能够支持制作动画，目前相关能力还比较简陋。

**证据**

- 2026-12-15 用户反馈（fater）：希望后续支持制作动画。
- 目前相关能力仍较简陋，尚未系统性建设。

**方案**  
待定（后续调研动画制作的技术路径与产品形态，逐步补齐动画生成能力）。

---

### #15 · 扩展性 — 对话内联组件（BI 图表 / 3D 等）抽象为统一 Slot 插槽机制

**现象**  
当前股票 BI 图表采用“后端旁路清洗 + `[[chart:xxx]]` 占位符 + 前端组件渲染”的三步链路，但协议字段（`market?: MarketSlice`）、后端运行期（`MarketRecap`）和前端入口（`conversation.tsx` 中特判 `marketTools`）均与股票场景直接耦合。后续若扩展其他内联可视化组件（如通用图表、3D 视图、地图、交互看板），每新增一类都要修改协议与主流程。

**证据**

- `packages/agent-protocol/src/tools/external-tool.contracts.ts` 与 `packages/agent-protocol/src/index.ts`：硬编码 `market: marketSliceSchema.optional()`。
- `apps/api/src/agent-runtime/agent-runtime.service.ts`：直接实例化并调用 `MarketRecap`。
- `apps/web/src/features/agent/components/conversation.tsx`：按 `marketTools` 分支切换 `<MarketAnswer />`。

**方案**  
待定（建议在接入第 2 类内联可视化组件时统一抽象）：借鉴 **Slot（插槽）** 机制解耦主流程与具体组件：
1. **协议层**：工具结果与消息块统一扩展为通用 `slots?: Array<{ id, type, title, payload }>`，占位符统一为 `[[slot:<id>]]`；流式解析器只负责防闪烁、跳过代码块与纯文本降级。
2. **后端插件化**：将 `MarketRecap` 抽象为可注册的 `SlotProjector` 插件，Runtime 统一调度，新增可视化能力只需注册新插件。
3. **前端注册表**：`conversation.tsx` 统一走插槽渲染逻辑，按 `slot.type` 从组件注册表查表渲染，未命中或校验失败时安全降级。
