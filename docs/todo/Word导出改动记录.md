# Word（DOCX）导出 —— 改动记录与待办

> 状态：**方案已验证，源码已回退，内网未部署**
> 记录日期：2026-12-08（实施与验证：2026-11-24）
> 适用版本：XWiki 18.1.0（本 fork）
> 配套文档：[Word导出部署手册.md](../v2/Word导出部署手册.md)

---

## 1. 结论摘要

| 项 | 内容 |
|---|---|
| 能力 | 页面「更多操作 → 导出」新增 **Word (DOCX)**，产出可在 Word 中继续编辑的 `.docx` |
| 关键依赖 | 服务器上必须运行 headless LibreOffice；XWiki 把页面渲染成 HTML 后交给它转换 |
| 代码改动量 | 3 个文件，**零 Java 改动**；后端的 docx 格式支持本来就有 |
| 主要成本 | 在服务器安装/托管 LibreOffice（离线环境要带依赖包） |
| 当前状态 | 本地 macOS 全链路验证通过；源码已 `git checkout` 回退；内网待按手册实施 |

一句话原理：**XWiki 不生成 docx**，它调用 LibreOffice 做 HTML → DOCX 转换；没有 Office Server 时，菜单里连 ODT/RTF 都不会显示。

---

## 2. 背景

改造前，普通用户在导出弹窗里只能看到 PDF（管理员还能看到 HTML、XAR）。ODT、RTF 两个「Word 相关」入口在模板里是存在的，但被条件隐藏：

```velocity
'enabled': $services.officemanager.isConnected()
```

现场 `xwiki.properties` 中 `openoffice.autoStart=false` 且未配置服务地址，所以 `isConnected()` 恒为 false，入口不渲染。

需求：导出的 Word 要能**继续编辑**（不只是能打开），因此选择「LibreOffice 转换」而不是「纯 Java 拼 docx」。

---

## 3. 方案说明

### 3.1 为什么用 LibreOffice

XWiki 的 `OfficeExporter` 把页面渲染成 HTML，再通过 JODConverter（已随 `xwiki-platform-office-importer` 打包）调用 soffice 的 UNO 接口，按目标扩展名写出文件。LibreOffice 的 Writer 能把 HTML 转成结构化的 `.docx`（标题、段落、表格、图片、列表），编辑体验接近原生。

### 3.2 为什么不需要改 Java

`ExportAction` 对非 PDF 格式统一走：

```
ExportAction.export(format) → OfficeExporter.getExportType(format)
  → OfficeServer.getConverter().getDocumentFormat(fileName)
  → JODConverter 格式注册表
```

JODConverter 4.4.11 自带的注册表里已经有 docx：

```json
{
  "name": "Microsoft Word 2007-2013 XML",
  "extensions": ["docx"],
  "mediaType": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "inputFamily": "TEXT",
  "storeProperties": { "TEXT": { "FilterName": "MS Word 2007 XML" } }
}
```

所以 `format=docx` 天然可用，缺的只是**菜单入口**和**文案**。

### 3.3 部署形态（服务端）

| `openoffice.serverType` | 含义 | 本项目结论 |
|---|---|---|
| `0` | XWiki 自己拉起/停止 soffice | 可用，本地 macOS 即用此方式 |
| `1` | 连接本机已运行的 soffice | 内网推荐，配 systemd |
| `2` | 远程主机 | **当前版本不支持**，会报 `Invalid office server configuration` |

`autoStart` 必须为 `true`，否则 XWiki 启动时不会去连接，导出入口一直隐藏。

---

## 4. 代码改动（已回退）

> 以下内容已从工作区回退；重新应用时按本节 + 手册第 6 节操作。

### 4.1 `export_modal.vm`

路径：

```
xwiki-platform-core/xwiki-platform-flamingo/xwiki-platform-flamingo-skin/
  xwiki-platform-flamingo-skin-resources/src/main/resources/flamingo/export_modal.vm
```

在 `pdfFOP` 条目之后、`odt` 条目之前插入：

```velocity
    }, {
      'id': 'org.xwiki.platform.template.exportFormats.docx',
      'parameters': {
        'label': 'Word (DOCX)',
        'hint': $services.localization.render('core.exporter.formats.docx.hint'),
        'icon': 'file-word',
        'category': 'office',
        'url': $doc.getURL('export', "format=docx&$!request.getQueryString()"),
        'multipage': false,
        'enabled': $services.officemanager.isConnected()
      }
    }, {
```

