# Confluence → XWiki 迁移工具

从 Confluence 数据库 + 附件目录**只读**生成 XWiki 可导入的包，再手动导入到 XWiki。

流程：**A 侧指定空间 → 导出到目录 → 人工拷到 B → 在 B 上导入**。
已在 Confluence 7.3.3 + XWiki 18.1.0 上实测通过。

## 一、A 侧：导出

前置：JDK 17+；对 Confluence 数据库与附件目录的**只读**访问。

```bash
cd tools/confluence-migration
mvn -o package

MYSQL=$HOME/.m2/repository/com/mysql/mysql-connector-j/8.0.33/mysql-connector-j-8.0.33.jar
CP="target/classes:$MYSQL"
ALIAS=org.xwiki.contrib.confluence.migration.cli.Main
```

```bash
# 1. 体检：有哪些空间、各多大（建议先跑）
java -cp "$CP" $ALIAS inventory --confluence-home /data/confluence --csv /tmp/inventory.csv

# 2. 导出：--spaces 逗号分隔；也可 --space 重复书写 / --all / --space-file / --exclude-spaces
java -cp "$CP" $ALIAS export \
  --confluence-home /data/confluence --spaces DS,SPC --output /mnt/migration

# 3. 校验：每次导出后都该跑
java -cp "$CP" $ALIAS validate --package /mnt/migration
```

产出：

```
/mnt/migration/
  manifest.csv                      # A 写定、B 只读；导入后按它对账
  <SPACEKEY>/{entities.xml, exportDescriptor.properties, attachments/...}
```

## 二、搬运到 B

```bash
rsync -av --delete /mnt/migration/ user@B:<permanentDir>/migration/
```

`<permanentDir>` 见 `webapps/xwiki/WEB-INF/xwiki.properties` 的 `environment.permanentDirectory`。

## 三、B 侧：导入

前置：XWiki 已装 **Confluence 导入器**（`confluence+xml`）与 **Filter Streams Converter**。
以管理员打开 `/xwiki/bin/view/Filter/`，Input type 里能看到
`Confluence XML input stream (confluence+xml)` 即可。

一个空间导一次：

| 字段 | 填什么 |
|---|---|
| Input type | `Confluence XML input stream (confluence+xml)` |
| Input configuration → source | `file:<permanentDir>/migration/<SPACEKEY>` |
| Output type | `XWiki instance output stream (xwiki+instance)` |
| `historyEnabled` / `usersEnabled` / `groupsEnabled` / `rightsEnabled` | 都改成 `false` |
| `archivedDocumentsEnabled` | 改成 `false` |
| `archivedSpacesEnabled` | 一般 `false`；**空间本身在 Confluence 已归档时必须是 `true`**，否则整包被跳过（见第四节「归档空间」） |
| 其余 | 保持默认（作者映射另见第五节） |

点 **Convert**，进度看 *Current conversion*。

包多时把 [`xwiki-side/ImportPage.groovy`](xwiki-side/ImportPage.groovy) 粘到一个新页面
（建议 `Migration.Import`，语法 `xwiki/2.1`，用有编程权限的用户保存）：它列出所有包、
显示 manifest 期望值 vs XWiki 现状、给出**参数已预填**的转换链接，导入后还能一键注册空间
（对账不一致只提示，不拦截注册），
`~` 开头的个人空间包会多一步「准备个人空间包」（原因见第六节）。

## 四、对账 + 注册空间

**落点**：Confluence 页面 → 嵌套空间 `<SpaceKey>.<标题>` 的 `WebHome`；
Confluence 博客 → `<SpaceKey>.Blog.<标题>`（普通文档）。导入器还会自建
`<SpaceKey>.Blog.WebHome` 与 `<SpaceKey>.WebPreferences` 两个壳文档。

**对账**：期望值来自 `manifest.csv`（`pageCount` / `blogPostCount` / `attachmentCount` /
`attachmentBytes`），现状按上面的落点口径数（页面数要排掉 `.Blog` 那个博客空间）。
数字对不上就是没导完或导坏了。重导是幂等的（导入器会先清掉上次导入产生的页面）。
个人空间的「现状」只数导入器建的文档（带 `Confluence.Code.ConfluencePageClass`），
用户自己在那个空间里的页面单列一行提示、不计入对账。

