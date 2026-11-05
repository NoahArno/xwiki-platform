# 页面短链（Confluence 风格 pageId 分享）设计

日期：2026-11-05
状态：已评审，已实施

## 1. 背景与目标

现状：XWiki 页面链接是 `/xwiki/bin/view/<空间>/<页面>`，中文页面名与嵌套空间会被百分号编码，一段链接动辄上百字符；页面移动/重命名后路径变化，旧链接直接失效。用户习惯与 Confluence 一致——**直接复制浏览器地址栏**分享，因此光有一个"复制链接"按钮不够，地址栏本身必须是短链。

目标：

1. 每篇页面有一个稳定、短的标识，链接形如 `https://wiki.example.com/xwiki/p/7fK2mQa`。
2. 打开页面后地址栏自动变成短链，`Ctrl+C` 复制地址栏即得到短链。
3. 页面重命名/移动后短链继续有效；删除进回收站再恢复后也继续有效。
4. 权限模型不变：短链只是"另一个入口"，能否查看仍由页面权限决定。

非目标：

- 不做附件、历史版本、评论的短链（锚点 `#hash` 由浏览器天然兼容）。
- 不做有效期、密码、对外公开分享。
- 不改变页面渲染链路与页面内部链接的生成方式。

## 2. 关键事实（已验证）

- XWiki **没有** Confluence 那种自增 `pageId`。`xwikidoc.XWD_ID` 是 `MD5(空间.页面[.语言])` 截断出的 long，虽然是主键，但 `renameXWikiDoc` 是"复制新文档 + 删旧文档"，改名后 id 会变，不能直接当稳定标识。
- 文档上的 XObject 会随文档一起被改名/移动（`cloneRename`）、复制、删除、回收站恢复，因此把短码挂在 XObject 上可以零成本获得"改名不失效"。
- 字符串型对象属性存在 `xwikistrings.XWS_VALUE`，该列有索引，按短码反查是索引查询。
- 保存文档时 `XWiki#saveDocument` 用 `om.notify(event, document, context)` 通知监听器，`source` 就是待保存的 `XWikiDocument`，因此监听器可以在同一次保存里加对象，不额外产生修订记录。
- 复制页面走 `CopyJob`，副本会带着源页面的 XObject 一起复制，需要在创建事件里检测短码冲突并重新分配。

## 3. 数据模型

新增 XClass `XWiki.ShortLinkCodeClass`（隐藏页）：

| 属性 | 类型 | 说明 |
|---|---|---|
| `code` | String(12) | 8 位短码，必填 |
| `created` | Date | 分配时间，用于排障与"保留最早一条" |

每篇文档挂 0 号对象，短码与文档生命周期绑定。

短码字符集：`23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz`（58 个，去掉 `0 O 1 l I`），长度 8，空间约 `1.28e14`。分配后不回收、不复用。

## 4. 短码分配

| 时机 | 行为 |
|---|---|
| 文档首次保存（`DocumentCreatingEvent`） | 无对象则新增；对象存在但短码已被**其它文档**占用（复制/XAR 导入）则重新分配。与首次保存同一版本，不额外产生修订 |
| 文档更新（`DocumentUpdatingEvent`） | 无对象则补发，存量页面靠日常编辑自愈 |
| 存量回填 | `tools/shortlink/backfill.groovy`：分批遍历、幂等、支持 dry-run、输出统计；每个缺码页面加一条"分配短链编号"的修订记录 |

分配流程：随机生成 → XWQL 查重 → 冲突则重试（最多 5 次）→ 冲突 5 次抛异常（监听器内只记日志，不影响保存）。

## 5. URL 与服务端行为

- `GET|HEAD /xwiki/p/{code}`，新 servlet `ShortLinkServlet`（照 `OALoginServlet` 的方式注册到 `web.xml`，自行初始化 XWiki 上下文）。
- 处理流程：
  1. 解析 `code`，按 `XWiki.ShortLinkCodeClass` 反查文档引用；查不到 → 404 友好页。
  2. 未登录（`context.getUserReference() == null`）→ 302 到登录页，`xredirect` 为原短链。
  3. 已登录但无 `view` 权限 → 404，不通过 `Location` 泄露页面路径。
  4. 有权限 → `302` 到 `doc.getURL("view")` + 原 query string；浏览器自动保留 `#hash`。
