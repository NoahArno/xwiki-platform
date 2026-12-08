# XWiki 内嵌 AI 能力 —— 设计与决策

> 日期：2026-11-24（v2，经独立评审修订）　｜　分支：`noah`（xwiki-platform 18.1.0）
> 前置调研：`docs/2026-11-16-xwiki-ai-research.md`
> 本文回答三件事：中文检索地基怎么修、两个入口（浮窗问答 / MCP）怎么搭、为什么不用官方全家桶。

**v2 修订说明**：v1 有两处技术判断错误（schema 改错文件、重建方式错误）和一处不可行（token 存 XClass 页面会有提权面），已按源码核实后重写 D1/D4/D5/D6/D8。详见 §9。

---

## 1. 目标与非目标

### 目标

1. **全公司问答**：同事在 XWiki 页面右下角点开浮窗，用中文直接问，答案带原文引用链接。
2. **AI Coding 知识底座**：通过 MCP 把 wiki 暴露给公司已有的 AI 问答助手 / IDE Agent，能搜到"业务逻辑、业务名称"。
3. **权限不旁路**：任何回答只能基于提问者本人有权查看的内容；MCP 的写操作同样受其本人权限约束。
4. **模型可配**：管理员在后台填 base_url / key / 模型名即可换模型，不改代码、不重启。

### 非目标（第一期明确不做）

- **不做**编辑器内联补全（Copilot 式 ghost text）。官方扩展也没有这个能力。
- **不做** AI 作为实时协同编辑参与者（不碰 Yjs/CRDT 通道）。协同写作走"AI 出 diff → 人点采纳"。
- **不做**跨 wiki 联邦检索。
- **不做** chunk 级独立索引（一期用"查询期切段"，见 D2）。

---

## 2. 约束（已确认）

| 项 | 现状 | 对设计的影响 |
|---|---|---|
| 部署 | 内网，机器不能访问外网 | 模型只能走公司内部网关 |
| 模型 | 公司自建，OpenAI 兼容 API + key | 只实现一种协议，不需要 provider 适配层 |
| 登录 | OA（DOAP）SSO，无本地密码 | 无法复用官方 MCP 的 OIDC 链路，必须自研凭据 |
| 版本 | 18.1.0，深度二开（`noah` 分支） | 可改平台代码；新增逻辑尽量收进独立模块 |
| 内容 | 几万页 | 单机索引足够 |
| 日活 | < 60 | 峰值并发个位数，单实例即可 |
| Solr | 嵌入式，配置在 `data/store/solr/`，**索引数据在 `data/cache/solr/`** | 两处目录含义不同，重建时必须区分（见 D1） |

---

## 3. 实测事实（不是推测）

### 3.1 中文分词：确认单字切分

当前本地实例（`data/store/solr/search_9/conf/managed-schema.xml`）：

```
<field name="doccontent_" type="text_general"/>   # 行 527
<field name="title_"     type="text_general"/>   # 行 556
<fieldType name="text_general"> <tokenizer name="standard"/> ...  # 行 284
```

用该实例自带的 Lucene 9.12.3 jar 实跑分词：

```
输入：外包人员入场流程
StandardAnalyzer      -> [外][包][人][员][入][场][流][程]     ← 现状
SmartChineseAnalyzer  -> [外][包][人员][入场][流程]
```

**结论**：所有中文正文检索都是单字级 BM25，精度极低；`title_` 同样。这既影响站内搜索，也是 AI 问答召回的天花板。

依赖已就位：`lucene-analysis-common`（含 CJKBigram）、`lucene-analysis-smartcn` 均在 `WEB-INF/lib`，**不需要新增依赖**。

### 3.2 官方扩展的硬约束

| 事实 | 影响 |
|---|---|
| 官方 MCP **强依赖 XWiki OIDC Provider + Token authenticator** | 与"OA 只给签名串、无本地密码"不兼容 |
| 官方 MCP 签发的 token **不过期** | 企业生命周期管理缺失 |
| 官方 RAG **默认不继承页面 ACL**，需显式配 `xwiki` rights-check，且为**检索后过滤** | 配错即越权；无权内容仍进入服务端上下文 |
| 向量维度**硬编码 1024** | 非 1024 维模型静默降质，换模型必须重建 |
| 官方 chat 是"对话 + 插入"，无内联写作 | 与"协同写文档"预期有差距 |
| 整体 BETA、多模块版本混装易冲突、无可观测性 | 在深度二开 fork 上风险偏高 |

