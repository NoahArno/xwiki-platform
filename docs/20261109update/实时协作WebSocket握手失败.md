# 实时协作 WebSocket 握手失败：排查与修复

> 适用版本：XWiki 18.1.0（本 fork）
> 现象：点击「编辑」偶发提示 `Failed to join the realtime collaboration`
> 改动文件：`xwiki-platform-core/xwiki-platform-realtime/xwiki-platform-realtime-webjar/src/main/webjar/loader.js`
> 排查日期：2026-11-10
> 抓包文件：`chrome-net-export-log - 副本.txt`（首次定位）、`1321.txt`（成功/失败同框对比）

---

## 0. 一句话结论

**服务端（Tomcat + XWiki）和网络链路都正常**。真正的原因是：终端 DLP 客户端（`TerminalDLP`）注入到了浏览器进程里，它在解析 HTTP 响应时把 WebSocket 升级的 `101 Switching Protocols` 当成"非最终响应"丢掉响应头，只把后面的数据帧交给浏览器，于是浏览器拿到一段"没有状态行"的字节流，报 `ERR_INVALID_HTTP_RESPONSE`。

由于**每次连接都是独立的**，客户端重试即可规避。本次做了两级修复：

1. **单次连接内**：首次连接最多重试 20 次（无间隔），把 20% 的偶发失败压到可忽略；
2. **跨编辑会话**：修掉 `loader.js` 里"失败一次后 `ready` promise 被污染、后续点编辑根本不发起连接"的粘性问题（这正是"失败后必须刷新页面才能恢复"的原因）。

---

## 1. 现象

用户点击「编辑」进入 WYSIWYG（或行内编辑）时，**有时**能正常进入实时协作，**有时**失败：

```
WebSocket connection to 'ws://wiki-xc.mis.bcs:8080/xwiki/websocket/xwiki/netflux' failed:
Error during WebSocket handshake: net::ERR_INVALID_HTTP_RESPONSE

Uncaught (in promise) Error: Failed to join the realtime collaboration.
    at http://wiki-xc.mis.bcs:8080/xwiki/webjars/.../webjar.bundle.min.js:202:67
    at async Promise.allSettled (index 0)
```

表现与影响：

| 项 | 说明 |
|---|---|
| 触发时机 | 不确定，"有时候"；刷新页面后更容易出现 |
| **失败之后** | **同一页面内再点「编辑」一定还是失败**（连 WebSocket 都不会发起），只有刷新页面才能恢复（见 4.1） |
| 失败后果 | 实时工具栏不出现，编辑器**降级为单人编辑**（能正常保存，但不会与他人同步） |
| 数据风险 | 无。只是没进协作，不丢内容 |
| 影响范围 | 该机器上的所有浏览器（Chrome 4/20≈20%、Firefox 12/20≈60%） |

---

## 2. 调用链（失败发生在哪一环）

```
① 点击编辑
    └─ CKEditor 加载 xwiki-realtime 插件（plugin.js）
② enableRealtimeEditing() → loader.js
    ├─ REST：GET /rest/wikis/xwiki/spaces/…/pages/WebHome/channels   取频道信息
    └─ Netflux.connect(webSocketURL)
③ new WebSocket("ws://<host>:8080/xwiki/websocket/xwiki/netflux")
    └─ 新建 TCP + 发送 HTTP Upgrade 握手（Connection/Upgrade/Sec-WebSocket-Key/Version: 13）
④ 【中间链路】★ 本次故障点
    └─ 101 响应头被丢弃，只透传后面的 WebSocket 帧
⑤ Tomcat：WsFilter → WsServerContainer（校验 Key、协商 permessage-deflate）
⑥ DefaultWebSocketContext.initialize()：建 XWiki 执行上下文 + checkAuth 鉴权
⑦ 服务端写出 101 + Sec-WebSocket-Accept
⑧ NetfluxEndpoint.onOpen → Netflux.onOpen：创建 WsSession 与 LocalUser
⑨ 服务端立刻发送 IDENT 帧：[0,"","IDENT","<WsSession-id>"]
⑩ 浏览器侧：WebSocket onopen → netflux 收到 IDENT → network ready
⑪ joinAllUsers()：加入 All Users 频道 → 文档频道
⑫ 实时工具栏出现，开始同步
```

