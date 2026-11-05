# 页面短链（/xwiki/p/{code}）

给页面一个稳定、短的分享链接，替代 `/xwiki/bin/view/空间/页面` 这种又长又带中文百分号编码的地址。

- 设计文档：`docs/superpowers/specs/2026-11-05-shortlink-design.md`
- 短链形式：`https://wiki.example.com/xwiki/p/7fK2mQa`
- 页面打开后地址栏自动换成短链，直接复制地址栏即可分享；"更多操作"里也有"复制链接"。

## 部署

1. 构建并部署 `xwiki-platform-shortlink-default` 的 JAR 到 `WEB-INF/lib/`。
2. 部署包含新 servlet 的 `web.xml`（`/p/*` 映射）。
3. 部署包含菜单项与地址栏脚本的 `xwiki-platform-flamingo-skin-resources`。
4. 重启 XWiki。首次启动会自动创建 `XWiki.ShortLinkCodeClass`。
5. 跑一次存量回填（见下）。

## 存量回填

把 `backfill.groovy` 全文粘进一个 wiki 页面（`{{groovy}}` 宏，需要 programming rights），
先保持 `dryRun = true` 看统计，确认后改成 `false` 再保存。

可重复执行：已有短码的页面会被跳过。

也支持用 URL 参数分段执行（脚本里 `dryRun` 默认 true）：

```
?dryRun=false              # 真正写入
?dryRun=false&max=300      # 本次最多处理 300 个页面
?dryRun=false&offset=300   # 从第 300 个页面开始
```

## 行为说明

| 场景 | 行为 |
|---|---|
| 新页面 | 首次保存时自动分配短码，不额外产生修订 |
| 改名 / 移动 | 短码随页面对象迁移，旧短链继续可用 |
| 复制页面 | 副本检测到短码冲突后自动换新码 |
| XAR 导入 | 同上 |
| 删除 → 恢复 | 短码随文档进回收站，恢复后继续可用 |
| 存量翻译页 | 回填只处理默认语言文档；翻译页在首次保存时会自动补码 |
| 无 view 权限 | 已登录返回 404；未登录跳登录页，登录后回到该短链 |
| 撤销短链 | 删除页面上的 `XWiki.ShortLinkCodeClass` 对象（或改 code） |

## 排障

- 页面地址栏没变短：确认页面有 `XWiki.ShortLinkCodeClass` 对象且 `code` 非空，必要时重跑回填。
- 短链 404：确认 `code` 是否正确、页面是否存在；短码区分大小写。
- 想看某个短码指向哪：`services.shortlink.resolve('7fK2mQa')`。