---

## 4. 核心决策

### D1　中文检索地基：改静态 configset + 提升 core 主版本触发重建

**关键事实（v1 在这里搞错了）**

- search core 的 schema **不是** Java 生成的，而是 `xwiki-platform-search-solr-server-core-search/src/main/resources/conf/managed-schema.xml` 这份**静态 configset**，建 core 时整份拷入。
- `AbstractSolrCoreInitializer.addTextGeneralFieldType` 只在 `xversion < 12.10` 的分支执行（`AbstractSolrCoreInitializer:257,332`），对已安装的 18.1 **不生效**，且 search core 走的是 `SearchCoreInitializer` + 迁移链，不是这个基类。
- 是否重建 core 由 `EmbeddedSolr.isSearchCoreValid()` 判定：**用常量 `SEARCH_CORE_MAJOR_VERSION`（`EmbeddedSolr:93`）与已安装 schema 里的 `__cversion` 比较**。只改 configset 不会触发重建。
- 触发后 `recreateSearchCore()`（`EmbeddedSolr:374`）会删掉 **core 配置目录（`data/store/solr/search_9`）** 和 **索引数据目录（`data/cache/solr/search_9`）**，再从 configset 重建，随后全量重索引。
- configset 自己写了约定（`managed-schema.xml:95-97`）：**同时提升 `__cversion` 与 `__cmversion` = 重建 core 与数据；只提升 `__cmversion` = 走 `SearchCoreMigration` 链。**

**决定：CJK Bigram，走"重建 core"路径。**

**落地步骤（4 处改动，缺一不可）**

1. configset `managed-schema.xml` 中 `text_general` 与 `text_generals` 的 analyzer：
   ```
   index: standard → CJKWidth → lowercase → CJKBigram(outputUnigrams=true)
   query: standard → CJKWidth → lowercase → CJKBigram(outputUnigrams=true)
          （query 侧保留原有 synonymGraph）
   ```
   保留原有 `stop`/`lowercase`，否则英文检索行为会退化。
2. 同文件 `__cversion` 行 105：`181000000` → `181100000`；`__cmversion` 行 106 同步提升。
3. `EmbeddedSolr:93` 常量：`SCHEMA_VERSION_18_1_0` → 新常量 `181100000`。
   **这两步必须同步**，否则会出现"每次启动都重建"的循环（常量 > 新 core 的 `__cversion`）。
4. 重启 Tomcat → 自动删 core、重建、全量重索引（预计 10–30 分钟），**无需手工删目录**。

**为什么 bigram 而不是 SmartCN**：RAG 召回优先；bigram 无词典依赖，对"外包人员入场""DOAP"这类自造词无 OOV；行为可预测。

**`outputUnigrams=true` 是必须的**：CJKBigram 默认只输出 bigram，单字查询（"表"、"入"）会直接查不到。

**验收**：20 条真实中文查询，前 10 条相关性明显优于修复前；单字查询仍可用。

**工作量**：2–3 天（含重建与验收）。不依赖 AI，可独立先上线。

---

### D2　检索架构：文档级 BMF25 + 查询期切段，向量留二期

**v1 的错误**：当前索引里**只有文档级 `doccontent_`，没有 chunk 级索引**（`managed-schema.xml:237`），"BM25 取 top 200 chunk"做不出来。

**一期做法（不需要新建索引）**

```
Solr 召回 top 50 篇（复用 SolrKeywordSearchSource 的查询构造）
  → 对每篇取渲染正文 + 高亮片段
  → 查询期按段落切段（~800 字，按标题/空行断开）
  → 用查询词项命中数给段落打分
  → 每篇保留 2–3 段
  → ACL 过滤（D5）
  → LLM 重排取 8 段
  → 拼 prompt 生成 + 引用
```

查询构造**不要自研**，复用 `SolrKeywordSearchSource`（`type:DOCUMENT`、`space_exact`、`locale`、`hidden`、转义、`limit/offset`），并保留其 `SecureQuery` 过滤。

**二期**：网关若有 `/v1/embeddings`，引入独立 chunk core（`ai_chunks`）做混合检索；`Retriever` 已抽成接口，上层不改。

---

### D3　复用官方扩展 vs 自研内核