失败时 ⑩ 走不通：浏览器把 ⑨ 的帧当成 HTTP 响应体解析，报 `-370`，`loader.js` 抛出"Failed to connect to the Netflux WebSocket"，插件再包装成用户看到的 `Failed to join the realtime collaboration`。

关键代码位置：

| 环节 | 位置 |
|---|---|
| 编辑器插件 | `xwiki-platform-core/xwiki-platform-ckeditor/xwiki-platform-ckeditor-plugins/src/main/webjar/xwiki-realtime/plugin.js` |
| 连接/重连 | `xwiki-platform-core/xwiki-platform-realtime/xwiki-platform-realtime-webjar/src/main/webjar/loader.js` |
| 服务端端点注册 | `xwiki-platform-core/xwiki-platform-websocket/src/main/java/org/xwiki/websocket/internal/DefaultWebSocketContext.java` |
| netflux 服务端 | `xwiki-commons` 仓库：`xwiki-commons-core/xwiki-commons-netflux/…/NetfluxEndpoint.java`、`Netflux.java`（`onOpen` 里发 IDENT） |

---

## 3. 排查过程

### 3.1 第一份 net-export：服务端只"回了 60 字节"

Chrome `chrome://net-export/`（捕获模式 `Everything`，必须含原始字节）抓到的唯一一次 WebSocket 请求：

| 观测点 | 值 |
|---|---|
| TCP | 新建连接 `100.80.78.62:21459 → 100.94.68.160:8080`，`proxy_info: DIRECT` |
| 请求 | 1437 B，`GET /xwiki/websocket/xwiki/netflux HTTP/1.1`，头齐全、以 `\r\n\r\n` 结尾 |
| 响应 | **只有 60 B** |
| 错误 | `-370 ERR_INVALID_HTTP_RESPONSE` |

这 60 字节的十六进制开头是：

```
c1 3a 8a 36 d0 51 52 d2 51 f2 74 71 ...
```

`0xC1` = FIN + RSV1 + Text 的 **WebSocket 帧头**，`0x3A` = 负载 58 字节（2+58=60），RSV1 表示 permessage-deflate 压缩。解压后是：

```
[0,"","IDENT","1aa01070-8c0d-4b7b-95e7-e73ab18aba1b-269"]
```

这是 netflux 的 IDENT 消息，`-269` 是 Tomcat 的 `WsSession` 自增序号。**服务端显然已经把连接升级成功了**（否则不会有 IDENT），但浏览器收到的第一段字节里根本没有 `HTTP/1.1 101`。

同一份日志里，到该主机的 405 个请求中，**除这 1 次 WebSocket 外全部正常**（200/202/204），说明网络与服务器本身都没问题，出问题的只有"101 升级响应"这一种响应。

### 3.2 排除服务端

三条独立证据：

1. **Tomcat 的写入顺序是有保证的**：`UpgradeUtil.doUpgrade()` 设置 101 与响应头 → 请求处理结束时 `Http11Processor.endRequest()` 把响应写进 socket → 之后连接处理器才调用 `WsHttpUpgradeHandler.init()` → `onOpen()` → 发 IDENT。也就是说"帧先于 101"在服务端不可能发生。
2. **本地同版本 Tomcat 复测 43 次串行握手**（含带 Cookie 的场景），101 全部出现在响应的最前面。
3. **同一份日志里除 WebSocket 外的请求全部正常**，说明 Tomcat 本身没有在丢数据。

### 3.3 第二份 net-export：成功与失败"同框"

用户重新抓了一次，流程是：**第一次点编辑 → 成功进入协作；刷新页面 → 第二次失败**。同一份日志里有两个 WebSocket 请求，间隔 **2.5 秒**：

