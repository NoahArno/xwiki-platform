# XWiki Realtime Playwright 诊断脚本

这个目录包含一个独立的 Playwright 诊断脚本，用来模拟 8 个用户同时编辑同一个 XWiki Realtime WYSIWYG 页面。它主要用于复现和分析协同编辑中的输入卡顿、输入丢失、表格右键菜单异常、WebSocket 断连和保存异常等问题，不建议直接放到 CI 中长期运行。

脚本会为每个用户打开一个独立的浏览器上下文，分别登录账号，进入同一个编辑页面，持续输入唯一标记文本，可选地对表格单元格执行右键操作，并记录控制台、网络请求、WebSocket、输入耗时等诊断信息。运行结束后，它会检查所有用户输入的标记文本是否仍然能在页面中看到。

## 亲自体验：后台多人协同 + 自己输入

`experience-realtime.mjs` 会启动 N 个无头浏览器用户（默认 3 个），让它们登录同一个编辑页并在后台持续输入，
模拟其他协作者。你自己用日常浏览器打开同一个编辑页输入，就能直接感受卡顿；人数、输入频率、中文组字都可调。

```bash
cd tools/realtime-playwright

# 方式一：直接给 OA SSO 密钥
export XWIKI_OA_KEY='...'

# 方式二：让脚本从本地 xwiki.cfg 读取 xwiki.authentication.oa.key
# （把路径换成你自己的 Tomcat 部署路径）
node experience-realtime.mjs --users 4 \
  --xwiki-cfg /Users/noaharno/programer/software/xwiki/apache-tomcat-11.0.22/webapps/xwiki/WEB-INF/xwiki.cfg
```

> 需要 Node.js >= 20。本机默认 `node` 是 16 时，可以这样跑：
> `PATH=/Users/noaharno/.nvm/versions/node/v22.23.4/bin:$PATH node experience-realtime.mjs ...`

常用参数：

- `--users 4`：后台人数，默认 3；
- `--user-prefix PerfUser --start-user 1`：使用 `PerfUser1`、`PerfUser2`… 这些已存在的测试账号；
- `--ime`：后台用“组字开始 → 插入中文 → 组字结束”的方式输入，更接近中文输入法；
- `--min-pause 200 --max-pause 800`：每次输入之间的停顿范围，默认 400~1200ms；
- `--url 'http://localhost:8080/xwiki/bin/edit/Sandbox/RealtimePerf?editor=wysiwyg'`：要体验的编辑页；
- `--headed`：把后台浏览器显示出来（默认无头）；
- `--auto-start --start-delay 5 --duration 30`：不按 Enter，自动开始并在 30 秒后停止（方便录屏/对比）。

运行后脚本会打印页面地址，并等你按 Enter 才开始后台输入。请：

1. 用**另一个账号**打开同一个编辑页（不要用后台账号）；
2. 开始输入，感受卡顿；
3. 回到终端按 Enter 启动后台输入；
4. 按 `Ctrl+C` 停止，脚本会关闭所有后台会话。

后台用户不会保存页面，但如果你自己在页面上点了保存，后台输入的内容也会被一起保存。建议只在
`Sandbox` 下的测试页使用，不要在内网/生产正式页面上跑。

如果目标页面提示“正在被其他人编辑”/无法进入，说明页面锁被占用。可以换一个干净测试页：

```bash
node experience-realtime.mjs --users 4 --ime \
  --url 'http://localhost:8080/xwiki/bin/edit/Sandbox/RealtimeImeTest?editor=wysiwyg' \
  --xwiki-cfg ...
```

`Sandbox/RealtimeImeTest` 是本次专门创建的纯文本测试页；也可以在原编辑 URL 后加 `&force=1` 强制进入。

## 登录方式（表单登录 / OA SSO）

脚本支持两种登录，由 `login.mode` 选择：

| 模式 | 适用 | 需要的配置 |
| --- | --- | --- |
| `form`（默认） | 标准 XWiki，`/bin/login/XWiki/XWikiLogin` 有用户名密码表单 | `login.path` + 三个 selector；`users[].password` 必须正确 |
| `oa` | 内网经 OA 单点登录的实例（`/xwiki/oa-login`），**没有** `j_username` 表单 | 服务器 `xwiki.cfg` 里的 `xwiki.authentication.oa.key`；此时 `users[].password` 不参与登录 |

OA 模式的签名是 `md5(pid + userLoginId + timestamp + key)`，脚本会自动生成并访问
`/xwiki/oa-login?pid=...&userLoginId=...&timestamp=...&sign=...`。密钥按以下优先级读取：

