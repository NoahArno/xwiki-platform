# Word（DOCX）导出（未合入：方案已验证，内网未部署）

> 状态：**源码已回退、未合入 `noah` 分支，内网未部署**；本地（macOS）全链路验证通过。
> 地点：`docs/todo/`（未上线事项）。原 `docs/todo/Word导出改动记录.md` 与 `docs/v2/Word导出部署手册.md` 已合并到本文并删除。
> 适用：XWiki 18.1.0（本 fork）；目标环境 内网 Kylin V10 aarch64 + Tomcat。
> 一句话：XWiki 不生成 docx，它把页面渲染成 HTML 交给 headless LibreOffice 转换；缺的是菜单入口、文案与 Office Server。

---

## 一、改动记录与决策

> 记录日期：2026-12-08（实施与验证：2026-11-24）；适用版本：XWiki 18.1.0（本 fork）

### 1. 结论摘要

| 项 | 内容 |
|---|---|
| 能力 | 页面「更多操作 → 导出」新增 **Word (DOCX)**，产出可在 Word 中继续编辑的 `.docx` |
| 关键依赖 | 服务器上必须运行 headless LibreOffice；XWiki 把页面渲染成 HTML 后交给它转换 |
| 代码改动量 | 3 个文件，**零 Java 改动**；后端的 docx 格式支持本来就有 |
| 主要成本 | 在服务器安装/托管 LibreOffice（离线环境要带依赖包） |
| 当前状态 | 本地 macOS 全链路验证通过；源码已 `git checkout` 回退；内网待按手册实施 |

一句话原理：**XWiki 不生成 docx**，它调用 LibreOffice 做 HTML → DOCX 转换；没有 Office Server 时，菜单里连 ODT/RTF 都不会显示。

---

### 2. 背景

改造前，普通用户在导出弹窗里只能看到 PDF（管理员还能看到 HTML、XAR）。ODT、RTF 两个「Word 相关」入口在模板里是存在的，但被条件隐藏：

```velocity
'enabled': $services.officemanager.isConnected()
```

现场 `xwiki.properties` 中 `openoffice.autoStart=false` 且未配置服务地址，所以 `isConnected()` 恒为 false，入口不渲染。

需求：导出的 Word 要能**继续编辑**（不只是能打开），因此选择「LibreOffice 转换」而不是「纯 Java 拼 docx」。

---

### 3. 方案说明

#### 3.1 为什么用 LibreOffice

XWiki 的 `OfficeExporter` 把页面渲染成 HTML，再通过 JODConverter（已随 `xwiki-platform-office-importer` 打包）调用 soffice 的 UNO 接口，按目标扩展名写出文件。LibreOffice 的 Writer 能把 HTML 转成结构化的 `.docx`（标题、段落、表格、图片、列表），编辑体验接近原生。

#### 3.2 为什么不需要改 Java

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

#### 3.3 部署形态（服务端）

| `openoffice.serverType` | 含义 | 本项目结论 |
|---|---|---|
| `0` | XWiki 自己拉起/停止 soffice | 可用，本地 macOS 即用此方式 |
| `1` | 连接本机已运行的 soffice | 内网推荐，配 systemd |
| `2` | 远程主机 | **当前版本不支持**，会报 `Invalid office server configuration` |

`autoStart` 必须为 `true`，否则 XWiki 启动时不会去连接，导出入口一直隐藏。

---

### 4. 代码改动（已回退）

> 以下内容已从工作区回退；重新应用时按本节 + 手册第 6 节操作。

#### 4.1 `export_modal.vm`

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

#### 4.2 `ApplicationResources.properties`

路径：`xwiki-platform-core/xwiki-platform-oldcore/src/main/resources/ApplicationResources.properties`

在 `core.exporter.formats.pdfFOP.hint` 之后新增一行：

```properties
core.exporter.formats.docx.hint=Export as Microsoft Word (DOCX) using the Office Server
```

#### 4.3 `ApplicationResources_zh.properties`

路径：`xwiki-platform-core/xwiki-platform-oldcore/src/main/resources/ApplicationResources_zh.properties`