| | 第一次（成功） | 第二次（失败） |
|---|---|---|
| 请求 | 581 B | 581 B |
| 请求差异 | — | **只有 `Sec-WebSocket-Key` 不同**（随机值），其余逐字节相同 |
| 服务端返回 | **317 B** = 257 B 响应头 + 60 B 帧 | 浏览器只收到 **60 B** |
| 帧内容 | `IDENT …-3b2` | `IDENT …-3b3`（**紧邻的下一个会话号**） |
| 结果 | `ERR_WS_UPGRADE`（成功标志） | `ERR_INVALID_HTTP_RESPONSE (-370)` |

成功那次的响应头原文（正好 **257 字节**）：

```
HTTP/1.1 101 
Content-Script-Type: text/javascript
Upgrade: websocket
Connection: upgrade
Sec-WebSocket-Accept: K+EOJSQjNzEPiC8hVrvaPhD2iDw=
Sec-WebSocket-Extensions: permessage-deflate;client_max_window_bits=15
Date: Tue, 10 Nov 2026 08:36:19 GMT
```

结论：

- **不是服务端没处理**：会话号 `-3b2 → -3b3` 连续，说明同一个 JVM 紧接着又建了一个 WS 会话；
- **不是旧数据重放**：失败那帧是**新会话**的 IDENT；
- **不是请求内容触发**：两次请求只差一个随机 Key。

丢掉的字节数**恰好等于响应头长度**（257 B），且帧从一个干净的帧边界开始——这是"**会解析 HTTP 的中间件**"的特征，TCP 层丢包不会这么整齐。

### 3.4 定量对比实验：浏览器 vs 裸 socket

在**同一台机器、同一个 IP、同一个端点**上做对照（`ip:100.115.113.188:8080`）：

| 发起方 | 条件 | 失败率 |
|---|---|---|
| Chrome（页面里 `new WebSocket`） | 带 Cookie、页面有其余连接 | 4/20 = **20%** |
| Firefox（页面里） | 同上 | 12/20 = **60%** |
| 浏览器 | `about:blank`（无 Cookie、无页面并发） | 2/20 = **10%** |
| PowerShell 裸 socket | 无 Cookie | **0/300** |
| PowerShell 裸 socket | **带 JSESSIONID** | **0/300** |

PowerShell 脚本发的请求头里**User-Agent 就是 Chrome 的**、`Origin` 也是同一个源。所以：

- 排除 **Cookie/会话**（带 Cookie 依然 0 失败）
- 排除 **页面并发连接**（`about:blank` 仍然 2/20 失败）
- 排除 **请求内容/UA 触发的网络策略**（裸 socket 的请求头和浏览器几乎一样，却 0 失败）

**唯一剩下的差异变量：发起连接的那个进程。**

### 3.5 进程注入排查：定位到 DLP

在出问题的机器上列出浏览器进程里加载的非官方 DLL：

```powershell
Get-Process chrome,firefox -ErrorAction SilentlyContinue |
  ForEach-Object { try { $_.Modules } catch {} } |
  Where-Object { $_.FileName -and $_.FileName -notmatch 'Google\\Chrome|Mozilla Firefox' } |
  Select-Object -ExpandProperty FileName -Unique | Sort-Object
```

结果（浏览器进程里多出这些）：

```
C:\Program Files (x86)\TerminalDLP\Workspace1\bin\x64\AgentsLibrary64.dll
C:\Program Files (x86)\TerminalDLP\Workspace1\bin\x64\ExplorerAgent64.dll
C:\Program Files (x86)\TerminalDLP\Workspace1\bin\x64\FileDialogHelper64.dll
C:\Program Files (x86)\TerminalDLP\Workspace1\bin\x64\FileLogAgent64.dll
C:\Program Files (x86)\TerminalDLP\Workspace1\bin\x64\FuncAgent64.dll
C:\Program Files (x86)\TerminalDLP\Workspace1\bin\x64\PrinterAgent64.dll
```