注意插入时保持 JSON 结构：前一个条目以 `}` 结尾，插入块以 `}, {` 开头、以 `}, {` 结尾，与现有 ODT/RTF 条目风格一致。

### 4.2 `ApplicationResources.properties`

路径：`xwiki-platform-core/xwiki-platform-oldcore/src/main/resources/ApplicationResources.properties`

在 `core.exporter.formats.pdfFOP.hint` 之后新增一行：

```properties
core.exporter.formats.docx.hint=Export as Microsoft Word (DOCX) using the Office Server
```

### 4.3 `ApplicationResources_zh.properties`

路径：`xwiki-platform-core/xwiki-platform-oldcore/src/main/resources/ApplicationResources_zh.properties`

在 `core.exporter.formats.pdfFOP.hint` 之后新增一行（**必须保持 `\uXXXX` 转义**，properties 按 ISO-8859-1 读取）：

```properties
core.exporter.formats.docx.hint=\u4F7F\u7528Office\u670D\u52A1\u5668\u5BFC\u51FA\u4E3AWord\uFF08DOCX\uFF09
```

### 4.4 无 Java 改动

`ExportAction`、`OfficeExporter`、`DefaultOfficeConverter`、`DefaultOfficeServer` 均未修改。

---

## 5. 本地验证记录（macOS，2026-11-24）

环境：

| 项 | 值 |
|---|---|
| 系统 | macOS 26.5（arm64） |
| LibreOffice | 25.8.7.3，`/Applications/LibreOffice.app` |
| Tomcat | 11.0.22（`~/programer/software/xwiki/apache-tomcat-11.0.22`） |
| 运行时 JDK | Corretto 25.0.3 |
| 构建 JDK | Microsoft 21.0.12（XWiki 18.1 enforcer 要求 ≥ 21，JDK 17 会被拒绝） |

生效配置（`WEB-INF/xwiki.properties`）：

```properties
openoffice.serverType = 0
openoffice.serverPorts = 8100
openoffice.autoStart = true
openoffice.homePath = /Applications/LibreOffice.app/Contents
```

验证结果：

| 检查 | 结果 |
|---|---|
| soffice 监听 | `127.0.0.1:8100` LISTEN，日志 `Open Office instance started.` |
| `?format=docx` | 200，`application/vnd.openxmlformats-officedocument.wordprocessingml.document`，文件名 `.docx` |
| 文件合法性 | `file` 识别为 Microsoft OOXML；可被 LibreOffice 重新打开并转 PDF |
| 中文内容 | 标题、正文、表格、列表正常，无乱码 |
| 菜单 | 出现「Word (DOCX)」，中文提示「使用Office服务器导出为Word（DOCX）」正常渲染 |
| 附带 | ODT、RTF 同时可用（此前被隐藏） |

转换命令的坑：直接用 `--convert-to docx` 在部分版本会报 `no export filter`，必须显式指定过滤器：

```bash
soffice --headless --norestore --convert-to "docx:MS Word 2007 XML" --outdir /tmp /tmp/test.html
```

---

## 6. 本地回退记录（2026-12-08）

| 对象 | 处理 |
|---|---|
| 仓库源码 3 个文件 | `git checkout --` 回退，工作区无 Word 导出改动 |
| 部署的 `xwiki-platform-flamingo-skin-resources-18.1.0.jar` | 已还原为备份中的原版 |
| 解压目录 `skins/flamingo/export_modal.vm` | 已还原为原版 |
| `WEB-INF/xwiki.properties` | 已还原（去掉 4 行 openoffice 配置） |
| `xwiki-platform-oldcore-18.1.0.jar` | **未改动**（2026-12-01 已被另一次部署替换为不含 docx 文案的版本） |
| LibreOffice | **保留安装**，后续重启可直接复用 |
| 备份目录 | `~/programer/software/xwiki/backup/word-export-20261124-094415/` |

> 教训：i18n（在 oldcore jar 里）和皮肤（`export_modal.vm`）必须**同时**部署、同时还原。中途只替换其中一个，会出现「菜单有 Word 但提示显示原始 key `core.exporter.formats.docx.hint`」的半残状态。本次回退前就是这个状态（oldcore jar 在 2026-12-01 被另一次部署换掉，皮肤还留着 Word 入口）。

回退后验证：

| 检查 | 结果 |
|---|---|
| Tomcat | 单实例（清理了 3 个残留进程后重启） |
| `:8080` | 200，首页 71 KB 正常渲染 |
| Embedded Solr | `Started embedded Solr server.` 正常 |
| 导出菜单 | 无「Word (DOCX)」，无原始 key；PDF 入口正常 |
| PDF 导出 | 200，`application/pdf`，3 页 |
| `:8100` | 已释放，无 soffice 进程 |

