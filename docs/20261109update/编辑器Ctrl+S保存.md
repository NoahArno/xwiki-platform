# 编辑器 Ctrl+S 保存（WYSIWYG / CKEditor）

> 适用版本：XWiki 18.1.0（本 fork）
> 改动文件：`xwiki-platform-core/xwiki-platform-ckeditor/xwiki-platform-ckeditor-plugins/src/main/webjar/xwiki-save/plugin.js`
> 本地验证：2026-11-10（模块构建通过；用 Node 桩对象跑过 `init`，确认 4 个键位映射正确、两个命令各只注册一次；产物 bundle 中已确认包含 Ctrl+S / Ctrl+Shift+S 键位）
> 相关文档：`docs/20261109update/短链生产部署指南.md`（部署方式可参考其「拷 JAR」章节）

## 0. 一句话说明

WYSIWYG 编辑器（CKEditor）现在可以 **Ctrl+S 保存并查看**、**Ctrl+Shift+S 保存并继续**（macOS 上对应 Cmd+S / Cmd+Shift+S），原来 XWiki 自带的 Alt+S / Alt+Shift+S 保留不变。已经上线、不想重新构建的实例，可以在「管理 → WYSIWYG → 高级配置」里贴一行 JS 达到同样效果。

---

## 1. 背景：快捷键是怎么实现的

XWiki 的编辑页有两套互不相干的快捷键机制：

| 机制 | 代码位置 | 生效范围 |
|---|---|---|
| CKEditor 插件 `xwiki-save` 用 `editor.setKeystroke()` 注册 | `xwiki-platform-ckeditor-plugins/src/main/webjar/xwiki-save/plugin.js` | 只在该 CKEditor 的编辑区（iframe）内有焦点时 |
| 页面级 `shortcut.add()`（keypress.js）用本地化文案当快捷键字符串 | `xwiki-platform-web-war/.../js/xwiki/actionbuttons/actionButtons.js` + `ApplicationResources*.properties` | 非 WYSIWYG 编辑器（Wiki 源码、对象编辑等）；WYSIWYG 下 `editactions.vm` 会把 `$keyboardShortcutsEnabled` 置为 false，只影响提示文案 |

所以「Ctrl+S 保存」必须改 CKEditor 插件这一套；改本地化文案（`core.shortcuts.edit.saveandview`）会连 `shortcut.add()` 的绑定一起改掉，不能用来只改提示。

改动前的默认键位（`plugin.js` 第 41-45 行）：

| 快捷键 | 动作 | 命令名 | 点击的按钮 |
|---|---|---|---|
| `Alt+S` | 保存并查看 | `xwiki-save` | `input[name=action_save]` |
| `Alt+Shift+S` | 保存并继续 | `xwiki-saveAndContinue` | `input[name=action_saveandcontinue]` |
| `Alt+P` | 预览 | `xwiki-preview` | `input[name=action_preview]` |
| `Alt+C` | 取消 | `xwiki-cancel` | `input[name=action_cancel]` |

命令的 `exec` 就是 `$(editor.container.$).closest('form, .form, body').find(actionButton).click()`，因此表单校验（`validateForm`）、内容同步（`xwiki:actions:beforeSave` → `updateFormFields`）、离开确认、实时协同保存这些既有流程全部照旧，不需要额外处理。

---

## 2. 方案一：改源码（本仓库已修改）

### 2.1 改了什么

`xwiki-save/plugin.js`：