这是**终端数据防泄漏（DLP）**客户端。它需要审计"浏览器有没有在往外传文件"，所以必须注入浏览器进程、在进程内解析 HTTP 请求/响应。`curl.exe`、`powershell.exe` 不在它的监控名单里，所以裸 socket 永远不失败。

---

## 4. 根因

> **DLP 在浏览器进程内解析 HTTP 响应时，没有把 `101 Switching Protocols` 当作"最终响应"处理**：它丢掉了状态行和响应头，把随后到达的 WebSocket 帧当作剩下的数据交给了浏览器。

为什么只有实时协作坏、其他功能全好：

| 流量类型 | HTTP 状态 | DLP 的处理 | 结果 |
|---|---|---|---|
| 普通页面/接口 | 200 / 202 / 204 | 正常解析，有 body、有 Content-Length/Transfer-Encoding | ✅ 正常 |
| WebSocket 升级 | **101** | 唯一一个"1xx 作为最终响应、且此后没有 HTTP body"的场景，被当成临时响应丢弃 | ❌ 响应头消失 |

为什么重试有效：失败是**每次连接独立**的（同一份日志里 2.5 秒内一次成功一次失败；同一页面连续 20 次里 4 次失败且与成功交替），重新建立一条新连接就能重新掷一次骰子。

### 4.1 放大因素：失败一次之后，页面内再也连不上（粘性失败）

除了 DLP 丢 101 这个主因，`loader.js` 自身还有一个放大问题，它正好解释了"失败之后怎么点都没用、非要刷新页面"：

```js
// loader.js（修复前）
toBeReady: function() {
  this.ready = this.ready.then(joinAllUsers);   // ← 在 rejected promise 上 .then，joinAllUsers 不会被调用
  return this.ready;
},

ready: joinAllUsers()                            // ← 模块加载时就开始第一次连接
```

第一次连接失败后 `this.ready` 变成 **rejected** 且永远不会恢复；此后每次点「编辑」都执行 `this.ready.then(joinAllUsers)`，由于 Promise 已 rejected，**`joinAllUsers` 根本不会被调用**，`toBeReady()` 立刻以原来的错误 reject——第二次、第三次点编辑都直接失败，连 WebSocket 请求都不会发出去。刷新页面等价于重建这个模块、重新初始化 `ready`，所以"刷新就好了"。

两者关系：**首次失败是概率问题（DLP，约 20%），失败之后的粘性是代码问题（必然）**。旧代码把两者叠加，才让人感觉"一坏就一直坏"。


---

## 5. 修复方法（本仓库已修改）

### 5.1 改动点

`xwiki-platform-realtime-webjar/src/main/webjar/loader.js` 的 `createNetwork()`：

- **改前**：第一次连接失败就置 `failed = true`，并通过 `webSocket._onident()` 这个 hack 强制 Netflux 停止重连，直接降级为单人编辑。
- **改后**：把"单次连接"抽成 `connectOnce()`，外层循环最多尝试 **20 次、无间隔**；任意一次成功立即返回；20 次全部失败才抛出原来的错误（编辑器照常降级）。

```diff
-    let failed = false;
-    const network = await Netflux.connect(realtimeConfig.webSocketURL, (url) => {
-      ...
-    });
-    if (failed) {
-      network.disconnect();
-      throw new Error("Failed to connect to the Netflux WebSocket. ...");
-    }
-    return network;
+    const maxAttempts = 20;
+
+    const connectOnce = async () => {
+      let failed = false;
+      const network = await Netflux.connect(realtimeConfig.webSocketURL, (url) => { ... });
+      if (failed) {
+        network.disconnect();
+        return null;
+      }
+      return network;
+    };
+
+    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
+      let network = null;
+      try {
+        network = await connectOnce();
+      } catch (e) {
+        console.debug(`[realtime] Netflux connection attempt ${attempt}/${maxAttempts} was rejected.`, e);
+      }
+      if (network) {
+        return network;
+      }
+      if (attempt < maxAttempts) {
+        console.warn(`[realtime] Failed to connect to the Netflux WebSocket (attempt ${attempt}/${maxAttempts}), ` +
+          'retrying...');
+      }
+    }
+
+    throw new Error("Failed to connect to the Netflux WebSocket. ...");
```

