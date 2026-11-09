{{groovy}}
/*
 * 页面短链 —— 存量回填（XWiki 侧）。
 *
 * 用途：给部署短链功能之前就存在的页面补发短码，让这些页面的地址栏也能自动变成
 *       /xwiki/p/{code}。新页面由 DocumentCreatingEvent 自动分配，不需要跑本脚本。
 *
 * 用法：
 *   1. 新建页面（建议 ShortLink.Backfill，语法 xwiki/2.1），把本文件全文粘进内容；
 *   2. 用管理员（拥有 programming rights）保存；
 *   3. 保持 dryRun = true 先跑一次，确认「分配」数量符合预期；
 *   4. 改成 dryRun = false 再保存一次，真正写入；
 *   5. 重复执行是安全的：已有短码的页面会被跳过，第二次应为「分配 0」。
 *
 * 注意：
 *   - 真正写入会给每个缺码页面加一条「分配短链编号」的修订记录（只动对象，不动正文）；
 *   - 分批扫描（默认每批 200 个页面），页面太长时调小 batchSize 或改用 ?offset= 分段执行；
 *   - 跑之前建议先备份数据库，至少确认最近一次备份可用。
 */
import org.xwiki.query.Query

// ============================ 配置 ============================
// 以下参数都可以在页面 URL 上用查询参数临时覆盖，便于分段执行，例如：
//   ?dryRun=false&offset=0&max=300
//   ?dryRun=false&offset=300&max=300

/** true 只统计不写入；确认数量后再改成 false（或 URL 传 dryRun=false）。 */
final String dryRunParameter = request.getParameter('dryRun')
final boolean dryRun = dryRunParameter == null ? true : dryRunParameter.toBoolean()

/** 每批扫描的页面数。 */
final int batchSize = 200

/** 可选：从指定偏移量开始（用于分段执行），默认 0。 */
final int startOffset = (request.getParameter('offset') as Integer) ?: 0

/** 可选：本次最多处理多少个页面（0 表示不限制），便于分段跑。 */
final int maxPages = (request.getParameter('max') as Integer) ?: 0

final String CLASS_NAME = 'XWiki.ShortLinkCodeClass'

// ============================ 执行 ============================
def total = 0
def allocated = 0
def existing = 0
def failed = 0
def offset = startOffset

println "== 短链回填开始（dryRun=${dryRun}，参数=${dryRunParameter}，batchSize=${batchSize}，offset=${startOffset}）=="

while (true) {
    def query = services.query.xwql('select doc.fullName from Document doc order by doc.fullName')
    query.setOffset(offset)
    query.setLimit(batchSize)
    def names = query.execute()
    if (!names) {
        break
    }

    names.each { name ->
        total++
        try {
            def doc = xwiki.getDocument(name as String)
            if (doc == null || doc.isNew()) {
                return
            }
            def object = doc.getObject(CLASS_NAME)
            def existingCode = object == null ? null : object.getValue('code')
            // 只有格式合法的短码才算“已有”，否则交给 getOrCreateCode 重新分配（修复历史脏数据）。
            if (existingCode ==~ /[23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz]{8}/) {
                existing++
                return
            }
            if (dryRun) {
                allocated++
                return
            }
            def code = services.shortlink.getOrCreateCode(doc)
            if (code) {
                allocated++
            } else {
                failed++
            }
        } catch (Exception e) {
            failed++
            println "  [失败] ${name} -> ${e.message}"
        }
    }

    offset += batchSize
    println "-- 已扫描 ${total}（本段从 ${startOffset} 开始），待分配/已分配 ${allocated}，已有短码 ${existing}，失败 ${failed} --"

    if (maxPages > 0 && (offset - startOffset) >= maxPages) {
        break
    }
}

println "== 短链回填结束：扫描 ${total}，分配 ${allocated}，已有 ${existing}，失败 ${failed}（dryRun=${dryRun}）=="
{{/groovy}}