**归档空间**：`--all` 会把 Confluence 里已归档（`SPACESTATUS=ARCHIVED`）的空间也导出。
导入器的 `archivedSpacesEnabled` 默认是 `false`，这类空间会被**整包跳过**、作业却仍显示成功——
这正是「期望有数据、导入成功、现状还是 0」的常见原因。索引页会读包里的 `spaceStatus`，
对这类包自动在转换链接里带上 `archivedSpacesEnabled=true`；手工在 Filter 页导入时记得自己打开。

**注册空间**：Confluence 空间导入后的落点就是顶层空间 `<SpaceKey>.WebHome`，
**不需要移动任何内容**，只差一个标记对象。判定口径与 `Spaces` 空间目录、`SpaceManager` 一致：
该 WebHome 上有没有 `SpaceCode.SpaceClass`。

| 项 | 规则 |
|---|---|
| 空间名 | 取 `<SpaceKey>.WebHome` 的标题（导入器从 Confluence 带来）；没有则用空间 Key |
| 类型 | 默认 `public`；`~` 开头的个人空间见第六节 |
| owner | 记当前操作者（不迁账号，无法还原原 owner） |
| 前提 | 目标空间里已有导入内容即可注册；manifest 对账不一致**不拦截**，只在状态列提示 |
| 幂等 | 已注册的跳过 |

> **重导会清掉空间标记**：导入器默认先删掉上次导入产生的页面，`<SpaceKey>.WebHome` 上的
> 对象也会一起没；回索引页再点一次即可。注册不修改任何 `xwiki-platform` 代码，
> 只是给已有页面加一个对象。

### 重导（全量包）会不会删掉 XWiki 里新增的页面？

**不会。** 导入器没有"清空目标空间"这一步，它只处理包里出现的文档：

- 包里有的文档：以 `previousDeleted=true`（输出流默认值）整篇替换，所以这些页面在 XWiki 的修改、
  历史、用户后加的附件会丢；
- 包里没有的文档（你在 XWiki 新建的页面）：完全不碰，不删不改。

但要注意默认的覆盖保护 `overwriteProtectionMode=NONCONFLUENCE`：只要目标空间里存在**非 Confluence 内容**
（你新建的页面就是），整包会被改名到 `<空间>_`，与原空间并存——不合并、也不删除任何东西。
想真正合并进原空间，用 `overwriteProtectionMode=NONE`（索引页对应「合并导入 →」）。合并时的边界：

| 场景 | 结果 |
|---|---|
| 包里有的页面，XWiki 侧被改过 | 被包里的版本覆盖（修改/历史丢失） |
| XWiki 新建、Confluence 没有的页面 | 保留 |
| XWiki 删了、Confluence 还有的页面 | 被重新创建 |
| Confluence 删了、XWiki 还有的页面 | **保留**（导入器不删除包里没有的文档） |
| 空间首页 | 被重写，`SpaceCode.SpaceClass` 注册对象会丢，需要重新点「注册为空间」 |

合并前建议先做一次空间导出/数据库备份；不放心的话先按默认方式导到 `<空间>_`，对照无误后再手工合并。

### 手工注册（页面打不开或想脱离索引页操作时）

索引页的「注册为空间」按钮在目标空间已有导入内容时就会出现，对账不一致也会给。
注册本身只是给 `<SpaceKey>.WebHome` 加一个 `SpaceCode.SpaceClass` 对象，没有任何
数据依赖，所以也可以直接写这个对象——逻辑与页面上的按钮一致：

```groovy
{{groovy}}
def spaceKey = 'SPC'   // 普通空间填空间 Key；个人空间用下面那段
def spaceDoc = xwiki.getDocument("${spaceKey}.WebHome")
def obj = spaceDoc.getObject('SpaceCode.SpaceClass') ?: spaceDoc.newObject('SpaceCode.SpaceClass')
obj.set('name', spaceDoc.getTitle() ?: spaceKey)
obj.set('key', spaceKey)
obj.set('type', 'public')
obj.set('owner', xcontext.getUser())
spaceDoc.save('Confluence 迁移：注册为空间')
println "done: ${spaceDoc.fullName}"
{{/groovy}}
```

- 粘到一个有编程权限的页面（语法 `xwiki/2.1`）里看一次结果即可，跑完删掉。
- 个人空间**不要**套这段，用下面「个人空间」那段：`name`/`key` 都是 `<用户名>的个人空间`、
  `type` 是 `personal`、`owner` 写死成 `xwiki:XWiki.<用户名>`、标题也要改。