在 `core.exporter.formats.pdfFOP.hint` 之后新增一行（**必须保持 `\uXXXX` 转义**，properties 按 ISO-8859-1 读取）：

```properties
core.exporter.formats.docx.hint=\u4F7F\u7528Office\u670D\u52A1\u5668\u5BFC\u51FA\u4E3AWord\uFF08DOCX\uFF09
```

#### 4.4 无 Java 改动

`ExportAction`、`OfficeExporter`、`DefaultOfficeConverter`、`DefaultOfficeServer` 均未修改。

---

### 5. 本地验证记录（macOS，2026-11-24）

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

### 6. 本地回退记录（2026-12-08）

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

### 7. 内网部署待办（Kylin V10 aarch64）

详细步骤见本文第二部分第 6 节，这里只留检查项：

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

### 8. 风险与限制

1. **LibreOffice 版本**：内网优先用系统源版本（Kylin V10 一般是 7.x）。官方 25.8 aarch64 RPM 要求 glibc ≥ 2.28，Kylin V10 正好 2.28，但存在边界风险，务必先在测试机跑通转换。
2. **保真度**：段落、标题、列表、表格、图片、粗斜体保留；多栏卡片、背景色块、圆角、flex/grid 布局、代码高亮会被压平；目录/页眉页脚/页码本来就没有。
3. **图片嵌入**：依赖 `pdfexport-file-mapping` 的临时文件映射，本地首页无图未覆盖，内网必须用真实带图页面验证。
4. **配置覆盖**：整包替换 WAR 会覆盖 `xwiki.properties`，升级后需重新合并 openoffice 配置。
5. **同机限制**：转换服务必须与 Tomcat 同机，`serverType=2` 不可用。
6. **半残状态**：i18n 与皮肤必须同进同退（见第 6 节）。

---

### 9. 重新启用的最短路径

若之后决定上线，按顺序：

1. 内网装好 LibreOffice 并常驻（手册第 3、4 节）。
2. `xwiki.properties` 加 3 行（手册第 5 节）。
3. 重新应用第 4 节的 3 个文件改动（或按手册第 6.1 节直接打补丁，仓库无需改动）。
4. 重启 Tomcat，按 V1–V7 验收。

本地 macOS 若想恢复演示：把 `openoffice.*` 4 行配置加回 `xwiki.properties`，并重新应用 `export_modal.vm` + 2 行 i18n，重启即可（LibreOffice 仍在）。

---

### 10. 参考

- 部署手册（内网 Kylin V10）：本文第二部分
- 关键源码：
  - `xwiki-platform-core/xwiki-platform-oldcore/src/main/java/com/xpn/xwiki/web/ExportAction.java`
  - `xwiki-platform-core/xwiki-platform-oldcore/src/main/java/com/xpn/xwiki/internal/export/OfficeExporter.java`
  - `xwiki-platform-core/xwiki-platform-office/xwiki-platform-office-importer/src/main/java/org/xwiki/officeimporter/internal/server/DefaultOfficeServer.java`
  - `xwiki-platform-core/xwiki-platform-flamingo/xwiki-platform-flamingo-skin/xwiki-platform-flamingo-skin-resources/src/main/resources/flamingo/export_modal.vm`

---

## 二、内网部署手册（Kylin V10 aarch64）

> 适用版本：XWiki 18.1.0（本 fork，分支 `noah`）
> 编写日期：**2026-11-24**
> 目标环境：内网 **Kylin V10（ky10）aarch64** + Tomcat + XWiki
> 本地验证：macOS 26.5 / LibreOffice 25.8.7 / XWiki 18.1.0（见附录 A）
> 相关代码：[export_modal.vm](../../xwiki-platform-core/xwiki-platform-flamingo/xwiki-platform-flamingo-skin/xwiki-platform-flamingo-skin-resources/src/main/resources/flamingo/export_modal.vm)、[ApplicationResources.properties](../../xwiki-platform-core/xwiki-platform-oldcore/src/main/resources/ApplicationResources.properties)、[ApplicationResources_zh.properties](../../xwiki-platform-core/xwiki-platform-oldcore/src/main/resources/ApplicationResources_zh.properties)

