# 协同编辑人工验证脚本（4 用户）

三个独立脚本，对应你反馈的两个症状：

| 脚本 | 验证什么 | 判据 |
| --- | --- | --- |
| `chars.mjs` | 丢字 / 漏字 | 4 人同时往**同一段落**逐字输入，按**字符计数**核对（不受“文字穿插”干扰）。计数少了才是真丢字 |
| `ime.mjs` | 中文输入法路径 | 4 人各自段落，逐字模拟 `compositionstart/update → compositionend`，核对所有词是否完整、有没有把拼音提交成正文 |
| `save.mjs` | 版本被覆盖 | 4 人边打边 Ctrl+S，每次保存后从 REST 读服务器内容，检查“之前保存过的词是否消失”；再做一次“B 先存、A 后存”的抢存 |
| `soak.mjs` | 长时间（默认 10 分钟）多人协作 + 全过程记录 | 5 人持续输入 10 分钟、周期性保存；每个词都记入清单（谁、第几个、什么时候打的、最终在不在），跑完自动核对丢失 / 重复 / 新会话可见性 |

> 这三个脚本会**真的修改并保存页面**，只会用在 `Sandbox/` 下的测试页上。页面不存在会自动创建。

## 前置条件

- Node.js **≥ 20**。本机默认 `node` 是 16，需要显式用 nvm 的 22：

  ```bash
  export PATH=/Users/noaharno/.nvm/versions/node/v22.23.4/bin:$PATH
  ```

- Playwright 依赖已装在 `tools/realtime-playwright/node_modules`，脚本直接复用，不需要重新 `npm install`。

- 一个能登录 XWiki 的账号。默认用 OA 单点登录，密钥从服务器 `xwiki.cfg` 读：

  ```bash
  --xwiki-cfg /path/to/apache-tomcat/webapps/xwiki/WEB-INF/xwiki.cfg
  ```

  也可以直接给密钥或现成会话：

  ```bash
  --oa-key <xwiki.authentication.oa.key>
  --login PerfUser1        # 默认就是 PerfUser1
  --cookie <JSESSIONID>    # 或者完全不登录，直接复用浏览器里的会话
  ```

## 怎么跑

先进入工具目录：

```bash
cd tools/realtime-playwright
export PATH=/Users/noaharno/.nvm/versions/node/v22.23.4/bin:$PATH
export XWIKI_CFG=/Users/noaharno/programer/software/xwiki/apache-tomcat-11.0.22/webapps/xwiki/WEB-INF/xwiki.cfg
export XWIKI_URL=http://localhost:8080/xwiki
```

### 1. 丢字（最快、最敏感，先跑这个）

```bash
node verify/chars.mjs --url $XWIKI_URL --xwiki-cfg $XWIKI_CFG --users 4 --chars 20
```

期望：

```
PASS  U1 keeps all typed characters  {"counts":{"甲":{"dom":20,"chainpad":20,"expected":20}, ...}}
...
4/4 passed
```

任何一项 `dom` 或 `chainpad` 小于 `expected`，就是真丢了字符。

### 2. 中文输入法

```bash
node verify/ime.mjs --url $XWIKI_URL --xwiki-cfg $XWIKI_CFG --users 4 --words 10
```

期望 `present` 等于 `total`、`missing: []`、`pinyinLeak: false`。

### 3. 保存 / 版本覆盖

```bash
node verify/save.mjs --url $XWIKI_URL --xwiki-cfg $XWIKI_CFG --users 4 --words 8 --save-every 4
```

期望：

```
PASS  phase 1: every saved word is still on the server  {"present":32,"total":32,"missing":[],"version":"23.1","conflicts":0}
PASS  phase 2: concurrent save keeps both edits        {"hasA":true,"hasB":true,"version":"25.1"}
2/2 passed
```

- `conflicts` 是保存时遇到合并冲突弹窗的次数。**大于 0 不算失败**，但要看脚本能不能自动点掉弹窗继续保存。
- `missing` 里出现“已经保存过的词”，才是“版本被覆盖”的真凭据。

### 4. 10 分钟长跑（全过程记录 + 自动核对）

```bash
node verify/soak.mjs --url $XWIKI_URL --xwiki-cfg $XWIKI_CFG --users 5 --minutes 10 --save-every-seconds 90
```

输出示例（本机实跑的 10 分钟 / 4 人）：

```
[soak] 612s, 1767 words, 29 saves, 0 conflicts, final v71.1
[soak] per user: [{"user":1,"typed":441,"missing":0,"duplicated":0}, ...]
PASS  every typed word is persisted on the server  {"typed":1767,"missing":0}
PASS  no duplicated content  {"duplicated":0}
PASS  a fresh editor sees the saved content  {"missing":0}
PASS  no merge errors in the browser console  {"errors":[],"count":0}
```