- 它不动 `manifest.csv`，所以索引页会一直显示「⚠ 与清单不一致」（功能正常，只是吵）。
  想让状态变绿，把清单里该空间的 `attachmentCount` 改成实际值即可：

```bash
awk -F, 'BEGIN{OFS=","} $1=="SPC"{$5=3263} {print}' manifest.csv > m.new && mv m.new manifest.csv
```

#### 个人空间（Confluence 的 `~user`）

个人空间多两处硬性口径（见第六节）：文件名和空间名是 `<用户名>的个人空间`，`owner`
固定写 `xwiki:XWiki.<用户名>`（用户还没建也照写）。所以脚本要按**原 Confluence key**
（`~zhangsan`）换算出目标空间，其余和按钮一致：

```groovy
{{groovy}}
def confluenceSpaceKey = '~zhangsan'   // 原 Confluence 空间 key；直接填用户名也行
def userName = confluenceSpaceKey.startsWith('~') ? confluenceSpaceKey.substring(1) : confluenceSpaceKey
def name = services.localization.render('spaces.personal.name', [userName])
if (!name || name == 'spaces.personal.name') { name = userName + '的个人空间' }

def spaceDoc = xwiki.getDocument("${name}.WebHome")
if (spaceDoc == null || spaceDoc.isNew()) {
    println "!! ${name}.WebHome 不存在：先点『准备个人空间包』再导入，或确认包已经导进去了"
    return
}
def obj = spaceDoc.getObject('SpaceCode.SpaceClass')
if (obj != null && obj.get('type') == 'personal') {
    println "已经是个人空间：${spaceDoc.fullName}"
    return
}
if (obj == null) { obj = spaceDoc.newObject('SpaceCode.SpaceClass') }

def desc = services.localization.render('spaces.personal.description', [userName])
if (!desc || desc == 'spaces.personal.description') { desc = userName + ' 的个人空间' }

obj.set('name', name)
obj.set('key', name)
obj.set('type', 'personal')
obj.set('owner', "xwiki:XWiki.${userName}")
obj.set('description', desc)
spaceDoc.setTitle(name)
spaceDoc.save('Confluence 迁移：注册为个人空间')
println "已注册个人空间：${spaceDoc.fullName}（type=personal, owner=xwiki:XWiki.${userName}）"
{{/groovy}}
```

- 前提是包已经按第六节准备过并导入：内容在 `<用户名>的个人空间`，而不是旧的 `~zhangsan`。
  没准备就导的话，脚本会报「WebHome 不存在」，先做「准备个人空间包」再重导。
- 用户名取 key 去掉 `~` 的原样大小写，不跟 `userFormat` / `userIdMapping`（与导入器口径一致）。
- 已经存在 `SpaceClass` 但 `type` 不是 `personal`（手工注册成普通空间了）时，这段会把字段整套
  改写成个人空间，与索引页按钮的行为相同。
- 想让索引页变绿，清单里这一行的 key 是包目录名（`~zhangsan`），不是目标空间名：

```bash
awk -F, 'BEGIN{OFS=","} $1=="~zhangsan"{$5=3263} {print}' manifest.csv > m.new && mv m.new manifest.csv
```

## 五、作者与用户

页面、博客、评论、附件、空间描述的作者与创建时间都会随包导出，并落到对应的 XWiki 用户上。
**不迁账号**——账号由 OA 同步按工号建，认证走 SSO。

Confluence 用户名 → XWiki 用户引用的规则（`ConfluenceConverter`），按优先级：

1. `userIdMapping` 显式映射（`confluence用户名=XWiki用户名`，`|` 分隔）；
2. 特例 `admin` → `Admin`；
3. `userFormat`（`${username}` / `${username._lowerCase}` / `${username._clean}` 等）；
4. 默认：只把 `.`、空格、`/` 换成 `_`，**其余原样保留，大小写不变**。

工号是纯字母数字，走第 4 条原样通过：`S1100` → `XWiki.S1100`，`wx` → `XWiki.wx`。
**只要 XWiki 里存在同名同大小写的用户文档，就零配置直接对上。**

三个实测确认的点：

- **`admin` 被写死映射成 `XWiki.Admin`（大写 A）**。标准 XWiki 的管理员文档是这个名字，
  但本 fork 里是 `XWiki.admin`（小写），于是 admin 建的内容会挂到一个不存在的用户上。
  这条排在 `userFormat` **之前**，所以只有 `userIdMapping=admin=admin` 能修。