---

### 0. 一页速览

| 步骤 | 做什么 | 验收 |
|---|---|---|
| 1 | 装 LibreOffice（Writer 即可）+ 中文字体 | `soffice --headless --convert-to "docx:MS Word 2007 XML"` 能出文件 |
| 2 | 让 soffice 常驻监听 `127.0.0.1:8100` | `ss -lntp \| grep 8100` |
| 3 | 改 `xwiki.properties`（serverType=1，autoStart=true） | 启动日志出现 `Open Office instance started.` |
| 4 | 打补丁：oldcore 两个 properties + 皮肤 `export_modal.vm` | 导出弹窗出现「Word (DOCX)」 |
| 5 | 重启 Tomcat | `/xwiki/bin/export/...?format=docx` 返回 docx |
| 6 | 用真实页面导出并 Word 打开 | 表格/图片/标题可编辑 |

**整件事的关键**：XWiki 自己不会生成 docx，它把页面渲染成 HTML，交给一个 headless 的 LibreOffice 进程转换；没有这个进程，菜单里的 Word/ODT/RTF 入口会被隐藏。

---

### 1. 本次改动内容

只改了 3 个文件，**没有 Java 代码改动**：

1. `export_modal.vm`：在 Office 分类里新增 DOCX 入口（`enabled` 绑定 `$services.officemanager.isConnected()`）。
2. `ApplicationResources.properties`：新增 `core.exporter.formats.docx.hint`。
3. `ApplicationResources_zh.properties`：同上，中文文案。

后端是通用的：`format=docx` 会走 `ExportAction → OfficeExporter`，输出格式由 LibreOffice 的 JODConverter 格式注册表决定，注册表里本来就有 `docx`（过滤器 `MS Word 2007 XML`）。

**不需要**改 Java、不需要重新编译 oldcore 的 class，只需要让资源文件生效（见第 6 节）。

---

### 2. 前置检查

```bash
# 确认发行版 / 架构
cat /etc/kylin-release
uname -m                       # 期望 aarch64

# 确认 glibc（决定能否用官方 25.8 的 rpm 包）
ldd --version | head -1        # Kylin V10 一般是 2.28

# 确认 Tomcat 位置、运行用户
ps -o user,pid,cmd -C java | head
echo "$CATALINA_HOME"          # 下文用 $CATALINA_HOME 指代 Tomcat 根目录

# 端口占用
ss -lntp | grep -E ':8100|:8080'

# 打补丁要用的工具（第 6 节会用到）
command -v zip unzip || sudo yum install -y zip unzip
```

资源建议（内部使用规模）：

| 项 | 建议值 | 说明 |
|---|---|---|
| 磁盘 | ≥ 1 GB 空闲 | LibreOffice 完整套件约 0.7–1 GB；只装 Writer 约 400 MB |
| 内存 | ≥ 2 GB 空闲 | soffice 静置 150–250 MB，转换大页面峰值 500–800 MB |
| CPU | 2 vCPU | 单进程串行转换，20 页文档约 2–5 秒 |
| 并发 | 1 端口 = 1 进程 | 需要并发就开多个端口（见 4.1） |

---

### 3. 安装 LibreOffice

#### 3.1 首选：用系统源（内网有 yum 镜像时）

```bash
sudo yum makecache
sudo yum search libreoffice
sudo yum install -y libreoffice-writer libreoffice-core libreoffice-langpack-zh-Hans
```

> 只装 Writer 就够（docx/odt/rtf 都是文字文档）。Kylin V10 源里的版本通常是 7.x，JODConverter 4.4.11 兼容。

确认安装位置：

```bash
command -v soffice
rpm -ql libreoffice-core | grep -E '/soffice$|soffice.bin$'
```

常见路径：`/usr/bin/soffice`（包装脚本）、`/usr/lib64/libreoffice/program/soffice.bin`。

#### 3.2 备选：离线安装（内网不能联网）

**方式 A（推荐）**：在一台能联网、同架构同版本的 Kylin 机器上下载依赖包，再拷进来：