```diff
-      // Keyboard shortcuts for the edit form.
+      // Keyboard shortcuts for the edit form. The Alt based shortcuts are kept for backward compatibility while the
+      // standard Ctrl+S / Ctrl+Shift+S shortcuts are added because this is what users expect when editing a document
+      // (Ctrl is mapped to the Cmd key on macOS by CKEditor, so Cmd+S works as well).
       this.addEditFormShortcutKey(editor, 'cancel', CKEDITOR.ALT + 67 /*C*/);
       this.addEditFormShortcutKey(editor, 'preview', CKEDITOR.ALT + 80 /*P*/);
-      this.addEditFormShortcutKey(editor, 'saveAndContinue', CKEDITOR.ALT + CKEDITOR.SHIFT + 83 /*S*/);
-      this.addEditFormShortcutKey(editor, 'save', CKEDITOR.ALT + 83 /*S*/);
+      this.addEditFormShortcutKey(editor, 'saveAndContinue', [
+        CKEDITOR.ALT + CKEDITOR.SHIFT + 83 /*S*/,
+        CKEDITOR.CTRL + CKEDITOR.SHIFT + 83 /*S*/
+      ]);
+      this.addEditFormShortcutKey(editor, 'save', [
+        CKEDITOR.ALT + 83 /*S*/,
+        CKEDITOR.CTRL + 83 /*S*/
+      ]);
```

`addEditFormShortcutKey()` 相应改成「注册一次命令、绑定多个键位」：

```diff
-    addEditFormShortcutKey: function(editor, action, shortcut) {
+    /**
+     * Register a command that triggers the given edit form action and bind it to one or more keyboard shortcuts.
+     *
+     * @param editor the CKEditor instance
+     * @param action the edit form action (e.g. 'save', 'saveAndContinue')
+     * @param shortcuts a keyboard shortcut or an array of keyboard shortcuts
+     */
+    addEditFormShortcutKey: function(editor, action, shortcuts) {
       var commandName = 'xwiki-' + action;
       editor.addCommand(commandName, { ... });
-      editor.setKeystroke(shortcut, commandName);
+      [].concat(shortcuts).forEach(function(shortcut) {
+        editor.setKeystroke(shortcut, commandName);
+      });
     }
```

设计取舍：

- **保留 Alt+S**：不破坏已有用户习惯，也不影响任何升级文档/培训材料；两套键位指向同一个命令，不会重复保存（同一时刻只会命中一个键位）。
- **命令只注册一次**：原来同一个 `action` 注册两次 `addCommand` 虽然不会报错（后者静默覆盖），但会白建一个命令对象，改成数组更清晰。
- **Ctrl 兼容 macOS**：CKEditor 的 `getKeystroke()` 把 `ctrlKey || metaKey` 都折算成 `CKEDITOR.CTRL`，所以 Mac 上 Cmd+S、Cmd+Shift+S 自动生效，不需要分平台判断。
- **会阻止浏览器默认行为**：命令命中后 CKEditor 的 keystroke handler 会 `preventDefault`，不会弹出浏览器的「保存网页」对话框。

### 2.2 构建

只改插件模块，不需要重新构建 CKEditor 本体（XWiki 的插件是单独的 webjar，通过 `webjar.bundle.min.js` 打包，见 `CKEditor/EditSheet.xml` 里的 `path=$services.webjars.url('org.xwiki.platform:xwiki-platform-ckeditor-plugins', 'webjar.bundle.min')`）。

```bash
mvn -s ~/.m2/settings-xwiki.xml -f pom.xml \
  -pl xwiki-platform-core/xwiki-platform-ckeditor/xwiki-platform-ckeditor-plugins \
  -Dmaven.test.skip=true -Dxwiki.spoon.skip=true -Dlicense.skip=true -Dxwiki.checkstyle.skip=true \
  -Ddevelocity.cache.local.enabled=false -Ddevelocity.cache.remote.enabled=false \
  package
```

两个容易踩的坑：

1. **必须关掉 Develocity 构建缓存**。本机沙箱下 `~/.m2/.develocity` 不可写，不关缓存会在 `testCompile` 阶段报 `Internal error in Develocity Maven extension: goal execution ... the build cache was not yet initialized`，看起来像代码问题，其实是缓存初始化失败。参数见上面命令的最后一行（来自 `.mvn/develocity.xml` 的注释）。
2. **不要加 `-DskipTests` 而要用 `-Dmaven.test.skip=true`**：前者只跳过执行、仍会编译测试类，本模块的测试编译依赖 Chrome/Jasmine 的 profile，容易多绕一圈。

产物：

```
xwiki-platform-core/xwiki-platform-ckeditor/xwiki-platform-ckeditor-plugins/target/xwiki-platform-ckeditor-plugins-18.1.0.jar
```