### 5.2 行为说明

| 项 | 说明 |
|---|---|
| 重试次数 | 20 次，**无间隔**（按需求） |
| 生效范围 | 只影响**首次连接**（`createNetwork()` 只在 `allRt.network` 为空时调用）；编辑中途断线仍走 Netflux 自身的重连逻辑 |
| 成功判据 | 收到服务端 IDENT（`_onident`），即 `Netflux.connect` 的 promise resolve |
| 失败兜底 | 20 次都失败 → 抛原错误 → 插件提示 `Failed to join the realtime collaboration` → 降级单人编辑，行为与改前一致 |
| 服务端开销 | 每次失败尝试会在服务端短暂建立一个 WsSession 随即关闭（`onOpen` → `onClose`），无残留；按 20% 失败率，平均每次进入协作约 1.25 次连接 |
| 控制台 | 每次失败打印 `[realtime] Failed to connect to the Netflux WebSocket (attempt n/20), retrying...`，便于线上观察 |

### 5.3 第二个改动：让失败后可以重试（粘性失败）

`toBeReady()` 在链式调用前先吞掉上一次的 rejection：

```diff
     toBeReady: function() {
-      this.ready = this.ready.then(joinAllUsers);
+      this.ready = this.ready.catch(error => {
+        console.debug('[realtime] The previous attempt to join the realtime session failed.', error);
+      }).then(joinAllUsers);
       return this.ready;
     },
```

效果：每次点「编辑」都会真正执行一遍 `joinAllUsers()`（`allRt.network` 为空时就会重新发起连接），而不是立刻拿到上一次的错误。配合 5.1 的 20 次重试，形成两级兜底：

| 层级 | 触发时机 | 作用 |
|---|---|---|
| 第一级 | 单次 join 内部 | 20 次立即重试，吃掉偶发的单次失败 |
| 第二级 | 每次点「编辑」 | 即使上一轮彻底失败，下一次点击也会重新连接，**不需要刷新页面** |

---

## 6. 部署方法

### 6.1 构建

```bash
mvn -s ~/.m2/settings-xwiki.xml -f pom.xml \
  -pl xwiki-platform-core/xwiki-platform-realtime/xwiki-platform-realtime-webjar -am \
  -Dxwiki.spoon.skip=true -Dlicense.skip=true -DskipTests=true -Dxwiki.checkstyle.skip=true install
```

产物：

```
xwiki-platform-core/xwiki-platform-realtime/xwiki-platform-realtime-webjar/target/xwiki-platform-realtime-webjar-18.1.0.jar
```

### 6.2 方式 A：整包部署（生产推荐）

改动会随 WAR/XIP 一起打包，按现有发布流程整体替换即可，不需要单独处理。

### 6.3 方式 B：只替换 webjar（本地/测试更快）

Realtime 的 webjar 有两种部署形态，**先确认你们的实例是哪种**：

```bash
# 1) 在 WEB-INF/lib 里？
ls $CATALINA_HOME/webapps/xwiki/WEB-INF/lib/ | grep realtime-webjar

# 2) 还是作为扩展装在 data/extension/repository？（本 fork 的本地实例是这种）
ls $XWIKI_DATA/extension/repository/ | grep realtime-webjar
```

- **WEB-INF/lib**：直接覆盖同名 jar。
- **extension/repository**：目录形如
  `data/extension/repository/org%2Exwiki%2Eplatform%3Axwiki-platform-realtime-webjar/18%2E1%2E0/`，
  里面的 `…-18.1.0.webjar` 就是产物（zip/jar 格式），覆盖它即可（先备份）。
  注意：同目录下的 `.xed` 是扩展描述符，覆盖前建议一并备份；如果启动后资源没变化，说明扩展管理器按描述符校验/回滚了，改走方式 A。