| 方案 | 优点 | 缺点 |
|---|---|---|
| A. 官方全家桶 | 现成、功能全 | MCP 绑死 OIDC；RAG 默认不继承 ACL；1024 维锁死；版本冲突；中文无背书 |
| B. 只借官方 chat webjar | 浮窗 UI 免费 | 它绑 collection/embedding，绕不开官方 index |
| C. 自研内核 | 认证、ACL、中文、可观测性全可控 | 自写检索、浮窗、MCP |

**决定：C。** 我们**必须自研的两块**（token、中文分词）恰是官方最难改的两块。工具名沿用官方（`get_document` / `query_documents` / `write_document` …），未来可无痛切换。

---

### D4　认证：PAT，按 id 直接定位，哈希校验

**选项**：① 改全局 `xwiki.authentication.authclass`（攻击面扩到全站，不选）；② 端点内自解析（选）。

**Token 格式**：`xw_pat_<id12>_<secret32b-base64url>`

- `id12`：12 位随机串，**用于直接定位记录，不做全库扫描**。
- 服务端只存 `SHA-256(完整 token)`，不存明文；明文只在创建时返回一次。
- 记录存放：页面 `AI.AccessTokens.<id12>`，挂 `AI.Code.AccessTokenClass` 对象，字段：

| 字段 | 说明 |
|---|---|
| `tokenHash` | SHA-256，定长 64 |
| `userId` | 绑定用户 |
| `name` | 用户可读的备注 |
| `scope` | `read` / `read,write` |
| `spaceWhitelist` | 可空=全部；写入时仍二次校验用户权限 |
| `expiresAt` | 默认 90 天 |
| `revoked` | 布尔 |
| `lastUsedAt` | **异步**批量更新（不每请求写页面，避免版本膨胀与锁竞争） |

**为什么不用"页面全库扫描"**：v1 的 `xw_pat_<32B>` 方案无 id，校验时必须扫描所有 token 页面——O(n) 且每请求都扫。改为 id 嵌在 token 里，`new DocumentReference("xwiki","AI.AccessTokens", id)` 直接取。

**为什么必须特权读**：token 空间 ACL 只给 admin（防篡改 `userId` 提权）。校验时还不知道用户是谁，所以用**受限的特权 Execution** 只读这一页、只做哈希比对，随后立刻关闭；这与"用 admin 跑业务逻辑"不同，作用域被限制在单次查表。

**`lastUsedAt` 异步**：内存队列 + 定时刷盘（60s），只更新变化项。

**Token 的创建/吊销只走我们的 servlet**，页面本身不给用户编辑权（避免用户改对象里的 userId 提权）；UI 上有"我的 Token"列表页（列出本人记录、创建、吊销）。

---

### D5　权限过滤：检索后、进 prompt 前

Solr 索引里没有 ACL 字段，无法在查询语句里过滤。做法：

1. 文档级召回 top 50；
2. 按文档引用去重，`ContextualAuthorizationManager.hasAccess(doc, VIEW)` **实时**校验；
3. 通过者才切段、打分、进 prompt；
4. 记录被过滤条数，便于发现"某空间全员不可见"这类配置错误。

**红线**：未通过校验的内容**绝不进入 prompt**，也不出现在引用列表。

> **身份上下文（v1 的致命疏漏）**：自己 `new XWikiContext` 是没用的——`XWikiContextProvider` 从 `ExecutionContext` 取，取不到就返回 stub；`ContextualAuthorizationManager`、`DefaultDocumentAccessBridge` 看到的都是 stub/guest，导致 ACL 全滤空、写操作必失败。
> 正确做法：`XWikiContextInitializer.initialize(ExecutionContext)` + `declareInExecutionContext(...)`，`setUserReference` 后执行，`finally` 里清理 Execution。

---

### D6　模型配置：XAR 管理页 + `XWiki.ConfigurableClass`

**v1 的错误**：XWiki 没有叫 `Configurable` 的 admin 接口。管理段是**一个挂着 `XWiki.ConfigurableClass` 对象的页面**（参考 `CKEditor/AdminSection.xml`、`XWiki/Mentions/Configuration.xml`）。

**做法**：新增 XAR 页 `AI/Configuration.xml`，含 `XWiki.ConfigurableClass` + `AI.Code.AIConfigClass` 对象：

