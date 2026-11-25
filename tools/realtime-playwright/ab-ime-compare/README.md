# A/B 实时协作中文输入对比（5 用户 + Ctrl+S）

用于对比「优化前 / 优化后」在 5 人同时中文协同编辑时的内容丢失情况。结论与数据见
`docs/20261125update/实时协作5人中文输入A-B对比.md`。

## 测试做了什么

- 5 个独立的 Playwright 浏览器上下文（同一 XWiki 页面、同一实时会话）；
- 每个用户有自己的中文词表：`甲001词`…`甲016词`、`乙…`、`丙…`、`丁…`、`戊…`；
- 输入不是粘贴，而是用 CDP `Input.imeSetComposition` + `Input.insertText` 模拟中文输入法：
  先产生 `compositionstart/update`（拼音），再提交中文词（`compositionend`）；
- 每人每输入 4 个词按一次 `Ctrl+S`（保存并离开编辑页），脚本自动重新进入编辑页继续；
- 全部结束后从 REST 读取服务器最新内容，检查 80 个词是否全部存在。

## 运行

依赖 `tools/realtime-playwright/node_modules`（Playwright）。

```bash
cd tools/realtime-playwright/ab-ime-compare
node prepare.mjs --ref Sandbox/AB-Baseline --cookie <JSESSIONID>
node run.mjs \
  --label baseline \
  --url "http://localhost:8080/xwiki/bin/edit/Sandbox/AB-Baseline?editor=wysiwyg" \
  --ref Sandbox/AB-Baseline \
  --cookie <JSESSIONID> \
  --users 5 --tokens 16 --save-every 4 \
  --out results/result-baseline.json
```

`deploy.sh` 是本地 A/B 时切换两个 bundle（baseline / fixed）+ 重启 Tomcat 的辅助脚本，
其中的路径（Tomcat、jar 位置）需要按实际环境修改。

## 参数

| 参数 | 说明 |
| --- | --- |
| `--users` | 并发用户数，默认 5 |
| `--tokens` | 每人词数，默认 16（5×16=80） |
| `--save-every` | 每输入多少个词按一次 Ctrl+S，默认 4 |
| `--ref` | 页面引用 `Space/Page`，用于 REST 校验 |
| `--out` | 结果 JSON 路径 |

## 结果文件

`results/` 下保存了初测（5×16，2 轮）的原始 JSON；`results/high-confidence/` 是高置信度复测
（5×32，每组 3 轮，每组 480 词）的原始 JSON，包含每个用户输入了哪些词、每轮 Ctrl+S 的版本号与
当时的缺失词、最终缺失列表、控制台错误等。
