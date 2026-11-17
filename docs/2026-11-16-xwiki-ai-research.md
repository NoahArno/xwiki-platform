# XWiki AI 能力调研（季度更新 / LLM 扩展 / 社区实践）

> 调研时间：2026-11-16　｜　适用分支：`noah`（xwiki-platform 18.1.0）
> 目的：为「XWiki 作为知识库资产平台，如何做 AI 融合」提供事实基础，供内部汇报与选型使用。

---

## 0. 一页结论

1. **XWiki 官方已经有一条完整的 AI 产品线**，不是 demo：模型接入 → RAG 索引 → 聊天窗/编辑器助手 → MCP Server → 外部应用鉴权，全部开源（LGPL 2.1），代码在 [xwiki-contrib/ai-llm](https://github.com/xwiki-contrib/ai-llm)，JIRA 项目 `LLMAI`。
2. **2026 年的主线是 MCP**，不是"再做一个聊天框"。Q1 出 REST + MCP 雏形，Q2 优化配置与 token 效率，Q3 补齐结构化数据读写，**2026-11-02 MCP Server 1.0.0 发布**（论坛公告语："感谢 beta 期间的所有反馈"）。
3. **产品定位非常克制**：AI 是可选、可自托管、可关闭的；默认只读，写权限要显式打开。这对内网合规场景是加分项。
4. **对我们最现实的价值**：`noah` 分支是 18.1.0，高于最低要求 17.4.0；可以先"装扩展验证"而不是"改代码并入"，冲突面小。
5. **风险集中在部署与数据侧**，不是功能侧：Solr 独立 core、embedding 模型配置、子 wiki/权限范围、中文检索质量。

---

## 1. 2026 年 Q1–Q3 季度更新中的 AI 脉络

官方季度更新不是"AI 专题"，AI 只是其中一节，但三份连起来能看出清晰的产品节奏。

| 季度 | 发布时间 | AI 相关动作 | 其他值得注意的更新 |
|---|---|---|---|
| **Q1 2026** | 2026-04-22 | **LLM 扩展 0.8 发布**：新增 REST API 与 MCP server，允许外部 AI 工具查询 wiki 中已索引的内容。官方原话："仍是早期阶段，主要面向想尝试 AI 集成的高级用户" | 图标升到 Font Awesome 7；BlockNote 改用 UniAst（不再依赖 Markdown 语法）；Live Data 可显示其他 class 的属性；Cloud 升 17.10.4（实时协作可只撤销自己的改动）；Confluence Migrator 试迁移上限 30 → 200 页，新增 `ui-button`/`ui-tabs`/`ui-steps` 转换；Cristal 上 Nextcloud 商店、改用 XWiki REST API 校验权限（需 18.1.0RC1+） |
| **Q2 2026** | 2026-07-16 | **MCP Server 持续打磨**：更容易配置、优化 token 消耗与回答准确性。明确宣布**下一版将去掉对 LLM Application 的依赖**，让用户可以直接用自己惯用的 AI Agent 操作页面与内容；将发布主流 AI Agent 的接入教程。同时公开征集"下一个 AI 功能"的需求访谈 | BlockNote 支持 Yjs 实时协作（实验性）、图片向导、宏编辑向导；评论/批注 UI 改版（可折叠线程）；安全成为重点；Cloud 升 17.10.8；Pro 侧 Confluence Migrator 改进 Group/Calendar/Task 导入与批量迁移，OpenProject 集成 1.1.0 |
| **Q3 2026** | 2026-10-08 | **MCP Server（Beta）三个硬升级**：① 管理员在 wiki 内的设置页即可配置，无需改配置文件；② 新增"渲染版页面"模式，agent 拿到的是读者看到的内容（应对宏多的页面）；③ 可对**页面、对象与类、附件**做读/写/删，能操作 App Within Minutes 等结构化数据；另可读页面历史与反链。再次强调"开源、可自托管、完全可选" | Live Data 编辑模式支持批量改单元格、直接建行；附件上传器改版；导航面板全宽；Docker 镜像支持外部 Solr、可控数据库端口、只读根文件系统、日志默认落在 permanent 目录；Diagram (Pro) 2.0 把图存为页面附件；Confluence Migrator 增加 CSV 备份的实验性支持（因为 Atlassian 要弃用 XML 备份） |

**时间线（把三份报告 + 论坛串起来看）：**

```
2024-10  首个 AI assistant BETA（WAISE 项目，NGI Search 资助），RAG + 聊天 + 按权限过滤
2026-01  论坛开始出现基于 0.7.2 的排障帖
2026-Q1  0.8：REST API + MCP server
2026-Q2  MCP 易用性/成本优化，宣布解耦 LLM Application
2026-Q3  MCP 配置页 + 渲染模式 + 结构化数据读写
2026-10-25  官方博客《Connect AI to your wiki through the XWiki MCP Server》
2026-11-02  MCP Server 扩展 1.0.0 发布（论坛公告，beta 收尾）
```

**读法**：官方把「聊天问答」当入口，把「MCP」当长期架构。也就是说，XWiki 想做的不只是"知识库自带一个 AI 对话框"，而是**让外部 AI Agent 把 wiki 当成可读可写的知识底座**。这对我们后面讲故事很重要。

---

## 2. AI assistant BETA 与 `xwiki-contrib/ai-llm` 扩展

### 2.1 基本盘

| 项 | 内容 |
|---|---|
| 仓库 | `xwiki-contrib/ai-llm`（旧名 `application-ai-llm`） |
| 许可 | LGPL 2.1+ |
| 项目负责人 | Ludovic Dubost（XWiki 创始人/CEO），核心贡献者含 Michael Hamann、Paul Panțiru 等 |
| 最低 XWiki 版本 | **17.4.0**（我们 18.1.0，满足） |
| 当前版本 | 主干 `1.0.1-SNAPSHOT`；MCP Server 已于 2026-11-02 发布 **1.0.0** 正式版 |
| 设计文档 | design.xwiki.org `Proposal/X-AI`（WAISE，Wiki AI Search Engine） |
| 资助背景 | NGI Search（欧盟下一代互联网项目） |

### 2.2 模块构成

| 模块 | 作用 | 备注 |
|---|---|---|
| `application-ai-llm-models` | 模型与提示词配置：AI Server（OpenAI 兼容）、Models、PromptDB、Chat widget 配置、CKEditor 插件 | 后台有配置页，模型可分组授权 |
| `application-ai-llm-index` | **RAG 核心**：分块、向量化、Collection、文档存储、独立 Solr core、增量重索引、REST 检索接口、MCP 集合检索工具 | 最重的一块，也是踩坑最多的地方 |
| `application-ai-llm-mcp` | **MCP Server**（基于 `io.modelcontextprotocol.sdk` 2.1.0）：`-api` / `-server` / `-ui` | 暴露在 root namespace，因为要提供 REST 端点 |
| `application-ai-llm-authentication` | JWT 鉴权 + "授权应用"管理：外部 Agent/机器人按真实用户身份、按权限访问 | 配合矩阵机器人等外部端使用 |
| `application-ai-llm-chat` | 悬浮聊天窗前端（webjar，`aillm.js` / `chatWidget.js`） | 与 models 里的 ChatWidgetConfig 联动 |
| `application-ai-llm-flavor` / `-xip` | 打包成 Flavor / 可分发安装包 | flavor 仅主 wiki |
| `docker/` + Matrix bot | 一键演示环境；IM 里问 wiki | 官方提供 `ai-llm-matrix-bot` 镜像 |

### 2.3 配置模型（实机部署时要填的东西）

**① AI Server（`AI.Code.AIConfigClass`）** — 一个 OpenAI 兼容端点：
- `Name`（服务器名）、`url`（URL 前缀）、`token`（密码型）、`Requestmode`（是否支持流式）
- 结论：**任何兼容 OpenAI `/v1/chat/completions` 的服务都能接**（vLLM、Ollama、one-api、公司自建网关等）

**② Model（`AI.Models.Code.ModelsClass`）** — 每个具体模型一条：
- `type`：`llm`（对话）或 `emb`（向量）
- `model`：模型 id；`serverName`：挂在哪个 server 下
- `contextSize`（上下文长度）、`dimensions`（向量维度）
- `embeddingIndexPrefix` / `embeddingQueryPrefix`：**很多开源 embedding 模型（如 nomic、minilm 系列）要求给文档和查询加不同前缀，配错会显著掉召回**
- `maximumParallelism`（索引并发）、`groups`（哪些组可用）、`allowGuests`

**③ PromptDB** — 内置 `Summarize` / `Translate` / `Free Prompt`，可在 wiki 里增删改，支撑编辑器内 AI 菜单。

**④ Collection（索引集合）** — 一个 Collection ≈ 一个可检索的知识域，可跨空间/跨 wiki 收集文档；每个 Collection 对应 Solr 里的一个 embedding core，支持全量重索引。

### 2.4 数据流（一句话版）

```
页面保存/删除事件 → 索引任务队列 → 分块(chunk) → 调用 emb 模型 → 写入 Solr embedding core
用户提问 → 向量化 → Solr 相似度检索 → 按当前用户权限过滤 → 拼 context → 调 llm 模型 → 带引用的回答
```

关键点：**权限过滤发生在检索阶段**，用的是 XWiki 自身的 rights API（代码里有 `XWikiAuthorizationManagerBuilder`，也支持 JWT/LDAP 外部鉴权模式）。这是它能进企业内网的核心理由。

### 2.5 用户可见的三个入口

1. **悬浮聊天窗（Chat widget）**：右下角气泡，基于 RAG 回答，附来源链接；可按空间/子 wiki 配置是否显示。
2. **编辑器内 AI**：CKEditor 选中文本 → 菜单里 Summarize / Translate / 自定义 Prompt。
3. **MCP 端点**：给外部 Agent 用，不是给人用。

### 2.6 MCP Server：能力面（重点）

接入地址形如：`https://wiki.example.com/xwiki/rest/wikis/xwiki/aiLLM/mcp`

**前置条件**：MCP Server 扩展 + OpenID Connect Provider 扩展 + 完成 MCP 鉴权配置。
**默认只读**，写权限需在 MCP 配置里显式开启。

工具清单（源码里的 `MCP*Tool.java`）：

| 类别 | 工具 |
|---|---|
| 读页面 | `get_document`、`query_documents`（走 Solr）、`get_tree`、`list_wikis`、`get_links`（反链）、`get_history`（含 diff） |
| 写页面 | `write_document`、`edit_document`、`delete_document` |
| 结构化数据 | `get_schema`、`write_schema`、`query_objects`、`write_object`、`delete_object` |
| 附件 | `get_attachment`（Tika 抽正文）、`write_attachment`、`delete_attachment` |
| RAG 集合 | `list_collections`、`search_collections` |
| 帮助 | `man`（工具自身说明） |

这套工具面的含义：**agent 不只能"查"，还能"建页面、改对象、传附件、看历史"**，官方博客给的例子是"把会议纪要转成报告 → 再转成任务派给参会人"、"把外部表格变成 AWM 应用"、"wiki gardening（找出过期页面并修）"。

### 2.7 官方叙事里的三个卖点

1. **数据不出内网**：LLM 推理可以完全自托管（配 Ollama/vLLM），MCP Server 也自托管。
2. **权限不旁路**：回答与检索都受 XWiki 权限约束，不是"接个 API key 就能读全库"。
3. **可选**：不装、不启用都不影响 wiki 正常使用。官方博客原话是"是否用 AI、用到什么程度，应该是你的选择"。

### 2.8 已知限制（要看清楚）

- **整体仍标注 BETA**（LLM Application 侧），接口与配置项在 1.x 之间有过变动。
- **MCP 依赖 OIDC**：没有 OIDC Provider 就接不上，这对我们现有 SSO 方案是个前置条件。
- **索引侧对部署形态敏感**：远程 Solr（[LLMAI-110](https://jira.xwiki.org/browse/LLMAI-110)）、子 wiki 索引（[LLMAI-124](https://jira.xwiki.org/browse/LLMAI-124)）在调研时仍是 open 状态，论坛有对应的失败案例（见第 3 节）。
- **可观测性缺失**：没有"索引进度/失败文档清单/用户查询日志"，排障只能看一行 500。
- **中文效果没有官方背书**：上游主要用英文语料验证，中文分词/召回需要我们自己压测。
- **成本不可忽略**：全量索引的 token 消耗、并发与限流要提前算。

---

## 3. 论坛里的落地场景与踩坑

数据来源：forum.xwiki.org 全站检索 + `llm-ai` / `llm` / `mcp` 标签，时间跨度 2023-07 至 2026-11。**共性是：官方人员回复率高，但大多数"疑难杂症"帖只有一条错误日志、没有结论。**

### 3.1 真实落地场景

| 场景 | 环境 | 用到的能力 | 反馈 |
|---|---|---|---|
| 罕见病家庭联邦平台 WaihonaPedia，按"病种社区"限定搜索范围 | MCP Server 0.10（beta） | MCP | scope 由多个 space + 带 tag 的 Q&A 页动态拼成，agent 搜到的范围比访客更宽；官方承认无可用的工具扩展 API |
| 公司内网 XWiki 做文档 RAG + 内置 AI chat | 自建，LLM 扩展 beta | RAG + Chat widget | 评价是"beta 但对我们工作得很好"，属刚需；唯一缺口是**没有可观测性**（看不到员工问了什么、哪答得差） |
| 本地 Docker 跑 ai-llm + Ollama(qwen2)，希望回答只基于自建文档 | LLM Application 0.7.2 | RAG | 无论怎么在提示里要求"只用内部文档"，模型仍不引用；官方解释这是模型自带知识，不是"外部搜索" |
| 18.4.0 + Ollama，Collection 只覆盖一个空间 | LLM 套件 0.8 | RAG 索引 | chat 正常、直连 embeddings 正常，但重建索引一个 chunk 都不生成 |
| 17.9.0 + gpt-4o，Collection 覆盖大部分内容页 | 0.7.2 | RAG | 最初能给出带来源的回答，过一段时间"RAG 行为消失了"，无人回复 |
| 用 https 反向代理对外 | Beta | RAG 引用 | 来源链接显示成 `https://IP:8080/`，应为域名/443，无人回复 |
| 主 wiki + 多子 wiki 混合部署 | 自建 | Chat widget | 同一套配置，有的子 wiki 有悬浮窗、主 wiki 没有 |
| 让外部 LLM 抓 wiki 变更（自建 JSON 页面 + `?xpage=plain`） | 非官方扩展 | 外部 LLM | 新增/修改/删除都能拿到，**唯独 rename/move 拿不到** |
| Claude 通过 MCP 连 wiki | 17.4.4 + OIDC(IAS) | MCP | 0.9 装不上（依赖冲突）；换环境后又因 OIDC 服务不支持 DCR 而 401 |

### 3.2 问题排查清单

| 现象 | 根因 | 结论/办法 | 状态 |
|---|---|---|---|
| 索引每页报 `500 ... do embedding request: Post "http://127.0.0.1:<随机端口>/embedding": EOF` | Indexer 不支持 `qwen3-embedding:8b`（发帖人自测） | 换 `jina-embeddings-v2-base-en` 后立刻正常 | 已解决 |
| Collection 能识别文档、重建索引却 0 chunk，报 `Could not find the GPT API server` | 未定位。发帖环境里模型显示名填 `all-minilm`、Model ID 却是 `nomic-embed-text`，Tomcat 无异常 | 无回复 | 未解决 |
| 装 MCP Server 0.9 报 `reactive-streams-1.0.4 is not compatible with core extension reactive-streams/1.0.3` | 依赖管理 excludes 失效；17.4.4 核心自带 1.0.3 | 官方确认是 bug，建议升 17.10.10（含 1.0.4），并承诺下版本修 | 未解决（已给规避方案） |
| 主 wiki 不显示聊天悬浮窗，子 wiki 正常 | 扩展安装范围不一致：只装了 Index，或 Scope 设为 Current User；主 wiki 未必继承子 wiki 的扩展 | 官方建议主 wiki 装全 LLM 扩展（至少 Chat WebJar），并查控制台报错 | 未闭环 |
| RAG 回答"总在搜外部" | **XWiki 没有"外部搜索"**，是模型自身知识 | 只能在 context prompt 里约束，但模型仍可能补充甚至编造 | 部分解答 |
| MCP 搜到的内容超出预期 scope | 内置 search 工具无 scope 参数，官方无稳定工具扩展 API | 三条 workaround：把 filter query 作为指令给 agent；索引期用 `SolrEntityMetadataExtractor` 打 `community` 字段；未来"一子 wiki 一 MCP server" | workaround |
| 远程 Solr + 子 wiki 下索引报 `Connection pool shut down` | 对应 JIRA [LLMAI-110](https://jira.xwiki.org/browse/LLMAI-110)（支持外部 Solr）、[LLMAI-124](https://jira.xwiki.org/browse/LLMAI-124)（子 wiki 索引），帖子发出时仍 open | 无回复 | 未解决 |
| 担心接 MCP 后越权/审计丢失 | 误解：以为有共享"MCP 用户" | 官方澄清：无专用 MCP 用户，权限与编辑归属都按登录账号；真正的风险是用 admin/programming 权限账号接入 | 已澄清 |
| 来源链接端口错 | 反向代理下 XWiki 生成的 URL 仍是内部主机端口 | 无回复 | 未解决 |
| 批量重命名/移动后外部索引指向失效 URL | 事后用 HQL 查询无法还原重命名 | 改为监听 create/update/rename/move/delete 事件实时维护 | 建议性 |
| 索引失败只有一行 500，日志无堆栈 | 错误信息不足 | 无方案 | 长期问题 |

### 3.3 四类高发问题（比单个 bug 更值得记住）

1. **版本组合**：`LLM App 0.8 + Index 0.9 + Models 0.8` 这类混装很常见；reactive-streams 冲突要到核心扩展层才报错。**必须锁一套验证过的版本矩阵**。
2. **Embedding 模型**：最脆的一环，且失败形态是"chat 一切正常、索引全挂"，报错极具误导性。上线前一定要用小 Collection 做 embedding 冒烟，并备一个已验证的备用模型。
3. **可观测性**：索引失败只有一行 500；聊天侧完全看不到用户提问。迁移后有大量存量页面要索引，没有"进度/失败清单/查询日志"会非常难排障——**这块得我们自己补**。
4. **部署形态**：反向代理的 URL、主 wiki 与子 wiki 的扩展范围、远程 Solr、多空间 scope，这四个是最容易在"我们环境"里复现的坑。

### 3.4 一个必须写进汇报的风险

MCP Server 在 beta 期的公告里明确写了 **"You MUST NOT use the extension in a production XWiki instance"**；1.0.0（2026-11-02）发布后是否解除了这条限制，需要在上线前向官方或扩展页确认。18082 那种"用着用着 RAG 失效"且无人回复的案例，也说明**必须保留"关掉 AI 也不影响业务"的退路**。

---

## 4. 对我们的建议

### 4.1 三条可选的路线（按投入从小到大）

| 路线 | 内容 | 依赖 | 适合的汇报口径 |
|---|---|---|---|
| **A. 只上 RAG 问答** | 装 `models` + `index` + `chat`，配好 embedding 与 LLM，建一个覆盖主 wiki 的 Collection，开悬浮聊天窗 | 一个 OpenAI 兼容模型端点 + Solr 独立 core | "员工不用再翻目录，问一句就有答案，且答案带原文链接、按权限过滤" |
| **B. RAG + 编辑器助手** | 在 A 之上启用 CKEditor 的 Summarize/Translate/PromptDB，并给存量页面批量生成摘要/标签 | 同 A，另加 PromptDB 调优 | "不只查得到，还能顺手把内容写出来；迁移过来的老文档顺手被治理了一遍" |
| **C. 接 MCP，做 Agent 底座** | 装 `mcp` + `authentication`，配 OIDC，把 wiki 暴露给公司内部 Agent/IDE/IM 机器人 | A + **OpenID Connect Provider 扩展**（注意：platform 18.1 里没有，是独立 contrib 扩展） | "Confluence 给不了这个：我们的知识库是 AI 可以直接调用的，而且可读可写、权限可控" |

**建议的组合**：先做 A 拿到可演示的效果，同步做 C 的技术预研（C 的想象空间最大、最贴领导说的"融合"），B 作为 A 的顺带产出。

> 注意：MCP Server 在 beta 公告中写明不得用于生产环境；1.0.0 发布后是否解除需再确认。因此 C 路线在汇报里应表述为"预研/试点"，不要承诺上线时间。

### 4.2 落地前必须先回答的问题

1. **模型从哪来**：内网是否允许调用外部 API？有没有 vLLM / Ollama / one-api 之类的内部网关？
2. **embedding 选谁**：中文效果、维度、是否要求 query/document 前缀（这直接决定 `embeddingIndexPrefix` / `embeddingQueryPrefix` 怎么填）。
3. **Solr 形态**：现有 Solr 是否允许新增 core？embedding core 的数据量、内存、重建时间。
4. **权限边界**：哪些空间进 Collection？访客/外部用户是否可见？模型是否对 `allowGuests` 开放？
5. **成本与验收**：全量索引一次要跑多久、多少 token；回答准确率用什么样本集验收。
6. **部署形态**：是否走 https 反向代理（影响引用链接）、是否多子 wiki（影响扩展安装范围与 MCP scope）、Solr 是本地还是远程。

### 4.3 POC 验证清单（建议按顺序）

- [ ] **锁定版本矩阵**：LLM Models / Index / MCP / Authentication 用同一批发布版本，不要混装（论坛里 `0.8 + 0.9 + 0.8` 混装是常见坑）
- [ ] 在测试环境装 `LLM Application` 全家桶，确认与 18.1.0 无依赖冲突（重点看 `reactive-streams`、Jackson）
- [ ] 接一个内部模型端点，跑通一次纯问答（不带 RAG），确认网络与鉴权
- [ ] **embedding 冒烟**：先只索引 1 个空间，确认有 chunk 产出（失败时最容易误判成"配置没问题"）
- [ ] 建正式 Collection，记录首次索引耗时与 token 消耗
- [ ] 用 20 条真实中文问题做检索命中率抽样（含"答案在 PDF 附件里"这类）
- [ ] 验证权限：用低权限账号提问，确认不会答出无权页面
- [ ] **验证引用链接**：经反向代理访问，确认来源 URL 是外部域名而不是 `IP:8080`
- [ ] 多子 wiki 场景逐个确认悬浮窗/索引是否都生效
- [ ] 装 MCP Server，用 Claude Code / OpenCode 连一次，跑 `get_document` + `query_documents`
- [ ] 测写入：让 agent 建一个页面、改一个对象，确认作者归属与历史记录正确；**接入账号不要用 admin/programming 权限**
- [ ] 补最小可观测性：索引失败文档清单 + 聊天提问日志（论坛无现成方案，需自建）

### 4.4 汇报时可以强调的三个差异点

1. **不是"加个聊天框"**，而是把知识库变成 AI 可直接调用的资产（MCP 是行业标准，XWiki 已经跟进到 1.0）。
2. **权限与内网合规是原生能力**，不是事后补的补丁。
3. **迁移的存量内容会变成 AI 的燃料**：Confluence 迁过来的页面越多，RAG 的价值越大——这正好把"迁移项目"和"AI 项目"串成一个故事。

---

## 5. 内网 + 公司自建模型约束下的落地方案

前提已确认：**部署在内网，模型走公司自建服务，不调用外部 API。**

### 5.1 这个约束改变了什么

| 变化 | 影响 |
|---|---|
| 数据面完全闭环 | 合规叙事更强：知识、索引、模型三层都在内网，可以直接对领导讲"数据不出域" |
| **但 RAG 需要两类端点，不是一类** | `/v1/chat/completions`（回答）+ `/v1/embeddings`（建索引）。**很多公司只建了前者**，这是当前第一号卡点 |
| 模型能力成为效果上限 | 中文表达、上下文长度、长文摘要质量，直接决定 L1/L2 好不好用；换模型比调 prompt 更有效 |
| 不需要流式也能跑 | `AI.Code.AIConfigClass.Requestmode`（是否支持流式）可以关，体验差一点但功能不受影响 |

### 5.2 必须向模型平台方确认的 8 件事

| # | 事项 | 为什么关键 |
|---|---|---|
| 1 | 是否 OpenAI 兼容（`/v1/chat/completions`、`/v1/models`） | 不兼容就得写适配层，工作量翻倍 |
| 2 | **是否提供 `/v1/embeddings`，模型名与向量维度** | 没有它，L1（RAG 问答）直接做不了 |
| 3 | embedding 是否要求 query/document 前缀 | 决定 `embeddingQueryPrefix` / `embeddingIndexPrefix`，填错会显著掉召回 |
| 4 | 单请求上下文上限 | 决定 `contextSize` 与 chunk 大小 |
| 5 | 限流（QPS / 并发 / 日 token 配额） | 决定 `maximumParallelism` 与首次全量索引要跑多久 |
| 6 | 是否支持流式（SSE） | 决定聊天窗是否"打字机"式输出 |
| 7 | 鉴权方式（Bearer / 网关签发 / mTLS） | 决定 `url` + `token` 怎么填，是否需要反代 |
| 8 | 是否有审计要求（谁问了什么要不要留痕） | 如果有，正好和"补可观测性"合并做 |

### 5.3 推荐架构

```
   使用者 ──浏览器──▶  ┌──────────────────┐
                      │  XWiki 18.1      │
                      │  ├ Chat widget   │──┐
                      │  ├ CKEditor AI   │  │ OpenAI 兼容协议
                      │  └ MCP 端点(可选)│  │
                      └────────┬─────────┘  │
                               │            ▼
                        Solr   │      ┌──────────────────┐
                  ┌────────────▼───┐  │  公司模型网关     │
                  │ wiki core      │  │  ├ chat 模型      │
                  │ embedding core │◀─┤  └ embedding 模型 │
                  └────────────────┘  └──────────────────┘
                          ▲
        外部 Agent ──MCP───┘（可选；agent 侧模型同样在内网）
```

要点：
- **两个 Solr core**：原有 wiki core 不动，AI 的向量索引单独一个 core，互不干扰（这点对我们二开很重要，不用改现有 Solr 配置）。
- **模型网关是唯一出口**：XWiki 只认 OpenAI 协议，网关后面换模型/加限流/做审计都不用动 wiki。
- **MCP 路径不额外增加模型依赖**：MCP server 本身不调 LLM，只有 `search_collections` 这个工具需要 embedding。

### 5.4 如果公司暂时没有 embedding 服务（降级路径）

这是很可能的现实情况，值得提前想好：

| 选项 | 成本 | 说明 |
|---|---|---|
| **先只做 L2（编辑器助手 + 摘要/翻译）** | 最低 | 只需要 chat 模型，**不需要 embedding**。可以先交付"写作助手"，把 RAG 留到第二期 |
| 单独部署一个小 embedding 服务 | 中 | `bge-m3`、`qwen3-embedding`、`jina-embeddings-v2` 都可 CPU 小批量跑；注意论坛里 qwen3-embedding 在 indexer 上失败过，建议优先 bge-m3 / jina |
| 让模型平台代建 | 中 | 走采购/协调，周期不可控 |

**结论：embedding 的有无不改变"能不能开始"，只改变"先做哪一层"。**

### 5.5 更新后的路线依赖矩阵

| 路线 | 需要 chat 模型 | 需要 embedding | 需要 OIDC | 建议排期 |
|---|---|---|---|---|
| B. 编辑器助手（摘要/翻译/改写） | ✅ | ❌ | ❌ | 第一期，最快见效 |
| A. RAG 问答 | ✅ | ✅ | ❌ | 第二期，有 embedding 才启动 |
| C. MCP Agent 底座 | ✅（agent 侧） | ✅（仅集合检索工具） | ✅ | 与 A 并行预研，不承诺上线 |

> 修正上一节的建议顺序：在"只有 chat 模型"的现实下，**先 B 后 A** 比"先 A"更稳，而且 B 的演示效果（选中一段话直接总结/翻译）对领导更直观。

---