```bash
# 联网机器（Kylin V10 aarch64）
sudo dnf download --resolve --alldeps --destdir /tmp/lo-rpms \
  libreoffice-writer libreoffice-core libreoffice-langpack-zh-Hans
tar czf lo-rpms.tar.gz -C /tmp lo-rpms

# 内网机器
tar xzf lo-rpms.tar.gz
sudo dnf install -y ./lo-rpms/*.rpm      # 或 rpm -Uvh ./lo-rpms/*.rpm
```

**方式 B**：用官方 aarch64 RPM 整包（约 330 MB）：

```bash
# 联网机器下载
# https://download.documentfoundation.org/libreoffice/stable/25.8.7/rpm/aarch64/
#   LibreOffice_25.8.7_Linux_aarch64_rpm.tar.gz

tar xzf LibreOffice_25.8.7_Linux_aarch64_rpm.tar.gz
cd LibreOffice_25.8.7*/RPMS
sudo rpm -Uvh *.rpm
```

> 官方 25.8 包要求 glibc ≥ 2.28。Kylin V10 正好是 2.28，理论可用；**上线前务必先在测试机跑 3.4 的验证**。如果报依赖缺失，先补齐常见的 X/打印库：
> `sudo yum install -y libXinerama libcups libSM libICE libXext libXrender libXtst fontconfig freetype`

#### 3.3 中文字体

麒麟默认带中文字体，确认一下：

```bash
fc-list :lang=zh | head
```

没有的话安装（包名以 `yum search` 为准）：

```bash
sudo yum install -y google-noto-sans-cjk-ttc-fonts wqy-zenhei-fonts
```

#### 3.4 验证转换（用运行 XWiki 的那个用户执行）

```bash
cat > /tmp/lo-test.html <<'EOF'
<html><head><meta charset="utf-8"></head><body>
<h1>导出测试标题</h1>
<p>这是一段<b>加粗</b>和<i>斜体</i>的中文正文。</p>
<table border="1"><tr><th>列一</th><th>列二</th></tr><tr><td>数据1</td><td>数据2</td></tr></table>
<ul><li>列表项一</li><li>列表项二</li></ul>
</body></html>
EOF

soffice --headless --norestore --convert-to "docx:MS Word 2007 XML" \
  --outdir /tmp /tmp/lo-test.html

ls -lh /tmp/lo-test.docx
```

看到 `convert ... using filter : MS Word 2007 XML` 且文件非空即通过。

> 注意：务必带 `"docx:MS Word 2007 XML"` 过滤器名。部分版本裸写 `--convert-to docx` 会报 `no export filter`。

---

### 4. 让 LibreOffice 常驻监听

XWiki 通过 UNO/JODConverter 连接一个监听本机端口的 soffice。两种托管方式，**推荐方式一**。

#### 4.1 方式一：systemd 托管（推荐）

```ini
# /etc/systemd/system/libreoffice-xwiki.service
[Unit]
Description=LibreOffice headless listener for XWiki
After=network.target

[Service]
Type=simple
User=xwiki
Group=xwiki
Environment=HOME=/var/lib/libreoffice-xwiki
Environment=SAL_USE_VCLPLUGIN=svp
ExecStart=/usr/lib64/libreoffice/program/soffice --headless --norestore --nologo --nodefault --nofirststartwizard -env:UserInstallation=file:///var/lib/libreoffice-xwiki --accept="socket,host=127.0.0.1,port=8100;urp;StarOffice.ComponentContext"
Restart=always
RestartSec=3
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
```

说明：

- `User=xwiki` 换成你们实际运行 Tomcat 的用户也可以，关键是 `/var/lib/libreoffice-xwiki` 要归这个用户所有。
- `-env:UserInstallation` 必须指向**可写**且**唯一**的目录；多个进程/端口时每个进程一个目录。
- `ExecStart` 里的路径用第 3.1 步 `rpm -ql` 查到的实际路径；RPM 一般是 `/usr/lib64/libreoffice/program/soffice`，DEB 是 `/usr/lib/libreoffice/program/soffice`。
- `SAL_USE_VCLPLUGIN=svp` 让 LO 走无显示后端，服务器没有 `DISPLAY` 也能跑。
- 端口只绑 `127.0.0.1`，**不需要开防火墙**。

