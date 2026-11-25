# 实时协作 A/B 对比：5 人中文输入 + 不定期 Ctrl+S

> 日期：2026-11-25
> 目的：按用户要求，对「优化前」和「优化后」两种实时协作实现做同条件对比，验证 5 个用户各自的输入词在最终页面中是否完整。
> 结论：**优化前 2 轮分别丢失 8/80、7/80 个词；优化后 2 轮均为 0/80 丢失。**
> 相关根因与修复：[实时协作版本被覆盖与中文输入法卡顿修复.md](实时协作版本被覆盖与中文输入法卡顿修复.md)
> 原始数据：`tools/realtime-playwright/ab-ime-compare/results/`

---

## 1. 对比对象

| 组 | 代码 | 说明 |
| --- | --- | --- |
| 优化前（baseline） | `noah` HEAD `d92e6f8449b` | 线上此前版本：含 9c7581 的"组字整段暂停"、无保存前收敛、合并失败静默取远端、无大页面性能优化 |
| 优化后（fixed） | `fix/realtime-save-safety` HEAD `e45ecb4623c` | 保存前强制收敛 + `previousVersion` 门控 + 合并失败保留本地 + 合入性能优化 |

XWiki 18.1.0 + Tomcat 11，同一台机器、同一个页面模板、同一套 Playwright 脚本，只替换
`realtime-wysiwyg-webjar` 与 `realtime-webjar` 两个 bundle 后重启。

## 2. 测试方法（与要求一致）

- **5 个用户同时**：5 个独立浏览器上下文，登录同一 XWiki，打开同一个 `?editor=wysiwyg` 页面，
  进入同一个实时会话；
- **每人独立词表**：`甲001词`~`甲016词`、`乙001词`~`乙016词`、…… 共 5×16=80 个唯一中文词；
- **中文输入法过程**（非粘贴）：用 CDP 模拟 IME——
  1. `Input.imeSetComposition({text:'ce'})` → 触发 `compositionstart` / `compositionupdate`（拼音阶段）；
  2. 等待 80~200ms；
  3. `Input.insertText({text:'甲001词'})` → 提交中文并触发 `compositionend`；
  事件序列已用页面监听验证：`compositionstart → compositionupdate → input → compositionupdate →
  textInput → input → compositionend`；
- **不定期 Ctrl+S**：每人每输入 4 个词按一次 `Ctrl+S`（在本 fork 中绑定"保存并离开编辑页"），
  脚本检测到页面离开编辑态后自动重新进入编辑页、重新加入实时会话，继续输入；每人共 4 次保存；
- **结束校验**：全部用户停止后等待 8 秒让同步/自动保存收敛，再从 REST 读取服务器最新内容，
  逐个检查 80 个词是否全部存在；同时记录每轮保存后的版本号与当时的缺失词。

词表固定在代码里，baseline 与 fixed 完全一致；每轮使用独立的新页面（`AB-Baseline`、
`AB-Baseline2`、`AB-Fixed`、`AB-Fixed2`），避免上一轮内容污染。

## 3. 结果

### 3.1 总览

| 轮次 | 组 | 最终存在 | 丢失 | 用时 | 保存次数 | 最终版本 |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| 第 1 轮 | 优化前 baseline | **72/80** | 8 | 84.3s | 20 | 13.1 |
| 第 2 轮 | 优化前 baseline2（同脚本复跑） | **73/80** | 7 | 76.6s | 20 | 16.1 |
| 第 1 轮 | 优化后 fixed | **80/80** | 0 | 99.2s | 20 | 17.1 |
| 第 2 轮 | 优化后 fixed2（复跑） | **80/80** | 0 | 98.3s | 20 | 17.1 |

### 3.2 丢失明细

**baseline（第 1 轮）**

```
missing: 甲005词 甲006词 甲007词 甲008词  丁013词 丁014词 丁015词 丁016词
```

**baseline2（第 2 轮，同一脚本）**

```
missing: 乙014词 乙015词 乙016词  戊005词 戊006词 戊007词 戊008词
```