验证 bundle 里确实有新键位（minified 后是 `CKEDITOR.CTRL+83`，不要 grep `CTRL + 83` 带空格的写法）：

```bash
unzip -p target/xwiki-platform-ckeditor-plugins-18.1.0.jar \
  META-INF/resources/webjars/xwiki-platform-ckeditor-plugins/18.1.0/webjar.bundle.min.js \
  | grep -o 'CKEDITOR.CTRL+CKEDITOR.SHIFT+83\|CKEDITOR.CTRL+83' | sort | uniq -c
```

应输出类似：

```
   1 CKEDITOR.CTRL+CKEDITOR.SHIFT+83
   1 CKEDITOR.CTRL+83
```

### 2.3 部署

方式 A（增量，最快）：

```bash
cp target/xwiki-platform-ckeditor-plugins-18.1.0.jar \
   $TOMCAT/webapps/xwiki/WEB-INF/lib/
# 重启 Tomcat（shutdown.sh / startup.sh）
```

方式 B（整包）：按 `xwiki-platform-distribution` 的 WAR 流程重新打包并整体替换 `webapps/xwiki`，适合和其他改动一起上线。

注意：WebJar 的 URL 里版本号仍是 `18.1.0`，而 `webjar.bundle.min.js` 是按 long 缓存策略下发的，替换 JAR 后浏览器可能继续用旧文件。上线后让用户强制刷新（`Ctrl+F5`）或临时加个查询参数验证，确认拿到的是新 bundle。

### 2.4 验证清单

1. 打开任意页面的「编辑」（默认 WYSIWYG），改动内容后按 `Ctrl+S`：应直接保存并回到查看模式，且**不弹**浏览器的「保存网页」对话框。
2. macOS 上按 `Cmd+S`，效果同上。
3. `Ctrl+Shift+S`：保存并继续留在编辑态；`Alt+Shift+S` 仍应表现一致。
4. `Alt+S`：仍能保存（向后兼容）。
5. 编辑区外（如标题、摘要输入框）按 `Ctrl+S`：不触发保存（这是有意的，避免误提交）。
6. 未保存就想关标签页时，`xwiki-save` 的离开确认仍应弹出。
7. 源码模式（Source）：`Ctrl+S` 不生效（命令只注册了 `wysiwyg` 模式），见 §4。

---

## 3. 方案二：管理界面「高级配置」（不改代码）

适合：生产环境暂时不想替换 JAR，或者只想在某个 wiki 上先验证。

1. 以管理员进入「管理（Administer Wiki）→ 内容 / WYSIWYG（CKEditor 配置）」；直达链接形如
   `/xwiki/bin/admin/XWiki/XWikiPreferences?section=WYSIWYG`（不同版本分组名可能是「内容」或「编辑」）。
2. 找到 **「高级配置 / Advanced Configuration」** 文本框。它的内容会被原样拼进 CKEditor 的 `editorConfig` 函数（`CKEditor/ConfigSheet.xml` 里的 `$!doc.getValue('advanced')`），所以直接写 JS 即可。
3. 粘贴：

```js
// Ctrl+S（macOS 上 Cmd+S）→ 保存并查看
config.keystrokes = (config.keystrokes || []).concat([
  [CKEDITOR.CTRL + 83 /* S */, 'xwiki-save'],
  // 可选：Ctrl+Shift+S → 保存并继续
  [CKEDITOR.CTRL + CKEDITOR.SHIFT + 83 /* S */, 'xwiki-saveAndContinue']
]);
```

4. 保存配置，强制刷新编辑页（`Ctrl+F5`）。

说明与注意：

- `config.keystrokes` 在插件 `init` 之后由 CKEditor 统一 `setKeystroke()`（`core/editor.js` 里 `pluginsLoaded` 之后），因此能覆盖同名键位，也能和插件里的 Alt+S 共存。
- 用 `concat` 而不是直接赋值，是为了不覆盖以后版本可能加进 `config.keystrokes` 的其他键位。
- 这段配置作用于**整个 wiki**（scope 由 `CKEditor.Config` 文档决定），包括行内编辑。
- 该管理页有「重置 / Reset」按钮，重置会把高级配置一起清空，重装/重置后要重新贴。
- 如果源码已经内置了 Ctrl+S（方案一），这段配置就是冗余的（绑到同一个命令，不会重复保存），但保留也无害；反过来，如果高级配置把 `Ctrl+S` 绑到了别的命令，会**覆盖**源码行为。
- 高级配置只对 CKEditor（WYSIWYG）有效，源码模式仍然不生效。