启动：

```bash
sudo mkdir -p /var/lib/libreoffice-xwiki
sudo chown xwiki:xwiki /var/lib/libreoffice-xwiki

sudo systemctl daemon-reload
sudo systemctl enable --now libreoffice-xwiki

sudo systemctl status libreoffice-xwiki --no-pager
ss -lntp | grep 8100
```

如果需要并发转换，用模板单元一个端口一个进程：

```ini
# /etc/systemd/system/libreoffice-xwiki@.service
[Unit]
Description=LibreOffice headless listener for XWiki (port %i)
After=network.target

[Service]
Type=simple
User=xwiki
Group=xwiki
Environment=HOME=/var/lib/libreoffice-xwiki-%i
Environment=SAL_USE_VCLPLUGIN=svp
ExecStart=/usr/lib64/libreoffice/program/soffice --headless --norestore --nologo --nodefault --nofirststartwizard -env:UserInstallation=file:///var/lib/libreoffice-xwiki-%i --accept="socket,host=127.0.0.1,port=%i;urp;StarOffice.ComponentContext"
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
for p in 8100 8101 8102; do
  sudo mkdir -p /var/lib/libreoffice-xwiki-$p
  sudo chown xwiki:xwiki /var/lib/libreoffice-xwiki-$p
done
sudo systemctl daemon-reload
sudo systemctl enable --now libreoffice-xwiki@8100 libreoffice-xwiki@8101 libreoffice-xwiki@8102
```

对应 `xwiki.properties`：`openoffice.serverPorts = 8100,8101,8102`。

#### 4.2 方式二：让 XWiki 自己拉起（最简）

不建 systemd 服务，在 `xwiki.properties` 里用 `serverType=0`，XWiki 启动时自己拉起 soffice、停止时关掉。优点是少一个服务、没有启动顺序问题；缺点是 LO 的生命周期绑在 Tomcat 上。

```properties
openoffice.serverType = 0
openoffice.serverPorts = 8100
openoffice.autoStart = true
openoffice.homePath = /usr/lib64/libreoffice
```

> `homePath` 指向包含 `program/soffice` 的目录（RPM：`/usr/lib64/libreoffice`；DEB：`/usr/lib/libreoffice`；macOS：`/Applications/LibreOffice.app/Contents`）。

#### 4.3 SELinux / 防火墙

```bash
getenforce
```

- 若为 `Enforcing` 且服务起不来，先看拒绝记录：

  ```bash
  sudo ausearch -m avc -ts recent | tail -20
  ```

  常见处理是给 profile 目录打正确的 SELinux 上下文，或把目录放到 `/var/lib` 下并 `restorecon -Rv`。临时验证可以先 `sudo setenforce 0`，确认是 SELinux 问题后再做永久策略。
- 端口只监听回环，`firewalld` 无需放行。

---

### 5. 配置 XWiki

编辑 `$CATALINA_HOME/webapps/xwiki/WEB-INF/xwiki.properties`，在 OpenOffice 配置段取消注释/修改：

```properties
openoffice.serverType = 1
openoffice.serverPorts = 8100
openoffice.autoStart = true
```

要点：

- `serverType=1`：连接本机已运行的 soffice（对应 4.1）。
- `serverType=0`：XWiki 自己拉起（对应 4.2），此时还要配 `openoffice.homePath`。
- **`serverType=2` 在当前版本不支持**（远程主机），会报 `Invalid office server configuration`。转换服务必须和 Tomcat 同机。
- `autoStart` 必须为 `true`：XWiki 只在启动时尝试连接；为 `false` 时导出入口会一直隐藏（状态显示未连接）。
- 若 Tomcat 由 systemd 管理，建议加启动顺序，避免 XWiki 先于 LO 启动导致连接失败：

  ```ini
  # tomcat.service
  [Unit]
  After=libreoffice-xwiki.service
  Wants=libreoffice-xwiki.service
  ```

  手动启动 Tomcat 时，先确认 `ss -lntp | grep 8100` 有监听再启动。