然后：

```bash
sh $CATALINA_HOME/bin/shutdown.sh
# 确认进程已退出（不要留下旧进程）
sh $CATALINA_HOME/bin/startup.sh
```

### 6.4 浏览器缓存

webjar 的 URL 是 `…/xwiki-platform-realtime-webjar/18.1.0/loader.js?r=1`，**版本号没变，`?r=1` 也不会变**，所以普通窗口很可能仍用旧缓存。验证时务必：

- 用**无痕窗口**，或
- F12 → Network 勾选 **Disable cache** 后强刷（Ctrl+F5）

---

## 7. 验证方法

### 7.1 本地验证重试逻辑（不依赖 DLP）

把 `realtimeConfig.webSocketURL` 临时指向一个**关闭的端口**（例如 `ws://127.0.0.1:1/xwiki/websocket/xwiki/netflux`），点编辑，观察控制台：

- 应依次打印 **19 条** `attempt 1/20 … retrying...`（第 20 次失败后不再打印）
- 最后弹出 `Failed to join the realtime collaboration`，编辑器降级为单人编辑
- 说明：循环生效、不会死循环、兜底行为未变

另外，重试循环本身用 Node 桩对象做过单元验证（`Netflux.connect` 用假实现替换）：

| 场景 | 结果 |
|---|---|
| 前 2 次失败、第 3 次成功 | 共 3 次尝试、2 次 disconnect、2 条 warn，返回可用的 network |
| 首次即成功 | 1 次尝试、0 条 warn，立即返回 |
| 全部失败 | 20 次尝试、20 次 disconnect、19 条 warn，最后抛出原错误（24 ms 内完成，无间隔） |

`toBeReady()` 的粘性失败也用 Node 桩对象复现并验证过（模拟"第一次连接失败 → 故障恢复 → 再次点编辑"）：

| 实现 | 故障中第 1 次点编辑 | 故障恢复后第 2 次点编辑（不刷新页面） |
|---|---|---|
| 修复前 | 失败（`joinAllUsers` 累计调用 1 次） | **仍然失败，且没有发起任何连接**（累计调用仍为 1 次） |
| 修复后 | 失败（累计调用 2 次） | **成功**（累计调用 3 次） |

### 7.2 线上验证（有 DLP 的机器）

1. 无痕窗口打开 wiki，F12 保持控制台可见；
2. 连续点「编辑」20 次（每次退出再进）；
3. 预期：
   - 全部成功进入实时协作；
   - 控制台可能偶尔出现 `[realtime] … retrying...`，但只要后续成功即可（这正是重试在起作用）。

参照数据（改前）：Chrome 4/20 失败、Firefox 12/20 失败。改后：单次失败率 20% 时，连续 20 次全部失败的概率可忽略。

---

## 8. 后续建议

| 方案 | 说明 | 优先级 |
|---|---|---|
| 本次客户端重试 | 已实施，能覆盖 DLP 的偶发丢包 | ✅ 已完成 |
| 向 IT/DLP 厂商报 bug | 根因在 DLP 的 HTTP 解析；修好后可去掉重试。证据见附录 A | 建议 |
| 站点加入 DLP 白名单 | 把 `wiki-xc.mis.bcs` / `:8080` 加入 DLP 审计排除项 | 建议（需 IT） |
| 迁移到 HTTPS / WSS | DLP 只能解析明文 HTTP；TLS 后大概率自动消失（除非做了中间人解密） | 备选 |

**不要**采用的做法：

- 关闭实时协作功能（因噎废食，且多人协作是本项目的核心诉求）；
- 在服务端改协议或加轮询兜底（服务端本来就是对的，改动大且收益低）；
- 自行卸载/停用 DLP（防篡改、合规风险）。

---

## 附录 A：关键证据数据

### A.1 两份抓包的对比