---

## 4. 补充：源码模式 / BlockNote 编辑器的 Ctrl+S

`xwiki-save` 的命令注册时带了 `modes: { wysiwyg: 1 }`（`plugin.js` 第 200 行附近），所以「源码」模式下按 `Ctrl+S` 仍会落到浏览器默认行为。如果这类编辑器也要覆盖，加一个全局 JS 扩展兜底：

1. 新建（或复用一个隐藏页）页面，添加对象 `XWiki.JavaScriptExtension`；
2. `Use this extension` 选 **「该 Wiki 上始终使用 / always」**，缓存策略 `long`；
3. Code：

```js
require(['jquery'], function ($) {
  $(document).on('keydown', function (event) {
    var isSave = (event.ctrlKey || event.metaKey) && !event.altKey &&
      String(event.key).toLowerCase() === 's';
    var $save = isSave && $('input[name="action_save"]:visible').first();
    if ($save && $save.length) {
      event.preventDefault();
      $save.trigger('click');
    }
  });
});
```

注意：

- WYSIWYG 的按键事件发生在 CKEditor 的 iframe 里，不会冒泡到父文档，所以这段代码**不会**和方案一/方案二重复触发保存，它只在源码模式、BlockNote（contenteditable，非 iframe）等场景生效。
- 只在页面上确实存在可见的 `input[name=action_save]` 时才提交，避免在查看态、评论框里误触发。
- 如果有弹窗（例如宏编辑器）打开时也想屏蔽 `Ctrl+S`，需要额外判断 `$('.modal:visible').length === 0`。

---

## 5. 回滚

- **源码方案**：`git revert` 对应提交后重新构建插件 webjar，或直接把旧版 `xwiki-platform-ckeditor-plugins-18.1.0.jar` 拷回 `WEB-INF/lib/` 并重启。
- **高级配置方案**：进「管理 → WYSIWYG → 高级配置」清空那段 JS 保存，或点「重置 / Reset」。

---

## 6. 已知限制与排查

| 现象 | 原因 / 处理 |
|---|---|
| Ctrl+S 没有任何反应 | 焦点不在 WYSIWYG 编辑区（在标题、摘要、工具栏上）；先点一下正文再按。 |
| 弹出了浏览器的「保存网页」 | 说明当前不在 WYSIWYG 模式（源码模式），或插件 webjar 没更新成功；按 §2.2 的 grep 命令确认 bundle 内容。 |
| 只有部分用户生效 | 检查是否命中了旧缓存：让用户 `Ctrl+F5`；确认生产 `WEB-INF/lib` 里是新的 webjar，且没有多个版本残留。 |
| 管理员配了高级配置但没生效 | 该配置只在 `CKEditor.Config` 的 `editorConfig` 里执行；确认保存成功、没被「重置」覆盖；再用浏览器 DevTools 看 `CKEDITOR.instances` 中任一实例的 `keystrokeHandler.keystrokes` 是否包含对应 keyCode。 |
| Mac 上 Cmd+S 无效但 Ctrl+S 有效 | 检查是否用了自定义 `CKEDITOR.config.keystrokes` 覆盖了默认处理；本仓库的写法依赖 CKEditor 把 metaKey 折算成 CTRL，正常不需要分平台。 |
| 浏览器扩展抢占快捷键 | 例如某些「保存到笔记」类扩展会吞掉 Ctrl+S，先用无痕窗口排除。 |
| 保存后内容没更新 | 与快捷键无关，检查 `xwiki:actions:beforeSave` 的 `updateFormFields()` 是否抛错（控制台会有 `xwiki-save.failed` 相关日志）。 |

---

## 7. 本次改动清单