`serverType=1` 时不需要 `openoffice.homePath`。

> 注意：整包替换 WAR 会用 WAR 内的 `xwiki.properties` 覆盖现场配置（与你们既有部署经验一致），升级后需要把这几行重新合并进去。

---

### 6. 部署代码改动

> 前置：已备份 `$CATALINA_HOME/webapps/xwiki` 下的 `WEB-INF/lib/xwiki-platform-oldcore-18.1.0.jar`、`WEB-INF/lib/xwiki-platform-flamingo-skin-resources-18.1.0.jar`、`skins/flamingo/export_modal.vm`、`WEB-INF/xwiki.properties`。

#### 6.1 方案 A：只补资源（推荐，零 Java 改动）

**不要**用本地新构建的 oldcore 整包直接覆盖内网 JAR——内网跑的是某个历史提交，整包替换会把未上线的改动一起带进去。本次只往 JAR 里加两行 i18n，用 `zip` 就地替换这两个资源条目最安全。

```bash
set -e
TC="$CATALINA_HOME"
JAR="$TC/webapps/xwiki/WEB-INF/lib/xwiki-platform-oldcore-18.1.0.jar"

# 1) 备份
BK="/tmp/word-export-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BK"
cp "$JAR" "$BK/"
cp "$TC/webapps/xwiki/WEB-INF/lib/xwiki-platform-flamingo-skin-resources-18.1.0.jar" "$BK/"
cp "$TC/webapps/xwiki/skins/flamingo/export_modal.vm" "$BK/"
cp "$TC/webapps/xwiki/WEB-INF/xwiki.properties" "$BK/"
echo "backup -> $BK"

# 2) 取出现有资源，追加 key（已存在则跳过），再写回 JAR
WORK=$(mktemp -d)
cd "$WORK"
unzip -q "$JAR" ApplicationResources.properties ApplicationResources_zh.properties

grep -q '^core\.exporter\.formats\.docx\.hint=' ApplicationResources.properties || \
  echo 'core.exporter.formats.docx.hint=Export as Microsoft Word (DOCX) using the Office Server' >> ApplicationResources.properties

grep -q '^core\.exporter\.formats\.docx\.hint=' ApplicationResources_zh.properties || \
  echo 'core.exporter.formats.docx.hint=\u4F7F\u7528Office\u670D\u52A1\u5668\u5BFC\u51FA\u4E3AWord\uFF08DOCX\uFF09' >> ApplicationResources_zh.properties

zip -q "$JAR" ApplicationResources.properties ApplicationResources_zh.properties
cd /; rm -rf "$WORK"

# 校验：两条都应能查到
unzip -p "$JAR" ApplicationResources_zh.properties | grep docx

# 3) 更新皮肤模板（解压目录 + JAR 内副本，两处都要）
cp /path/to/export_modal.vm "$TC/webapps/xwiki/skins/flamingo/export_modal.vm"

SKIN="$TC/webapps/xwiki/WEB-INF/lib/xwiki-platform-flamingo-skin-resources-18.1.0.jar"
SW=$(mktemp -d)
mkdir -p "$SW/flamingo"
cp /path/to/export_modal.vm "$SW/flamingo/export_modal.vm"
cd "$SW" && zip -q "$SKIN" flamingo/export_modal.vm
cd /; rm -rf "$SW"
```

`export_modal.vm` 从仓库取：

```
xwiki-platform-core/xwiki-platform-flamingo/xwiki-platform-flamingo-skin/
  xwiki-platform-flamingo-skin-resources/src/main/resources/flamingo/export_modal.vm
```

也就是说，**到内网只需要带两个文件**：这个 `export_modal.vm` 和本手册；两个 properties 用第 2 步的脚本就地追加，不需要带 JAR。

改动就是在 `pdfFOP` 条目后插入：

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

> 注意：中文那行必须保持 `\uXXXX` 转义原样写入，不要在 properties 里直接打中文——`ApplicationResources*.properties` 按 ISO-8859-1 读取，直接写中文会乱码。上面的 `echo '...\u4F7F...'` 用单引号，bash 不会解释转义。