- **用户名大小写**：Confluence 的用户管理界面强制小写，但那是**表单层校验**，
  从 AD/LDAP 同步进来的用户不经过它、保留目录里的原样大小写（所以内网出现 `S1100` 很正常）。
  迁移时大小写原样带过去；若 XWiki 侧大小写不一致，用 `userFormat=${username._lowerCase}`（批量）
  或 `userIdMapping`（逐个）统一。
- **`CREATOR` 为 NULL 的内容很常见**（实测有一个空间 30 行全是 NULL），这类内容导入后
  作者会回退成执行导入的人——是源数据没带作者，不是丢数据。

前提：**XWiki 里必须已存在该用户**，否则 XWiki 不报错，但页面上是一个不存在的用户引用。
关掉 `usersEnabled` **不影响**作者映射（它只决定要不要发 `InternalUser` 实体）。

> 导出依赖 `CONTENT.PARENTCOMMENTID` 列（7.3.3 实测存在）。

## 六、个人空间（Confluence 的 `~user`）

Confluence 里以 `~` 开头的空间是个人空间。本 fork 的个人空间不是 `<SpaceKey>`，而是
**`<用户名>的个人空间`**：`XWiki.<用户名>` 资料页上的「进入我的个人空间」按钮，判定的是
`<用户名>的个人空间.WebHome` 存在、且上面 `SpaceCode.SpaceClass.type == 'personal'`
（见 `Spaces.UserProfilePersonalSpaceUIX` / `Spaces.MyPersonalSpace`）。

> **`~` 只属于 Confluence 那一侧**：它出现在包目录名、`manifest.csv` 的 `spaceKey`，以及
> 「没准备就导入」时留下的旧落点。XWiki 侧的个人空间名里没有 `~`，`~19999` 不是个人空间，
> 资料页也不会认它。

导入器不认识这个约定，只会把 `~test01` 的内容落在空间 `~test01`；它也没有参数能换目标空间
（`rootSpace` 只是父空间前缀，`spaceRenamingFormat` 是防覆盖改名用的）。所以分三步：

1. 在索引页点 **「准备个人空间包」**。它只改包里的空间身份两处：`entities.xml` 里 `Space` 对象的
   `key`/`lowerKey`、`exportDescriptor.properties` 的 `spaceKey`，`~test01` → `test01的个人空间`。
   页面/博客/附件都是按空间 id 引用的，所以不用改任何内容或链接，也不需要导入后的改名作业。
   这一步幂等，并在包目录留下标记文件 `.xwiki-personal-space`；A 侧重新导出并 `rsync --delete`
   覆盖后标记会消失，页面自动回到「未准备」。
2. 点「导入 →」走 Convert。个人空间包会**额外带 `overwriteProtectionMode=NONE`**：导入器默认
   在目标空间发现非 Confluence 内容时会把这次导入改名（`test01的个人空间_`）而不是写进去，
   而个人空间天生就「已经有东西」（fork 建的空间标记页、用户自己的笔记），不关掉就合并不了。
3. 导入后点「注册为空间」（对账不一致也不拦截），它按 fork 的口径写：

| 项 | 值 |
|---|---|
| 文档 | `<用户名>的个人空间.WebHome`，标题也是 `<用户名>的个人空间` |
| name / key | 都是 `<用户名>的个人空间` |
| type | `personal` |
| owner | `xwiki:XWiki.<用户名>`（**用户还不存在也照写**：内网账号由 OA 同步，先迁内容后建人是常态） |
| description | `<用户名> 的个人空间`（走翻译键 `spaces.personal.description`） |

三条边界：

- **用户名**就是 Confluence 空间 key 去掉 `~`、原样大小写，不跟随 `userFormat` / `userIdMapping`
  （内网是纯字母数字工号，两者本来就一致）。
- **合并**：目标个人空间已存在（用户点过「开通我的个人空间」，或上次迁移留下的）时直接写进去——
  同名页面以 Confluence 为准，用户自己不同名的页面保留。
- **旧的 `~user` 空间**：早期用旧脚本导过的内容会留在 `~user` 里成孤儿，页面会提示
  「检测到旧的 `~user` 空间……请手工清理」。工具不删数据。

## 七、排错