| 文件 | 说明 |
|---|---|
| `xwiki-platform-core/xwiki-platform-ckeditor/xwiki-platform-ckeditor-plugins/src/main/webjar/xwiki-save/plugin.js` | 新增 Ctrl+S / Ctrl+Shift+S 键位，`addEditFormShortcutKey` 支持多个键位 |
| `docs/20261109update/编辑器Ctrl+S保存.md` | 本文档（源码方案 + 管理界面高级配置方案） |

构建产物：

```
xwiki-platform-core/xwiki-platform-ckeditor/xwiki-platform-ckeditor-plugins/target/xwiki-platform-ckeditor-plugins-18.1.0.jar
```

---

## 8. 本地部署与验证记录（2026-11-10）

本地实例：`apache-tomcat-11.0.22`，JDK 25（corretto-25.0.3），`CATALINA_BASE` 与安装目录相同。

执行步骤：

1. 备份原 JAR 到 `xwiki-platform/.tmp/backup/xwiki-platform-ckeditor-plugins-18.1.0.jar`；
2. 用新构建的 JAR 覆盖 `webapps/xwiki/WEB-INF/lib/xwiki-platform-ckeditor-plugins-18.1.0.jar`；
3. `shutdown.sh` → 等 8005 端口释放 → `startup.sh`。

验证结果：

| 检查项 | 结果 |
|---|---|
| 部署前后 JAR 的 SHA-256 | 与 `target/` 下构建产物一致（`1c3cf25b…c60a`） |
| 启动后 `GET /xwiki/bin/view/Main/` | `200`，启动约 16 秒 |
| 内嵌 Solr | `Started embedded Solr server`，索引正常同步 |
| `/xwiki/bin/edit/Main/WebHome` | `302`（未登录跳登录页，属正常） |
| 线上 `webjar.bundle.min.js` | 含 `CKEDITOR.CTRL+83` 与 `CKEDITOR.CTRL+CKEDITOR.SHIFT+83` |
| 线上 bundle 中 `xwiki-save` 片段 | `addEditFormShortcutKey(m,"save",[CKEDITOR.ALT+83,CKEDITOR.CTRL+83])`，保存按钮选择器仍为 `input[name=action_save]`（`editActionButton` 生成 `name="action_${action}"`，与宏一致） |

线上 bundle URL（本地）：

```
http://localhost:8080/xwiki/webjars/wiki%3Axwiki/xwiki-platform-ckeditor-plugins/18.1.0/webjar.bundle.min.js
```

可以直接用它做部署后的回归检查：

```bash
curl -s http://localhost:8080/xwiki/webjars/wiki%3Axwiki/xwiki-platform-ckeditor-plugins/18.1.0/webjar.bundle.min.js \
  | grep -o 'CKEDITOR.CTRL+CKEDITOR.SHIFT+83\|CKEDITOR.CTRL+83' | sort | uniq -c
```

踩坑记录（重启时）：

- `shutdown.sh` 返回后端口不一定立刻释放（本例中旧进程还在停 Solr/关闭 webapp），如果马上 `startup.sh`，新进程会报
  `初始化组件[Connector["http-nio-8080"]]失败`，然后 Tomcat 仍然打印「服务器启动」，但实际上没有监听 8080。
  **务必等 8005/8080 都关掉再启动**，否则会出现两个 JVM 并存、新实例没有 HTTP 连接器的假成功。
- 两个实例同时启动时，后启动的会因为共享 `data/store/solr` 锁而报 Solr 初始化失败——这也是上面端口竞争的后遗症，清理掉多余进程后重启即恢复正常。
- 日志里的 `Invalid extension [...ckeditor-plugins/18.1.0] (already exists as a core extension)` 是增量替换核心 JAR 的既有告警（9 月起每次启动都有），与本次改动无关；整包 WAR 部署不会出现。

浏览器端最终确认（需要登录，人工执行一次即可）：打开任意页面 → 编辑 → 改内容 → `Ctrl+S` 应保存并回到查看模式，同时不弹浏览器「保存网页」；`Ctrl+Shift+S` 保存并继续；`Alt+S` 仍然可用。