> 皮肤文件以解压目录 `skins/flamingo/` 为准（与你们现有部署经验一致），JAR 内副本也更新一份，避免以后重新解包时回退。

#### 6.2 方案 B：重新构建模块

只有当你能确认**构建所用的提交与内网现网一致**时才建议这样做：

```bash
export JAVA_HOME=/path/to/jdk-21     # XWiki 18.1 要求 JDK 21+，17 会被 enforcer 拒绝

mvn -s ~/.m2/settings-xwiki.xml -f pom.xml \
  -pl xwiki-platform-core/xwiki-platform-flamingo/xwiki-platform-flamingo-skin/xwiki-platform-flamingo-skin-resources,xwiki-platform-core/xwiki-platform-oldcore \
  -Dxwiki.spoon.skip=true -Dlicense.skip=true -DskipTests=true -Dxwiki.checkstyle.skip=true package
```

产物：

- `xwiki-platform-oldcore/target/xwiki-platform-oldcore-18.1.0.jar`
- `.../xwiki-platform-flamingo-skin-resources/target/xwiki-platform-flamingo-skin-resources-18.1.0.jar`

替换 JAR + 解压目录里的 `export_modal.vm`，备份同上。

---

### 7. 重启与验收

```bash
# 先确认转换服务在
ss -lntp | grep 8100

# 重启 Tomcat
sudo systemctl restart tomcat        # 或 $CATALINA_HOME/bin/shutdown.sh && $CATALINA_HOME/bin/startup.sh

# 等应用起来
tail -f "$CATALINA_HOME/logs/catalina.out" | grep -E "Server startup|Open Office instance"
```

日志里应出现：

```
o.x.o.i.s.DefaultOfficeServer - Open Office instance started.
```

验收清单：

| # | 检查 | 方法 | 期望 |
|---|---|---|---|
| V1 | LO 监听 | `ss -lntp \| grep 8100` | `127.0.0.1:8100` LISTEN |
| V2 | XWiki 连上 | 后台「Office 导入器」页面 / 日志 | 状态已连接；日志出现 started |
| V3 | 菜单入口 | 打开任意页面 → 更多操作 → 导出 | Office 分类里有 **Word (DOCX)**、ODT、RTF |
| V4 | 下载 | 点 Word (DOCX) | 浏览器下载 `.docx`，Word 能打开 |
| V5 | 内容 | 打开文件 | 标题/正文/表格/列表/图片都在，可编辑 |
| V6 | 中文 | 导出中文页面 | 无乱码，字体正常 |
| V7 | 回归 | 再导一次 PDF | PDF 仍正常 |

命令行快速验证（需要该页面允许匿名/当前会话查看）：

```bash
curl -s -D /tmp/h.txt -o /tmp/t.docx \
  "http://localhost:8080/xwiki/bin/export/Main/WebHome?format=docx"
grep -i "content-type\|content-disposition" /tmp/h.txt
file /tmp/t.docx
```

期望：

```
Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document
Content-disposition: inline; filename=xwiki_Main_WebHome.docx
/tmp/t.docx: Microsoft OOXML
```

---

### 8. 回滚

```bash
# 1) 还原备份（JAR、皮肤、xwiki.properties）
cp /tmp/word-export-backup-*/xwiki-platform-oldcore-18.1.0.jar \
   "$CATALINA_HOME/webapps/xwiki/WEB-INF/lib/"
cp /tmp/word-export-backup-*/xwiki-platform-flamingo-skin-resources-18.1.0.jar \
   "$CATALINA_HOME/webapps/xwiki/WEB-INF/lib/"
cp /tmp/word-export-backup-*/export_modal.vm \
   "$CATALINA_HOME/webapps/xwiki/skins/flamingo/"
cp /tmp/word-export-backup-*/xwiki.properties \
   "$CATALINA_HOME/webapps/xwiki/WEB-INF/"

# 2) 停用转换服务（如果不再需要）
sudo systemctl disable --now libreoffice-xwiki

# 3) 重启 Tomcat
sudo systemctl restart tomcat
```

