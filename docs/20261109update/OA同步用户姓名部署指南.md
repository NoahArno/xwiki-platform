# OA 同步用户姓名 部署指南（FTP 行员/子公司 + 外包 Excel）

> 适用版本：XWiki 18.1.0（本 fork）
> 相关提交：功能 `2cb73b6b68d`（提及中文名修复为 `c3008d3b0fe`，属页面更新，不在本文 JAR 范围）
> 设计文档：`docs/superpowers/specs/2026-08-06-oa-user-sync-design.md`、`docs/superpowers/specs/2026-09-15-outsourcing-excel-import-design.md`
> 本地验证：2026-11-11

## 0. 一句话说明

以前同步只建号、不写姓名，XWiki 显示名只能回退成工号。本次让**行员 FTP、子公司 FTP、外包 Excel 导入**三条链路都把姓名写进 `XWiki.XWikiUsers.first_name`（并清空 `last_name`），已有姓名按数据源覆盖，姓名为空时保留原值。

用户名/身份不变：**XWiki 用户名仍然是工号**，姓名只是用户资料里的一个字段。

---

## 1. 上线内容

| # | 产物 / 文件 | 作用 | 落点 |
|---|---|---|---|
| 1 | `xwiki-platform-oa-sync-api-18.1.0.jar` | `OAUserRecord` 新增 `fullName` | `WEB-INF/lib/` |
| 2 | `xwiki-platform-oa-sync-default-18.1.0.jar` | 解析序号 3 / Excel 姓名列、`UserNameUpdater`、同步逻辑 | `WEB-INF/lib/` |
| 3 | `OASync/WebHome.xml`（XAR） | 导入页文案补一句"按 name/姓名 写入姓名" | 可选，重新导入 XAR 后生效 |

**两个 JAR 必须一起替换**：`OAUserRecord` 的构造函数变了（`api` 里的类），只换 `default` 会在运行期抛 `NoSuchMethodError`。

数据侧**不需要 DDL**：姓名写在现有的 `XWiki.XWikiUsers` 对象属性里（`XWU_FIRST_NAME` / `XWU_LAST_NAME`）。

### 字段约定

| 来源 | 姓名位置 | 说明 |
|---|---|---|
| 行员 FTP（`IOA_EMPLOYEE_JGTY`） | 序号 3（`fields[2]`） | 序号 2 仍是工号 |
| 子公司/外包 FTP（`IOA_NON_EMPLOYEE_WIKI`） | 序号 3（`fields[2]`） | 序号 2 仍是工号 |
| 外包 Excel 导入 | 表头为 `name` 或 `姓名` 的列 | 列位置不限，忽略大小写与首尾空格；没有该列只记一条警告，不影响导入 |

---

## 2. 行为说明（上线前必须知道）

1. **覆盖语义**：数据源给了姓名就覆盖 wiki 里的现有值，包括人工改过的名字。
2. **空值保护**：FTP 姓名为空 / Excel 没有姓名列或该格为空时，**保留** wiki 里已有的姓名，不会清空。
3. **幂等**：姓名和现有 `(first_name, last_name)` 一致时不保存，不产生多余版本和通知。
4. **`last_name` 会被清空**：XWiki 显示名 = `first_name + ' ' + last_name`，清空是为了避免拼成「张三 旧姓」。如果某个用户原本把名写在 `last_name`，同步后会被合并进 `first_name`。
5. **存量用户自动回填**：每天是全量同步，下一次定时任务跑完，所有在文件里的用户姓名都会被补上/覆盖，**不需要迁移脚本**。
6. **长度保护**：超过 255 字符的姓名会被截断，避免脏数据让整个用户同步失败。

---

## 3. 构建

```bash
mvn -o -s ~/.m2/settings-xwiki.xml -f pom.xml \
  -pl xwiki-platform-core/xwiki-platform-oa-sync/xwiki-platform-oa-sync-api,\
xwiki-platform-core/xwiki-platform-oa-sync/xwiki-platform-oa-sync-default \
  -Dxwiki.spoon.skip=true -Dlicense.skip=true -Dxwiki.checkstyle.skip=true -DskipTests package
```

产物：

- `xwiki-platform-core/xwiki-platform-oa-sync/xwiki-platform-oa-sync-api/target/xwiki-platform-oa-sync-api-18.1.0.jar`
- `xwiki-platform-core/xwiki-platform-oa-sync/xwiki-platform-oa-sync-default/target/xwiki-platform-oa-sync-default-18.1.0.jar`

本次构建的 SHA-256：

```
cffafb405ddb231445ecd79761ea8a083c3ab7f88746a93c74001decb2f200f8  xwiki-platform-oa-sync-api-18.1.0.jar
d8df4b0a4d3bd083868333a3ea983b0599c5641679cf49e329c4bad88f95e6a6  xwiki-platform-oa-sync-default-18.1.0.jar
```