1. 环境变量 `XWIKI_OA_KEY`（推荐，避免把密钥写进 config.json）
2. `login.oa.key`
3. `login.oa.keyFile`（只放密钥的文件）
4. `login.oa.xwikiCfg`（直接指向服务器 `xwiki.cfg`，读取 `xwiki.authentication.oa.key`）

```json
"login": {
  "mode": "oa",
  "oa": { "path": "/oa-login", "pid": "realtime-perf", "key": "", "xwikiCfg": "D:\\xwiki\\WEB-INF\\xwiki.cfg" }
}
```

**典型报错**：日志里出现 `401`、然后
`page.fill: Timeout 30000ms exceeded ... waiting for locator('input[name="j_username"]...')`，
说明实例根本没有本地密码表单（用的是 SSO），按上面的 `oa` 模式配置即可。
脚本在找不到表单时会先探测 `/oa-login`，命中就把这条提示写进错误信息。

## 人工验证：4 用户丢字 / 版本覆盖

`verify/` 下有三个独立脚本，分别验证“丢字漏字”“中文输入法”“保存后被覆盖”：

```bash
cd tools/realtime-playwright
node verify/chars.mjs --url http://localhost:8080/xwiki --xwiki-cfg /path/to/xwiki.cfg --users 4
node verify/ime.mjs   --url http://localhost:8080/xwiki --xwiki-cfg /path/to/xwiki.cfg --users 4
node verify/save.mjs  --url http://localhost:8080/xwiki --xwiki-cfg /path/to/xwiki.cfg --users 4
node verify/soak.mjs  --url http://localhost:8080/xwiki --xwiki-cfg /path/to/xwiki.cfg --users 5 --minutes 10
```

`soak.mjs` 是 10 分钟长跑：5 人持续输入、周期性保存，每个词都记入 `verify/results/soak-<id>.json|csv`
（`user, seq, word, elapsed_ms, present_on_server, occurrences`），跑完自动核对丢失、重复、新会话可见性和
浏览器合并报错；运行中每次保存还会刷新 `.partial.json` 快照，中途被强杀也不丢数据。

判据、参数和输出解读见 [verify/README.md](verify/README.md)。

## 配置自检（改完 config.json 先跑这个）

```bash
node realtime-wysiwyg-load.js --config config.json --check-config
```

它会打印解析后的 `login.mode`、密钥是否读到、以及首个账号的真实登录探测结果，**不启动浏览器**：

```
"login": { "mode": "oa", "path": "/oa-login", "oaKeyFound": true, "oaKeyLength": 21 }
[OK] OA login probe for "PerfUser1" -> HTTP 302 .../bin/view/Main/
```

如果输出是 `"mode": "form"`，说明 config.json 里没有生效的 `login` 块（改错文件、或多了一层嵌套）。
如果是 `[FAIL] ... 签名校验失败`，说明 `login.oa.key` 和服务器 `xwiki.cfg` 不一致；
`当前用户 xxx 不存在` 则是账号没同步到 XWiki。离线包里双击 `check-config.bat` 效果相同。

## 准备

```bash
cd tools/realtime-playwright
npm install
cp config.example.json config.json
```

编辑 `config.json`：

- 把 `baseURL` 改成你的 XWiki 基础地址，例如 `http://xwiki.example.com/xwiki`。
- 把 `editURL` 改成问题页面的 **WYSIWYG 编辑页地址**，必须是 `.../bin/edit/<空间>/<页面>?editor=wysiwyg` 这种形式。
  获取方法：浏览器里打开目标页面 → 点击「编辑」按钮 → 复制地址栏里的完整 URL（此时地址栏应该是
  `.../bin/edit/...` 而不是 `.../bin/view/...`）填入 `editURL`。
  > 注意：`.../bin/view/...` 是查看页地址，即使加上 `#edit` 也不会打开编辑器。
  > 脚本会自动把 `.../bin/view/...#edit` 这种常见的错误写法改写成对应的 `.../bin/edit/...` 地址，
  > 但最可靠的还是直接填复制到的编辑页 URL。
  > 短链 `.../xwiki/p/<code>` 会 302 到 `/bin/view/...`；脚本也能在打开后重建成 `/bin/edit/...`
  > 并继续（会记录 `edit-url-rewritten` 事件），但它多一次跳转，正式测还是填编辑页 URL。
- 把 8 个用户的 `username` 和 `password` 替换成测试账号。
- 第一次运行建议保持 `headless` 为 `false`，这样可以直接观察浏览器行为。

`browser.channel` 可选：

- 留空或省略：使用 Playwright 自带 Chromium（默认）。
- `"chrome"`：使用系统安装的 Google Chrome（例如内网机器上的 Chrome 146）。
- `"msedge"`：使用系统安装的 Microsoft Edge。

## 运行