回滚后导出菜单恢复原状（只剩 PDF/HTML/XAR），不影响已有数据。

---

### 9. 已知限制与保真度

**能保留**：段落、标题、列表、表格、图片、超链接、粗体/斜体、字体名称与字号。

**会丢/会被压平**：多栏卡片、背景色块、圆角、flex/grid 布局、自定义宏的输出样式、代码高亮。原因是 LibreOffice 按 HTML 导入，不理解 CSS 布局。

**本来就没有**：目录、页眉页脚、页码——XWiki 导出的 HTML 里不包含这些。

如果对版式有硬性要求，第二阶段可以做一个面向 Word 的打印皮肤（专用 CSS），或改用纯 Java 生成 docx（docx4j/POI，工作量大）。

---

### 10. 排障速查

| 现象 | 原因 | 处理 |
|---|---|---|
| 导出菜单只有 PDF/HTML/XAR | 没连上 Office Server | 查 `ss -lntp \| grep 8100`、systemd 状态、`autoStart=true` |
| 启动日志 `Invalid office server configuration` | `serverType=2` | 改成 0 或 1；当前版本不支持远程 |
| `Couldn't connect to office server within 30 seconds` | LO 没起或端口不对 | 先起 LO，再起 Tomcat；核对端口 |
| 导出报 `no export filter for ...docx` | LibreOffice 缺 Writer 组件 | 安装 `libreoffice-writer`；确认 `--convert-to "docx:MS Word 2007 XML"` 可用 |
| 转换超时 | 大页面/冷启动 | 调大 `openoffice.taskExecutionTimeout`（默认 60000 ms） |
| 中文乱码/方块 | 缺少中文字体 | 装 CJK 字体；确认 Tomcat 与 LO 的 `LANG` 为 UTF-8 |
| soffice 起来就退出 | profile 目录不可写 | 检查 `-env:UserInstallation` 权限与属主 |
| 页面导出正常但图片缺失 | 图片映射/权限 | 用真实带图页面复测；检查 `pdfexport-file-mapping` 临时目录权限 |
| SELinux 拒绝 | `Enforcing` | `ausearch -m avc -ts recent` 定位，打标签或临时 `setenforce 0` 验证 |

常用日志：

```bash
journalctl -u libreoffice-xwiki -n 100 --no-pager
tail -200 "$CATALINA_HOME/logs/catalina.out" | grep -iE "office|jodconverter|soffice"
```

---

### 附录 A：本地 macOS 验证记录（2026-11-24）

- LibreOffice 25.8.7.3，安装于 `/Applications/LibreOffice.app`
- `xwiki.properties`：`serverType=0`、`autoStart=true`、`homePath=/Applications/LibreOffice.app/Contents`
- 重启 Tomcat 后 5 秒内 soffice 监听 `127.0.0.1:8100`，日志 `Open Office instance started.`
- `GET /xwiki/bin/export/Main/WebHome?format=docx` 返回 200 + 正确 MIME，文件为合法 OOXML
- 同一页面 ODT / RTF 均导出成功（此前因未连 Office Server 被隐藏）
- 导出弹窗中文文案「使用Office服务器导出为Word（DOCX）」渲染正常

> macOS 与 Linux 的差异仅在 `homePath` 和二进制路径；配置项、代码改动、验收方法完全一致。

### 附录 B：本次涉及的运行物清单

| 运行物 | 位置 | 变更 |
|---|---|---|
| `xwiki-platform-oldcore-18.1.0.jar` | `WEB-INF/lib/` | 新增 2 行 i18n |
| `xwiki-platform-flamingo-skin-resources-18.1.0.jar` | `WEB-INF/lib/` | 更新 `flamingo/export_modal.vm` |
| `export_modal.vm` | `skins/flamingo/` | 新增 DOCX 入口 |
| `xwiki.properties` | `WEB-INF/` | 新增 3 行 openoffice 配置 |
| LibreOffice | 系统 | 新增依赖 |
| systemd 服务 | `/etc/systemd/system/` | 新增（方式一） |