| 项 | 第一份 | 第二份 |
|---|---|---|
| 服务端 | `100.94.68.160:8080`（`wiki-xc.mis.bcs`） | `100.115.113.188:8080` |
| 客户端 | `100.80.78.62` | `100.80.78.62` |
| 抓包模式 | `Everything`（含原始字节） | `Everything` |
| 请求 | 1437 B | 581 B ×2（仅 Key 不同） |
| 响应 | 60 B（无响应头） | 成功 317 B（257 头 + 60 帧）／失败 60 B |
| 错误码 | `-370` | `-370` |

### A.2 对照实验数据（同一台机器、同一 IP）

| 实验 | 次数 | 失败 | 失败率 |
|---|---|---|---|
| Chrome（wiki 页面） | 20 | 4 | 20% |
| Firefox（wiki 页面） | 20 | 12 | 60% |
| 浏览器（about:blank） | 20 | 2 | 10% |
| PowerShell 裸 socket（无 Cookie） | 300 | 0 | 0% |
| PowerShell 裸 socket（带 JSESSIONID） | 300 | 0 | 0% |
| 本地 Tomcat 同版本串行握手 | 43 | 0 | 0% |

### A.3 常用命令

```powershell
# 1) 看浏览器里被注入了什么
Get-Process chrome,firefox -ErrorAction SilentlyContinue |
  ForEach-Object { try { $_.Modules } catch {} } |
  Where-Object { $_.FileName -and $_.FileName -notmatch 'Google\\Chrome|Mozilla Firefox' } |
  Select-Object -ExpandProperty FileName -Unique | Sort-Object

# 2) 哪些进程加载了 DLP 模块
tasklist /m AgentsLibrary64.dll

# 3) 裸 socket 握手探测（脚本见同目录 probe-ws.ps1）
powershell -ExecutionPolicy Bypass -File probe-ws.ps1 -HostName 100.115.113.188 -Count 300
```

```js
// 4) 浏览器控制台：连续 20 次 WebSocket 握手，统计失败率
(async () => {
  const url = 'ws://100.115.113.188:8080/xwiki/websocket/xwiki/netflux';
  let fail = 0;
  for (let i = 0; i < 20; i++) {
    const ok = await new Promise(r => {
      const ws = new WebSocket(url);
      ws.onopen = () => { ws.close(); r(true); };
      ws.onerror = () => r(false);
      setTimeout(() => r(false), 3000);
    });
    if (!ok) fail++;
    console.log(i, ok ? 'ok' : 'FAIL');
    await new Promise(x => setTimeout(x, 300));
  }
  console.log('失败', fail, '/ 20');
})();
```

### A.4 抓包时的注意事项

- `chrome://net-export/` 必须选择 **Include raw bytes (will include cookies and credentials)**，否则日志里没有 `SOCKET_BYTES_RECEIVED`，看不到真实字节；
- 该模式会记录 Cookie / `JSESSIONID` / `LtpaToken`，属于敏感文件，只在内部传递；
- 抓包期间只保留 wiki 标签页，复现后立刻 Stop，避免文件过大（默认没有上限，可用启动参数 `--net-log-max-size-mb=300`）。

---

## 附录 B：术语

| 术语 | 含义 |
|---|---|
| `101 Switching Protocols` | WebSocket 握手成功的响应；整条链路上唯一"1xx 作为最终响应"的场景 |
| `Sec-WebSocket-Key` / `Accept` | 握手随机数与服务端应答（`base64(SHA1(key + 固定 GUID))`），用于确认对方真的懂 WebSocket |
| Netflux | XWiki 实时协作的传输层协议；连接建立后服务端先发一条 `IDENT`（带会话 id） |
| `IDENT` | 服务端 `Netflux.onOpen()` 立即发送的第一条消息，格式 `[0,"","IDENT","<WsSession-id>"]` |
| `WsSession-id` | Tomcat 生成的 WebSocket 会话 id，形如 `<UUID>-<自增序号>`（十六进制） |
| `permessage-deflate` | WebSocket 消息压缩扩展；帧头 `0xC1` 的 RSV1 位表示该帧被压缩 |