```bash
node realtime-wysiwyg-load.js --config config.json
```

脚本退出码含义：

- `0`：没有检测到严重输入延迟，也没有发现输入标记丢失。
- `2`：至少有一个输入标记丢失，或某次输入耗时超过 2000ms。
- `1`：脚本配置、登录、页面定位等运行错误。

## 随机持续编辑模式

如果想让脚本像真实用户一样在给定编辑页面里低频随机修改，可以开启 `randomEditing`：

```json
"randomEditing": {
  "enabled": true,
  "durationMs": 0,
  "minPauseMs": 3000,
  "maxPauseMs": 8000,
  "users": "all",
  "markerPrefix": "RANDOM",
  "actions": {
    "insertText": 60,
    "deleteText": 10,
    "newline": 10,
    "tableContextMenu": 10,
    "tableCellText": 10
  }
}
```

- `durationMs: 0`：一直运行，直到按 `Ctrl+C`。
- `durationMs > 0`：运行到指定毫秒数后自动停止。
- `minPauseMs` / `maxPauseMs`：每个用户两次随机动作之间的等待区间。
- `actions`：随机动作权重。页面没有表格时，表格动作会被记录为 skipped，脚本继续运行。

随机持续编辑模式默认不保存页面。需要保存时开启 `save.enabled`。

## 输出

默认输出目录是 `artifacts/`：

- `summary.json`：汇总结果，包括慢输入次数、严重慢输入次数、丢失标记、事件计数等。
- `events.json`：按时间记录的控制台、网络、WebSocket、输入和校验事件。
- `marker-verification.json`：每个用户视角下丢失了哪些输入标记。
- `U*/trace.zip`：每个用户的 Playwright trace。
- `U*/final.png`、`U*/after-typing.png`：用于人工检查的截图。
- `U*/video/`：浏览器录屏。

查看 trace：

```bash
npx playwright show-trace artifacts/U1/trace.zip
```

## 建议测试矩阵

建议按下面顺序跑，方便隔离问题：

1. 双用户冒烟测试：把 `minUsers` 改成 `2`，并只保留两个用户。
2. 8 个用户编辑简单文本页面。
3. 8 个用户编辑包含大表格的页面。
4. 8 个用户编辑真实周报页面。
5. 在确认输入稳定性之后，再开启 `save.enabled` 测试保存链路。

## Selector 调整

默认配置会依次尝试 CKEditor、编辑器 iframe、通用 `contenteditable` 和源码 textarea。如果脚本报错 `Unable to locate a CKEditor/contenteditable editor`：
1. 先看错误信息里的页面 URL——如果还是 `.../bin/view/...`，说明 `editURL` 填成了查看页地址，改成 `.../bin/edit/...` 即可。
2. 确认页面确实进入了编辑模式（能看到编辑器）。
3. 如果编辑器结构特殊，再调整 `selectors.editor`。

表格诊断默认使用 `td` 和 `th` 作为 `selectors.tableCell`。如果编辑器在 iframe 中，脚本也会搜索所有 frame。

## 如何看结果

重点看 `summary.json` 里的字段：

- `missingMarkers`：输入过、但最终在某个用户视角下看不到的标记。这个用于判断是否有输入丢失或同步丢失。
- `severeInputs`：输入耗时超过 2000ms 的次数。
- `slowInputs`：输入耗时超过 500ms 的次数。
- `tableResult.contextMenus`：右键表格单元格后成功看到菜单的次数。

如果 `missingMarkers` 为空，但 `slowInputs` 很高，问题更可能是浏览器主线程卡顿，而不是内容丢失。如果同一时间附近出现 `websocket-close`、`request-failed` 或 `http-error` 事件，需要结合 trace、浏览器 Console 和服务端日志一起看。

## 安全提醒

请只在测试页面或生产页面的测试副本上运行。脚本会输入大量标记文本；如果开启 `save.enabled`，还会尝试保存页面。

## 内网 Windows 离线使用

如果运行机器在内网、无法访问外网（例如公司 Windows 电脑），可以使用预打包的离线目录：

1. 在能联网的机器上执行 `npm install`（或使用仓库内已生成好的 `offline-bundle/`）。
2. 把 `offline-bundle/xwiki-realtime-playwright-offline-windows/` 整个文件夹拷贝到内网 Windows 机器。
3. 双击 `run-verify.bat` 自检，编辑 `app/config.json` 后双击 `run.bat` 运行。

离线包已内置 Node.js（win-x64）、playwright 依赖、Chromium 151 和 ffmpeg，完全不需要外网；
也支持通过 `browser.channel: "chrome"` 复用内网已安装的 Google Chrome。详见离线包内 `README-OFFLINE.md`。