- 5 个人各自在 `U1-START`…`U5-START` 段落里持续输入，每人每 90 秒左右保存一次；
- 每个人打过的**每一个词**都会记进 `verify/results/soak-<id>.json` 和 `.csv`：
  `user, seq, word, elapsed_ms, present_on_server, occurrences`；
- 运行中每次保存都会刷新一份 `soak-<id>.partial.json` 快照，**即使中途被强杀也不会丢数据**；
- 每次保存后立刻核对“保存前已经打过的词是否都还在服务器上”，
- 结束时再核对四件事：所有词都在、没有重复、新开一个编辑器能看到全部内容、浏览器没有合并报错。

期望输出：

```
[soak] 611s, 1290 words, 31 saves, 0 conflicts, final v32.1
[soak] per user: [{"user":1,"typed":258,"missing":0,"duplicated":0}, ...]
PASS  every typed word is persisted on the server  {"typed":1290,"missing":0}
PASS  no duplicated content  {"duplicated":0}
PASS  a fresh editor sees the saved content  {"missing":0}
PASS  no merge errors in the browser console  {"errors":[],"count":0}
4/4 passed
```

核对某一句话是谁在什么时候打的：直接在 `.csv` 里搜这个词，或在 JSON 的 `journal` 里看
`typedAt` / `elapsedMs` / `saveRound`。如果 `present_on_server=false`，看 `checkpoints`
里那一次保存的 `version` 和 `missing` 列表，就能定位是哪一次保存把它弄丢了。

快速演练可以用 `--seconds 90` 代替 `--minutes 10`。

### 跑长跑前一定要注意：同一账号只能有一个会话

这个 fork 的 OA 登录（`/oa-login`）会**顶掉同一账号之前的会话**：登录成功后旧 `JSESSIONID`
立即失效，旧标签页里的保存会拿到 401 而**静默失败**（页面停在编辑页、版本号不动、也不弹冲突框）。
所以跑 soak 期间：

- 不要再用 `PerfUser1` 在浏览器/curl 里登录一次（会把脚本的会话顶掉）；
- 如果想验证失败场景，用 `--login <另一个账号>` 给脚本换个账号；
- 脚本已经会自动检测“会话失效（保存 401）”→ 重新登录并重开编辑器，日志里会打印
  `session expired (save got 401) -> renewing session`，这类记录属于环境问题，不算内容丢失。

## 常用参数

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `--url` | `http://localhost:8080/xwiki` | XWiki 地址，**要带 `/xwiki` 上下文** |
| `--ref` | `Sandbox/RT-Verify-*` | 测试页 `空间/页面`，三个脚本各用一个，互不干扰 |
| `--users` | 4 | 并发用户数 |
| `--chars` / `--words` | 20 / 8 | 每人输入量 |
| `--chars` 的 `--pause` | 80ms | 字符间隔；越小压力越大 |
| `--save-every` | 4 | 每打几个词按一次 Ctrl+S |
| `--headed` | 否 | 打开可见浏览器，方便肉眼观察 |
| `--minutes` / `--seconds` | 10 分钟 | soak 的时长 |
| `--save-every-seconds` | 90 | soak 里每个用户多久保存一次 |
| `--pause-min` / `--pause-max` | 700 / 1400ms | soak 里两个词之间的间隔 |
| `--cookie` / `--oa-key` / `--login` | — | 登录方式，见上文 |

## 在内网 Windows 上跑

把 `tools/realtime-playwright/verify/` 整个目录拷到离线包的 `app\verify\`，然后：

```bat
cd /d D:\tools\xwiki-realtime-playwright-offline-windows\app
..\nodejs\node.exe verify\chars.mjs --url http://10.x.x.x:8080/xwiki --xwiki-cfg D:\xwiki\WEB-INF\xwiki.cfg --users 4
```

`node_modules` 用的是 `app\` 下现成的那份，不需要联网。

## 结果怎么看

- **PASS 全绿**：这轮没有复现问题。
- **chars 计数不足**：真丢字，记录 `missing` 与浏览器 console（脚本会把 `Failed to perform 3-way merge` 之类的错误收进 `errors`）。
- **ime 的 `pinyinLeak: true`**：拼音被当成正文提交了，属于输入法路径的问题。
- **save 的 phase 1 `missing` 非空**：保存后的内容被覆盖，把 `--headed` 打开重跑，同时抓 `checkpoints` 的版本变化。
- **save 的 phase 2 `hasB: false`**：后保存的人覆盖了先保存的人。

需要更多证据时加 `--headed`，或在浏览器 DevTools 里看 console（脚本关注的告警是 `Failed to perform 3-way merge`、`Unexpected ... content`、`IndexSizeError`）。

## 已知限制

- 输入是 CDP 合成的，不等于真实输入法（没有候选框交互、没有真实按键时序）。
- 本机 localhost 跑没有网络往返延迟；内网复测才更接近线上。
- 每个脚本都会先重置测试页内容，所以**不要指向正式页面**。