| 现象 | 处理 |
|---|---|
| 报错"数据库密码看起来是加密的" | 用 `--password` 传明文 |
| `inventory` 报 `ATTACHMENTDATA` 行数不为 0 | 附件在数据库里而非文件系统，本工具的附件定位规则不适用 |
| `validate` 报附件文件缺失 | 附件目录指错，或 Confluence 清理过数据，用快照重导 |
| Filter 页面里没有 `confluence+xml` | 导入器没装 |
| 「管理 → 扩展」搜不到扩展 | `xwiki.properties` 的 `extension.repositories` 是空的，只能手工装 `WEB-INF/lib` |
| 导入作业显示成功，但某个空间现状一直是 0 页/0 博客/0 附件 | 按顺序查三处：① 包里的 Space 对象是不是 `spaceStatus=ARCHIVED`——导入器的 `archivedSpacesEnabled` 默认 `false`，会把整包静默跳过（旧版索引页固定传 `false`；新版会识别并自动打开，也可以手工把它改成 `true`）；② `exportDescriptor.properties` 的 `spaceKey` 与 `entities.xml` 里 Space 的 `key` 是否一致——不一致时导入器按 descriptor 过滤，整包被丢；③ XWiki 日志里搜 `Failed to filter the page`——导入器对单页转换异常只记日志，作业仍算成功，那棵子树可能整棵没进来 |
| 对账数字一直对不上但不影响使用 | 附件所属容器不是本包里被导入的页面（评论、空间描述、草稿/回收站页、别的空间的页）。导入器按页面收集附件，这类附件无处可放会静默丢掉，`manifest` 却仍计入。用 `entities.xml` 里的 `containerContent` 核对；确认无遗漏后可直接注册，想把状态变绿就按实际值改清单 |
| 点「注册为空间」跳到 `/bin/view/<空间>.<页面>` 显示找不到页面 | 页面里自己拼了 `doc.fullName`。`/bin/view/` 的路径只认 `<空间>/<页面>` 两段，`<空间>.<页面>` 会被当成空间名。自链接一律用 `xwiki.getURL(doc.documentReference, 'view', ...)` |
| 个人空间包没准备就点了「导入」 | 内容会落到旧的 `~test01`（导入器不认识个人空间约定）。点「准备个人空间包」后重导，旧的 `~test01` 空间手工清理 |
| 合并后个人空间变成了 `test01的个人空间_` | 这个包没带 `overwriteProtectionMode=NONE`（旧版页面，或手工在 Filter 页填的参数）。删掉带下划线的空间，用索引页生成的链接重导 |
| 资料页上「进入我的个人空间」不出现 | 该按钮只对已登录用户渲染，且要求 `<用户名>的个人空间.WebHome` 上的 `SpaceCode.SpaceClass.type == 'personal'`；在索引页点一次「注册为空间」会补齐 |
| 注册成功但页面顶部不显示空间信息 | 类 sheet `SpaceCode.SpaceSheet` 在本 fork 里不存在，对象不会被渲染；不影响"是不是空间" |

## 附：完整参数

```bash
java -cp "$CP" $ALIAS help
```

`--confluence-home` 指向含 `confluence.cfg.xml` 的目录，本工具从中读取
`hibernate.connection.url` / `username` / `password` 与 `attachments.dir`。

## 八、增量迁移（v1）

第一次仍走全量导出/导入。之后如果只想搬「某个时间点之后变化的内容」：

```bash
java -cp "$CP" $ALIAS export \
  --confluence-home /data/confluence --spaces SPC \
  --since "2026-10-28 10:00:00" \
  --baseline /mnt/migration \
  --output /mnt/migration-inc/20261028T1200
```

- `--since`：按 Confluence 数据库时间解释；只选该时间之后变化的页面/博客，以及附件、评论、标签变化映射到的宿主页面。
- `--baseline`：上一次**成功导入**的导出根目录（读 `<根>/<SPACE>/state.csv`）；也可以只保留 `state.csv` 的目录。提供后能列出改名/移动/删除。
- 增量模式禁止 `--no-attachments`：导入是整篇替换，没带上的附件会被清掉。
- 每次用新的 `--output` 目录，不要复用；增量包不要和全量包混放，也不要用 `rsync --delete` 覆盖全量目录。

增量包结构：