| 字段 | 说明 |
|---|---|
| `baseUrl` | 如 `http://llm.intra/v1` |
| `apiKey` | 加密存储（见下） |
| `chatModel` / `embeddingModel` | 模型名，embedding 可空 |
| `temperature` / `maxTokens` / `timeoutMs` | 生成参数 |
| `streamEnabled` | 是否走 SSE |
| `enabled` | 启用开关 |

**apiKey 加密（v1 判断有误）**：`xwiki-platform-crypto` 里只有 RSA/X509/证书相关脚本（`CryptoScriptService`、`RSACryptoScriptService`），**没有对称加密**。改用：

- AES-256-GCM，主密钥从 `xwiki.properties` 的 `ai.crypto.masterKey`（或环境变量）读取；
- 主密钥缺失时**拒绝保存** API key，而不是降级明文；
- 密文格式 `v1:<iv>:<ciphertext>`，为将来轮换留版本位；
- 轮换：同时配 `ai.crypto.masterKey.previous`，读时依次尝试，后台任务重加密后清除。

---

### D7　浮窗交互

- UIExtension 注入 `org.xwiki.platform.pageFooter`，全站右下角气泡。
- 面板：输入、流式输出（SSE）、引用卡片（标题 + 链接 + 命中片段）、"插入到当前编辑器"（第一期纯文本）。
- 会话历史服务端存储（按用户隔离），保留 90 天。
- 访客默认不可用；流式断开时服务端必须取消上游请求（`AsyncContext` + 取消钩子），否则会白烧 token。

---

### D8　MCP 端点

**协议层（v1 缺失，独立工程师无法开工）**

| 项 | 约定 |
|---|---|
| 端点 | `POST /xwiki/ai-mcp`（Streamable HTTP），`GET` 用于 SSE 流 |
| 版本 | JSON-RPC 2.0，MCP 协议版本在 `initialize` 协商 |
| 握手 | `initialize` → `notifications/initialized` → `tools/list` → `tools/call` |
| 会话 | `Mcp-Session-Id` 响应头，后续请求回传 |
| 错误 | 标准 `-32600/-32601/-32602/-32603`；业务错误用 `isError:true` + 文本 |
| 实现 | `io.modelcontextprotocol.sdk:mcp-core` + `mcp-json-jackson2` |
| 超时 | 单请求 120s；工具内 LLM 调用 60s |

**工具集（一期 8 个，命名沿用官方）**

| 工具 | 参数要点 |
|---|---|
| `query_documents` | `query`、`space`、`author`、`limit`（默认 10）、`offset` |
| `get_document` | `reference`、`mode`（`rendered`/`source`）、`version` |
| `get_tree` | `space`、`depth` |
| `get_links` | `reference`、`direction`（`in`/`out`） |
| `get_history` | `reference`、`limit`、`diff`（是否返回 diff） |
| `write_document` | `reference`、`content`、`title`、`summary` |
| `edit_document` | `reference`、`content`、`expectedVersion`（乐观锁，版本不符直接失败） |
| `man` | `tool`（可选） |

所有工具在服务端强制以 token 对应用户身份执行；`write` 需 token 带 `write` scope **且**该用户对目标页有 EDIT 权。

---

### D9　AI 协同写文档（第三期）

不做实时协同，做"建议 → 采纳"：选中文本 → 改写/扩写/翻译/续写 → diff 展示（复用 `xwiki-platform-diff`）→ 逐段采纳 → 保存时 comment 前缀 `[AI]`。

---

## 5. 模块与产物清单

沿用仓库现有分层：

| 模块 | 内容 |
|---|---|
| `xwiki-platform-ai-api` | `Retriever`、`ModelGateway`、`AiConfiguration`、`AccessTokenManager` 接口与模型 |
| `xwiki-platform-ai-default` | 实现：`SolrRetriever`、`OpenAiCompatibleGateway`、`DefaultAccessTokenManager`、`AclFilter`；`META-INF/components.txt` 需登记全部组件 |
| `xwiki-platform-ai-ui` | XAR：`AI/Configuration`、`AI/AccessTokens`、`AI/Chat`；UIExtension 定义；翻译键 `AI.Translation` |
| `xwiki-platform-ai-server` | 两个 servlet：`AiChatServlet`（SSE）、`McpServlet`（Streamable HTTP）；需在 `web.xml` 注册并开启 async |