**fixed / fixed2**

```
missing: （无）
```

### 3.3 丢失发生在什么时候（baseline2 时间线节选）

| 用户 | 保存点 | 版本 | 保存时已缺失的词 |
| --- | --- | --- | --- |
| 戊 | 输入 12 个词后 Ctrl+S | 4.1 | 戊005~008（此后一直未恢复） |
| 乙 | 最后 16 个词后 Ctrl+S | 16.1 | 乙014~016（本次保存返回成功、页面已离开编辑态，但内容里没有最后 3 个词） |
| 丙 | 输入 8 个词后 Ctrl+S | 7.1 | 丙005~008（**后续又被同步回来**，属"暂时消失"） |
| 丁 | 最后 16 个词后 Ctrl+S | 10.1 | 丁013~016（第 1 轮中同样的位置丢失） |

两类现象与用户反馈完全对应：

1. **永久丢失**：某人保存时用旧 DOM 覆盖了别人刚保存/正在保存的内容（戊、乙、丁）；
2. **暂时丢失后恢复**：远端内容被覆盖后，又被其他客户端的后续同步带回（丙），用户观感就是
   "字闪了一下没了/要重打"。

### 3.4 过程观察

- baseline 的 20 次 Ctrl+S 中，有多次"按了没离开编辑页"（第 1 轮 8 次、第 2 轮 2 次），
  期间版本号仍会被其他客户端推进；fixed 也有类似情况（每轮 4 次左右需要重按），
  但 fixed 的保存会先等待本地内容与实时文档收敛，因此不会写入旧内容。
- 两组的 5 个用户都没有出现 `previewDiffModal`（合并冲突弹窗），说明 baseline 的丢失是
  **静默覆盖**，当场没有任何提示——正是用户"保存了，过会再看回到原样"的体验。
- fixed 用时略长（约 +25%），主要花在保存前等待组字结束、应用远端改动、`onSettle` 上；
  这是用少量保存延迟换内容正确性。
- 两组都没有出现 `Failed to perform 3-way merge` 或 `Unexpected remote content`（页面控制台采集）。

## 4. 结论

在同一页面、5 个用户、各自中文词表、模拟输入法、每人 4 次 Ctrl+S 的条件下：

- **优化前**：两轮均丢失内容（8/80、7/80），且丢失是静默的，与线上反馈一致；
- **优化后**：两轮均 80/80 完整，没有静默覆盖，没有需要人工处理的冲突弹窗。

修复有效的直接证据是：baseline 中 `戊005~008` 在保存后永久消失、`乙014~016` 在"保存成功"后
消失；fixed 中相同位置、相同操作时序均保留。

## 5. 复现方式

脚本与原始 JSON 都在 `tools/realtime-playwright/ab-ime-compare/`：

```bash
cd tools/realtime-playwright/ab-ime-compare
node prepare.mjs --ref Sandbox/AB-Fixed --cookie <JSESSIONID>
node run.mjs --label fixed \
  --url "http://localhost:8080/xwiki/bin/edit/Sandbox/AB-Fixed?editor=wysiwyg" \
  --ref Sandbox/AB-Fixed --cookie <JSESSIONID> \
  --users 5 --tokens 16 --save-every 4 --out results/result-fixed.json
```

切换 baseline/fixed bundle 可用同目录的 `deploy.sh`（路径按环境调整）。

## 6. 限制

- 单机、headless Chromium，CDP 模拟输入法与搜狗/微软拼音的真实时序不完全一致；但组字
  事件、提交顺序与真实输入法一致，且两轮结论稳定；
- 5 个用户共用 `admin` 账号（实时会话按页面会话 id 区分，不影响同步逻辑）；
- 测试页仅约 500 字节，未覆盖大页面（宏/表格）下的性能差异；性能数据见
  `docs/20261111update/协同编辑卡顿性能优化.md`；
- 丢失与否带随机性（取决于保存与同步的时序），因此做了两轮；若需要更高置信度，可把
  `--tokens` 提高到 32 或增加轮次。