```
SPC/
  entities.xml                 # Space + 祖先占位页 + 变化页面完整实体
  exportDescriptor.properties
  attachments/...              # 只有变化页面的附件，且是该页全部附件
  delta.properties             # since / nextSince / includedPages / 计数
  pages.csv                    # 变化页面清单
  state.csv                    # 全空间页面状态快照，给下一次 --baseline
  rename-move.csv              # 提供 baseline 时生成
  deleted.csv                  # 提供 baseline 时生成
```

祖先页面只写占位实体（id/标题/父级/space），用来恢复 `a/b/c` 层级；导入时由 `includedPages` 排除，不会写成空页面。

B 侧仍用 `Migration.Import`：增量包会显示 since、页面清单、改名/移动/删除告警，导入按钮是一个 **POST 表单**，里面带：

```
filter_input_properties_descriptor_includedPages=<id,...>
filter_input_properties_descriptor_overwriteProtectionMode=NONE
```

效果是只替换这批页面，其它页面完全不动。导入后：

- **必须回到本页点「确认增量已导入」**。增量页面在导入前就已经有文档，单靠 id 对账无法判断这次增量到底跑没跑；确认会在包目录写 `.xwiki-delta-imported` 标记（内容含 since），页面据此判断「已导入」。没点确认之前，状态是「待确认」，不会允许注册空间。
- 按 `ConfluencePageClass.id` 对账，只核对 `includedPages`；
- 同一个 id 出现多份文档 = 改名/移动留下的旧文档，页面会列出旧位置及其子页面，**不自动删除**；
- 首页在增量内时，`SpaceCode.SpaceClass` 会随首页重写丢失，需要重新点「注册为空间」；
- 博客增量会顺带重写 `.Blog.WebHome`。

v1 边界：**只处理新增/修改**。删除只告警，不删 B 侧文档；改名/移动只给清单，不自动清理旧文档。彻底删除的行只有提供 baseline 时才能通过 diff 发现。

`nextSince` 取「本次读到的最大 `LASTMODDATE`」，下次用它（或更早）作 `--since`；不要用导出结束时间，也不要用恢复库的 `NOW()`（那是恢复时刻，不是快照时刻）。

### 磁盘占用：不需要保留全量包

增量只依赖上一次成功导入包的 `state.csv`，**不读上一次的 `entities.xml` 和附件文件**。所以：

| 东西 | 导入成功后是否保留 | 原因 |
|---|---|---|
| 全量包的 `entities.xml` / `attachments/` | **可以删** | 只在导入时用；增量复用的是 `state.csv` |
| 增量包的页面/附件 | **可以删** | 导入完成后就没用了 |
| `state.csv` | **建议保留** | 每空间一份、页面数量级（1 万页约 1 MB），下次 `--baseline` 用 |

`--baseline` 支持「只放 state.csv 的目录」：把每个包的 `state.csv` 按 `<目录>/<SPACE>/state.csv` 收起来即可，不需要保留包里的其它文件。

```bash
# 全量导入成功后：只留 state
mkdir -p /mnt/migration-state
for d in /mnt/migration/*/; do
  s=$(basename "$d")
  mkdir -p "/mnt/migration-state/$s"
  cp "$d/state.csv" "/mnt/migration-state/$s/state.csv"
done
rm -rf /mnt/migration/SPC          # 包可以删，state 已经单独留了

# 之后每次增量都用这个目录做 baseline
--baseline /mnt/migration-state
```

每次增量导入成功后，用新包的 `state.csv` 覆盖 `/mnt/migration-state/<SPACE>/state.csv`，再删增量包。

**如果连 `state.csv` 也保留不了**：可以完全不带 `--baseline`。增量包仍然只含 T 之后变化的页面，新增/修改不受影响；代价是：

- A 侧不会生成 `rename-move.csv` / `deleted.csv`，导出时无法提前列出改名/移动/删除；
- 改名/移动仍能在 B 侧导入后按重复的 `ConfluencePageClass.id` 发现（旧文档 + 新文档）；
- 彻底删除的页面/内容发现不了，B 侧会留旧文档。长期同步建议至少保留 `state.csv`；一次性切换可以接受。

## 附：不迁移的内容

用户与组实体、权限、历史版本、关注/监视（Confluence 的导出格式里也没有）。增量同步只覆盖新增/修改，删除/改名/移动只告警。
草稿与回收站按策略不导出。收藏（Confluence 的 `favourite` 标签）本身随包导出，
但需要 XWiki 侧装 Favorites Application 才会生效。