- 响应头：`Cache-Control: no-cache`（撤销短码后立即生效）、`X-Robots-Tag: noindex`。
- 只接受 GET/HEAD；其它方法返回 405。
- 短链不写 cookie、不做重定向链（一次 302 到目标）。

## 6. 前端行为

1. **地址栏替换**：在 `htmlheader.vm`（每个页面都会渲染）内联一段脚本，通过 `$services.shortlink.getCode()` 取码，满足以下全部条件时执行 `history.replaceState`，保留 `location.hash`：
   - 当前动作是 `view`；
   - 无 `xpage`、`viewer`、`rev`、`xredirect` 参数；
   - 页面有短码；
   - 当前路径不以 `/p/` 开头。
2. **复制链接菜单项**：在"更多操作"菜单中、"邮件分享"旁边加一项"复制链接"，服务端渲染时直接算好绝对短链；点击用 Clipboard API 复制，失败回退 `document.execCommand('copy')`，并提示"已复制"。
3. 页面无短码时，菜单项不渲染，避免首屏写库。

## 7. 边界情况

| 场景 | 行为 |
|---|---|
| 重命名 / 移动 | 对象随文档迁移，短链不变 |
| 复制页面 | 创建事件检测到短码冲突，副本重新分配 |
| XAR 导入 | 同上（导入的文档带原短码时重新分配） |
| 删除 → 回收站 → 恢复 | 对象随文档走，恢复后短链恢复可用 |
| 翻译页面 | XObject 不区分语言，短码按页面共用一份；打开后由 XWiki 按阅读者语言显示对应翻译 |
| 跨 wiki | 短码全局唯一；解析限定当前 wiki |
| 老长链 | 完全不变，继续可用 |
| JS 被禁用 | 地址栏不替换，页面其余功能不受影响（XWiki 本身重度依赖 JS，不做额外兜底） |

## 8. 测试

单元测试：

- 短码生成：字符集、长度、格式校验。
- 分配：无对象新增、已存在不重复分配、短码被其它文档占用时重新分配、重试耗尽抛异常。
- 解析：命中、未命中、空码。
- 监听器：创建、更新、复制冲突三个分支。
- Servlet：未登录跳登录、无权限 404、正常 302 且保留 query string、非 GET 返回 405。

手工验收：

1. 打开任意老页面，地址栏变成 `/xwiki/p/xxxxxxxx`。
2. 复制地址栏，在隐身窗口打开 → 未登录跳到登录页，登录后回到该页面。
3. "更多操作 → 复制链接"粘贴出来是绝对短链。
4. 页面改名后用旧短链访问 → 正常打开新路径。
5. 复制页面 → 两个页面短链不同，各自打开正确。
6. 无权限用户访问短链 → 404，不出现目标路径。
7. 原有长链访问不受影响。
8. 回填脚本重复执行 → 第二次 0 条新增。

## 9. 部署

1. 新增模块 `xwiki-platform-core/xwiki-platform-shortlink/xwiki-platform-shortlink-default`（JAR），注册到
   `xwiki-platform-core/pom.xml` 与 `xwiki-platform-distribution-war-dependencies/pom.xml`。
2. `web.xml` 增加 `ShortLinkServlet` 的 `<servlet>` 与 `/p/*` 映射（需重新打 WAR 或更新已部署的 `web.xml`）。
3. 修改 `htmlheader.vm`（地址栏脚本）与 `menus_content.vm`（"复制链接"菜单项），随
   `xwiki-platform-flamingo-skin-resources` 一起打包；本地化 key 加在 `ApplicationResources*.properties`。
4. 重启后执行 `tools/shortlink/backfill.groovy`（管理员、programming rights）完成存量回填。
5. 抽查 10 条短链与 10 条老长链。

## 10. 后续可选（不在本期）

- 短链撤销/重发（删对象或换码即可，做一个后台页）。
- 短链访问统计、二维码。
- 邮件分享正文改用短链。