> 附带发现：重启前机器上残留了 **3 个** XWiki Tomcat 进程（最早一个从 12-04 起就没退出），它们抢同一个 Solr 索引目录，导致新实例 Solr 初始化失败、首页首次请求卡 60 秒。已全部终止后只启一个实例，Solr 恢复正常。以后重启务必确认 `pgrep -f catalina.base=...xwiki` 只有 1 个进程。

---

## 7. 内网部署待办（Kylin V10 aarch64）

详细步骤见 [Word导出部署手册.md](../v2/Word导出部署手册.md)，这里只留检查项：

- [ ] 确认 `uname -m` = aarch64、`ldd --version` ≥ 2.28、`/etc/kylin-release`
- [ ] 安装 LibreOffice（优先 `yum install libreoffice-writer libreoffice-core`）
- [ ] 安装/确认中文字体（`fc-list :lang=zh`）
- [ ] 用 `soffice --headless --convert-to "docx:MS Word 2007 XML"` 验证转换
- [ ] 配置 systemd 常驻（`127.0.0.1:8100`，`SAL_USE_VCLPLUGIN=svp`，独立 profile）
- [ ] 改 `xwiki.properties`：`serverType=1`、`serverPorts=8100`、`autoStart=true`
- [ ] 处理 Tomcat 与 LO 的启动顺序（`After=libreoffice-xwiki.service`）
- [ ] 打补丁：oldcore jar 追加 2 行 i18n（`zip` 就地替换）
- [ ] 部署 `export_modal.vm`（解压目录 + 皮肤 jar 两处）
- [ ] 重启 Tomcat，确认日志 `Open Office instance started.`
- [ ] 验收：菜单入口、下载、Word 打开、中文、PDF 回归（V1–V7）
- [ ] **用一篇带截图的真实页面复测图片嵌入**（本地未覆盖到）

---

## 8. 风险与限制

1. **LibreOffice 版本**：内网优先用系统源版本（Kylin V10 一般是 7.x）。官方 25.8 aarch64 RPM 要求 glibc ≥ 2.28，Kylin V10 正好 2.28，但存在边界风险，务必先在测试机跑通转换。
2. **保真度**：段落、标题、列表、表格、图片、粗斜体保留；多栏卡片、背景色块、圆角、flex/grid 布局、代码高亮会被压平；目录/页眉页脚/页码本来就没有。
3. **图片嵌入**：依赖 `pdfexport-file-mapping` 的临时文件映射，本地首页无图未覆盖，内网必须用真实带图页面验证。
4. **配置覆盖**：整包替换 WAR 会覆盖 `xwiki.properties`，升级后需重新合并 openoffice 配置。
5. **同机限制**：转换服务必须与 Tomcat 同机，`serverType=2` 不可用。
6. **半残状态**：i18n 与皮肤必须同进同退（见第 6 节）。

---

## 9. 重新启用的最短路径

若之后决定上线，按顺序：

1. 内网装好 LibreOffice 并常驻（手册第 3、4 节）。
2. `xwiki.properties` 加 3 行（手册第 5 节）。
3. 重新应用第 4 节的 3 个文件改动（或按手册第 6.1 节直接打补丁，仓库无需改动）。
4. 重启 Tomcat，按 V1–V7 验收。

本地 macOS 若想恢复演示：把 `openoffice.*` 4 行配置加回 `xwiki.properties`，并重新应用 `export_modal.vm` + 2 行 i18n，重启即可（LibreOffice 仍在）。

---

## 10. 参考

- 部署手册（内网 Kylin V10）：[Word导出部署手册.md](../v2/Word导出部署手册.md)
- 关键源码：
  - `xwiki-platform-core/xwiki-platform-oldcore/src/main/java/com/xpn/xwiki/web/ExportAction.java`
  - `xwiki-platform-core/xwiki-platform-oldcore/src/main/java/com/xpn/xwiki/internal/export/OfficeExporter.java`
  - `xwiki-platform-core/xwiki-platform-office/xwiki-platform-office-importer/src/main/java/org/xwiki/officeimporter/internal/server/DefaultOfficeServer.java`
  - `xwiki-platform-core/xwiki-platform-flamingo/xwiki-platform-flamingo-skin/xwiki-platform-flamingo-skin-resources/src/main/resources/flamingo/export_modal.vm`
