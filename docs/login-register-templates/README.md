# 登录页 / 注册页 文案（备份）

这两个文件是 **2026-10-13** 直接改在 wiki 里的登录页/注册页模板内容（当时用的机制是「wiki 皮肤 + 皮肤文件覆盖」），**没有进过 git**，只存在于实例的数据库里。本目录是它们的文本备份。

- 来源页面：`XWiki.DefaultSkin`
- 来源对象：`XWiki.XWikiSkinFileOverrideClass`
  - obj#0 → `path=login.vm`（924 字符）→ 本目录 `login.vm`
  - obj#1 → `path=register.vm`（290 字符）→ 本目录 `register.vm`
- 同时依赖的 wiki 偏好：`XWiki.XWikiPreferences.skin = XWiki.DefaultSkin`

作用：

- `login.vm`：登录页不再显示账号密码表单，改为提示「请通过OA/知悉单点登录访问」（已登录用户仍按原生逻辑跳转）。
- `register.vm`：注册页不再显示注册表单，改为提示「用户通过OA同步，禁止手动添加用户」。

## 现在这些内容的正式位置（方案 A，已进代码）

为了让它们在重装（换库）后依然存在，同样的逻辑已经落到代码里的两个模板文件：

- `xwiki-platform-core/xwiki-platform-flamingo/xwiki-platform-flamingo-skin/xwiki-platform-flamingo-skin-resources/src/main/resources/flamingo/login.vm`
- `xwiki-platform-core/xwiki-platform-web/xwiki-platform-web-templates/src/main/resources/templates/register.vm`

代码版本带开关：**只有配置了 `xwiki.authentication.oa.homepage`（OA 单点登录模式）时才显示提示**，否则保留原生表单（方便开发环境用账号密码登录）。

## 如果只想临时恢复提示页（不重新部署）

管理 → 主题 → 皮肤选 `XWiki.DefaultSkin` → 「个性化 / Customize」→ 给 `XWiki.DefaultSkin` 加回 `login.vm` / `register.vm` 两个模板，内容照抄本目录文件；保存即生效（不用重启）。

## 回滚

- 删除 `XWiki.DefaultSkin` 上 `path=login.vm` / `path=register.vm` 的 `XWikiSkinFileOverrideClass` 对象；
- 需要的话把皮肤改回 `flamingo`。