打包方式与现有二开一致（jar 拷 `WEB-INF/lib` + XAR 走扩展仓库）。

---

## 6. 分期与验收

| 期 | 内容 | 工期 | 验收标准 |
|---|---|---|---|
| **P0** | configset 改 bigram + 提升 core 版本 → 自动重建 → 全量重索引 | 2–3 天 | 20 条真实中文查询前 10 条明显改善；单字查询仍可用 |
| **P1** | 问答闭环：召回 + 切段 + ACL + 生成 + SSE + 浮窗 + 引用 | 2 周 | 20 条真实问题可接受率 ≥ 70%；低权限账号问不出无权内容 |
| **P2** | MCP + PAT + 审计 | 1.5 周 | Codex / Claude Code 可连；搜索/读/写跑通；低权限账号无越权 |
| **P3** | 编辑器 AI 助手（diff 采纳） | 1 周 | 选中段落可改写并逐段采纳，历史留痕 |

---

## 7. 风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| 重建 core 期间搜索不可用 | 影响日常 | 低峰期执行；先在本机验证重建流程 |
| 主密钥丢失 | apiKey 无法解密 | 主密钥纳入运维备份清单 |
| 模型上下文太短（< 8k） | 答案质量差 | P1 前确认 `contextSize`；chunk 可配 |
| 无 embedding 服务 | 无语义检索 | 一期不依赖；二期再加 |
| 垃圾内容污染召回 | 答案跑偏 | 索引排除空间白名单（Sandbox/模板/测试） |
| bigram 索引变大 | 磁盘/内存 | 几万页实测；必要时只对 `doccontent_` 启用 |
| 每日 60 人但单次会话很长 | 上游限流 | 网关侧限流 + 服务端并发上限 4 |

---

## 8. 待确认（不阻塞 P0）

1. 网关是否提供 `/v1/embeddings`，模型名与维度？
2. 单请求上下文上限、限流（QPS / 日 token 配额）？
3. 是否支持 SSE 流式？
4. 哪些空间不参与索引（人事/薪酬/法务）？
5. 审计要求：是否留存"谁问了什么"？

---

## 9. v1 → v2 修订记录（评审发现的问题）

| # | v1 的错误 | 核实结果 | v2 处理 |
|---|---|---|---|
| 1 | 改 `AbstractSolrCoreInitializer.addTextGeneralFieldType` | **错**。该分支只在 `xversion<12.10` 执行，search core 的 schema 来自静态 configset | 改 configset XML |
| 2 | 用 `SearchCoreMigration` + `setFieldType(add=false)` 替换类型 | **不必要且不够**。迁移只能改 schema，改不了"重建"；且 `setFieldType(...,Boolean add,...)` 丢掉了 `add` 参数，也无法表达 analyzer | 改走"提升 `__cversion` + 常量"的重建路径 |
| 3 | 删 `data/store/solr/search_9` 目录 | **错**。真实索引在 `data/cache/solr/search_9`；只删配置目录，旧单字倒排还在 | 改为自动 `recreateSearchCore()`，两处同时删 |
| 4 | 自己 `new XWikiContext` 设用户 | **不可行**。`XWikiContextProvider` 从 `ExecutionContext` 取，拿不到返回 stub，ACL 判定为 guest | 改为 `XWikiContextInitializer` + Execution |
| 5 | token 存 XClass 页面、按 token 全库扫描 | **有提权面且 O(n)**。无 id 只能扫全库；页面公开则可被改 `userId` | 改为 `id` 嵌入 token + 直取页面 + 特权只读 + 异步 `lastUsedAt` |
| 6 | "BM25 取 top 200 chunk" | **做不出来**。索引只有文档级字段 | 改为文档级召回 + 查询期切段 |
| 7 | MCP 只给了工具名 | **不够**。缺传输、握手、错误码、超时 | 补协议层约定 |
| 8 | "实现 `Configurable` admin section" | **接口不存在**。应为挂 `XWiki.ConfigurableClass` 的页面 | 改为 XAR 页面方案 |
| 9 | apiKey 用 `xwiki-platform-crypto` 加密 | **该模块只有 RSA/X509**，无对称加密 | 改为 AES-GCM + 外部主密钥 |

**站得住的部分**：3.1 的实测结论、索引无 ACL 字段、检索后 `hasAccess(VIEW)` 过滤、BM25 优先、沿用官方工具命名。