> 如果 Maven 在沙箱里跑，`~/.m2` 不可写会报 `resolver-status.properties: Operation not permitted`；需要在正常环境构建，或加 `-o` 并关闭 Develocity 构建缓存（见 §8）。

---

## 4. 部署步骤

以本地环境为例（生产把路径换掉即可）：

```bash
TOMCAT="$HOME/programer/software/xwiki/apache-tomcat-11.0.22"
LIB="$TOMCAT/webapps/xwiki/WEB-INF/lib"
BK="$HOME/programer/software/xwiki/backup/$(date +%Y%m%d-%H%M)-oa-sync-name"

# 1) 备份旧包
mkdir -p "$BK"
cp "$LIB/xwiki-platform-oa-sync-api-18.1.0.jar" "$BK/"
cp "$LIB/xwiki-platform-oa-sync-default-18.1.0.jar" "$BK/"

# 2) 替换
cp .../xwiki-platform-oa-sync-api-18.1.0.jar "$LIB/"
cp .../xwiki-platform-oa-sync-default-18.1.0.jar "$LIB/"

# 3) 停 Tomcat
"$TOMCAT/bin/shutdown.sh"
```

**停完必须确认进程真的退出了**，再启动：

```bash
ps aux | grep "[x]wiki/apache-tomcat-11.0.22"
```

本次本地部署就踩到这个坑：`shutdown.sh` 返回了，但旧 JVM 没退，仍占着
`data/cache/solr/search_9/index/write.lock`，新实例起来后 Solr 报
`LockObtainFailedException: Lock held by another program`（搜索/点赞等依赖 Solr 的功能降级）。
处理方式：对残留 PID `kill -TERM`，10 秒后仍在就 `kill -KILL`，确认干净后再启动。

```bash
# 4) 启动
"$TOMCAT/bin/startup.sh"

# 5) 等就绪
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:8080/xwiki/bin/view/Main/
```

`202` 表示还在初始化，重复请求直到 `200`（本次约 20 秒）。

---

## 5. 验证

### 5.1 必查

```bash
# JAR 校验和与构建产物一致
shasum -a 256 "$LIB/xwiki-platform-oa-sync-api-18.1.0.jar" \
              "$LIB/xwiki-platform-oa-sync-default-18.1.0.jar"

# 新类确实在包里
unzip -l "$LIB/xwiki-platform-oa-sync-default-18.1.0.jar" | grep -E "UserNameUpdater|OutsourcingExcelParser"
```

启动日志（`logs/catalina.out` 本次启动新增部分）不应出现：

- `Failed to initialize Solr core`
- `LockObtainFailedException`
- 与 `oa-sync` 相关的 `ClassNotFoundException` / `NoSuchMethodError`

登录后打开 `http://localhost:8080/xwiki/bin/view/OASync/` 应为 200。

### 5.2 功能验证

- **Excel**：准备两列 `staff_id` + `name`（或 `姓名`）的 xlsx，在 OASync 页面上传导入；导入后打开对应用户资料页，`first_name` 应为 Excel 里的姓名，`last_name` 为空。
- **FTP**：等下一次定时同步（默认 05:00），或在 OASync 页面手动触发；随后抽查用户资料页姓名，并确认同名用户重复同步不会再产生新版本（幂等）。

---

## 6. 回滚

```bash
cp "$BK/xwiki-platform-oa-sync-api-18.1.0.jar" "$LIB/"
cp "$BK/xwiki-platform-oa-sync-default-18.1.0.jar" "$LIB/"
"$TOMCAT/bin/shutdown.sh"
# 确认进程退出后
"$TOMCAT/bin/startup.sh"
```

回滚后姓名数据不会自动还原（旧版本只是不再写姓名，已写入的值保留）。如需清理，手工编辑用户资料页即可。

---

## 7. 本地部署记录（2026-11-11）

1. 代码提交 `2cb73b6b68d`，`mvn test` 跑 oa-sync 模块 **141 个用例全部通过**。
2. 构建出上述两个 JAR，SHA-256 见 §3。
3. 旧包备份到 `~/programer/software/xwiki/backup/20261111-oa-sync-name/`，新包已替换进 `WEB-INF/lib/`。
4. 停 Tomcat 时发现旧进程残留（占用 Solr 锁），`kill -TERM` 后清理干净；重启后 `Main` 返回 200，新启动日志无 Solr 锁错误。
5. `OASync/` 页面登录后返回 200；JAR 内已确认包含 `UserNameUpdater.class`。

> 环境备注：本机 Maven 在沙箱内无法写 `~/.m2`，构建时使用了
> `-o -Ddevelocity.cache.local.enabled=false -Ddevelocity.cache.remote.enabled=false`。
> 正常开发机不需要这些参数。
