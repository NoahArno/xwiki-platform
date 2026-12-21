# -*- coding: utf-8 -*-
# 生成《XWiki 与 AI 融合：应用场景与落地路径》汇报文档。
import os

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "XWiki与AI融合-应用场景与落地路径.docx")

NAVY = RGBColor(0x1E, 0x3A, 0x5F)
TEAL = RGBColor(0x0F, 0x76, 0x6E)
INK = RGBColor(0x1F, 0x29, 0x37)
GRAY = RGBColor(0x5B, 0x6B, 0x7F)
LIGHT_GRAY = RGBColor(0x8A, 0x97, 0xA6)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)

HEI = "微软雅黑"
SONG = "宋体"
NAVY_HEX = "1E3A5F"
PANEL_HEX = "F4F7FA"
BAND_HEX = "EAF4F3"
BORDER_HEX = "D5DEE7"

CONTENT_W = Cm(16.6)


# ---------------------------------------------------------------- 基础排版工具
def set_run(run, font=SONG, size=12, bold=False, color=INK, italic=False):
    run.font.name = font
    run.font.size = Pt(size)
    run.bold = bold
    run.italic = italic
    if color is not None:
        run.font.color.rgb = color
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.append(rfonts)
    for attr in ("w:ascii", "w:hAnsi", "w:eastAsia", "w:cs"):
        rfonts.set(qn(attr), font)


def shade(cell, hex_color):
    tcpr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hex_color)
    tcpr.append(shd)


def cell_margins(table, top=70, bottom=70, left=110, right=110):
    tblpr = table._tbl.tblPr
    mar = OxmlElement("w:tblCellMar")
    for side, value in (("top", top), ("left", left), ("bottom", bottom), ("right", right)):
        node = OxmlElement(f"w:{side}")
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")
        mar.append(node)
    tblpr.append(mar)


def table_borders(table, color=BORDER_HEX):
    tblpr = table._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), "4")
        el.set(qn("w:space"), "0")
        el.set(qn("w:color"), color)
        borders.append(el)
    tblpr.append(borders)


def keep_with_next(paragraph, value=True):
    paragraph.paragraph_format.keep_with_next = value


def bottom_rule(paragraph, color=NAVY_HEX, size=8):
    ppr = paragraph._p.get_or_add_pPr()
    pbdr = OxmlElement("w:pBdr")
    bottom = OxmlElement("w:bottom")
    bottom.set(qn("w:val"), "single")
    bottom.set(qn("w:sz"), str(size))
    bottom.set(qn("w:space"), "6")
    bottom.set(qn("w:color"), color)
    pbdr.append(bottom)
    ppr.append(pbdr)


def add_page_field(paragraph):
    run = paragraph.add_run()
    fld_begin = OxmlElement("w:fldChar")
    fld_begin.set(qn("w:fldCharType"), "begin")
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = " PAGE "
    fld_end = OxmlElement("w:fldChar")
    fld_end.set(qn("w:fldCharType"), "end")
    fld_sep = OxmlElement("w:fldChar")
    fld_sep.set(qn("w:fldCharType"), "separate")
    placeholder = OxmlElement("w:t")
    placeholder.text = "1"
    run._r.append(fld_begin)
    run._r.append(instr)
    run._r.append(fld_sep)
    run._r.append(placeholder)
    run._r.append(fld_end)
    set_run(run, SONG, 9, color=LIGHT_GRAY)


# ---------------------------------------------------------------- 文档级设置
doc = Document()

section = doc.sections[0]
section.page_width = Cm(21.0)
section.page_height = Cm(29.7)
section.left_margin = Cm(2.2)
section.right_margin = Cm(2.2)
section.top_margin = Cm(2.4)
section.bottom_margin = Cm(2.2)
section.header_distance = Cm(1.2)
section.footer_distance = Cm(1.1)
section.different_first_page_header_footer = True

normal = doc.styles["Normal"]
normal.font.name = SONG
normal.font.size = Pt(12)
normal.element.rPr.rFonts.set(qn("w:eastAsia"), SONG)
normal.paragraph_format.line_spacing = 1.5
normal.paragraph_format.space_before = Pt(0)
normal.paragraph_format.space_after = Pt(6)

# 页眉页脚（首页除外）
header_p = section.header.paragraphs[0]
header_p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
set_run(header_p.add_run("XWiki 与 AI 融合方案汇报"), SONG, 9, color=LIGHT_GRAY)

footer_p = section.footer.paragraphs[0]
footer_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
set_run(footer_p.add_run("— "), SONG, 9, color=LIGHT_GRAY)
add_page_field(footer_p)
set_run(footer_p.add_run(" —"), SONG, 9, color=LIGHT_GRAY)


# ---------------------------------------------------------------- 内容块
def h1(text, number=None):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(14)
    p.paragraph_format.space_after = Pt(8)
    p.paragraph_format.line_spacing = 1.2
    keep_with_next(p)
    if number:
        set_run(p.add_run(f"{number}  "), HEI, 18, bold=True, color=TEAL)
    set_run(p.add_run(text), HEI, 18, bold=True, color=NAVY)
    bottom_rule(p)
    return p


def h2(text):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(11)
    p.paragraph_format.space_after = Pt(5)
    p.paragraph_format.line_spacing = 1.3
    keep_with_next(p)
    set_run(p.add_run(text), HEI, 13.5, bold=True, color=NAVY)
    return p


def h3(text):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(10)
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.line_spacing = 1.3
    keep_with_next(p)
    set_run(p.add_run(text), HEI, 12, bold=True, color=INK)
    return p


def para(text, indent=True, size=11, color=INK, space_after=7, line=1.5):
    p = doc.add_paragraph()
    p.paragraph_format.line_spacing = line
    p.paragraph_format.space_after = Pt(space_after)
    if indent:
        p.paragraph_format.first_line_indent = Pt(size * 2)
    set_run(p.add_run(text), SONG, size, color=color)
    return p


def rich_para(parts, indent=True, size=11, space_after=7, line=1.5):
    # parts: [(text, bold, color)]
    p = doc.add_paragraph()
    p.paragraph_format.line_spacing = line
    p.paragraph_format.space_after = Pt(space_after)
    if indent:
        p.paragraph_format.first_line_indent = Pt(size * 2)
    for text, bold, color in parts:
        set_run(p.add_run(text), SONG, size, bold=bold, color=color)
    return p


def bullet(text, bold_lead=None, size=11):
    p = doc.add_paragraph()
    p.paragraph_format.left_indent = Cm(0.75)
    p.paragraph_format.first_line_indent = Cm(-0.45)
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.line_spacing = 1.5
    set_run(p.add_run("· "), SONG, size, bold=True, color=TEAL)
    if bold_lead:
        set_run(p.add_run(bold_lead), SONG, size, bold=True, color=INK)
    set_run(p.add_run(text), SONG, size, color=INK)
    return p


def numbered(num, bold_lead, text, size=11):
    p = doc.add_paragraph()
    p.paragraph_format.left_indent = Cm(0.9)
    p.paragraph_format.first_line_indent = Cm(-0.9)
    p.paragraph_format.space_after = Pt(5)
    p.paragraph_format.line_spacing = 1.5
    set_run(p.add_run(f"{num}. "), HEI, size, bold=True, color=TEAL)
    set_run(p.add_run(bold_lead), SONG, size, bold=True, color=INK)
    set_run(p.add_run(text), SONG, size, color=INK)
    return p


def callout(title, body):
    table = doc.add_table(rows=1, cols=1)
    table.autofit = False
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.columns[0].width = CONTENT_W
    cell = table.cell(0, 0)
    cell.width = CONTENT_W
    shade(cell, BAND_HEX)
    cell_margins(table, top=140, bottom=140, left=200, right=200)
    table_borders(table, color="CFE3E0")

    p = cell.paragraphs[0]
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.line_spacing = 1.4
    set_run(p.add_run(title), HEI, 11, bold=True, color=TEAL)
    p2 = cell.add_paragraph()
    p2.paragraph_format.space_after = Pt(0)
    p2.paragraph_format.line_spacing = 1.5
    set_run(p2.add_run(body), SONG, 11, color=INK)
    spacer = doc.add_paragraph()
    spacer.paragraph_format.space_after = Pt(2)
    spacer.paragraph_format.line_spacing = 1.0
    set_run(spacer.add_run(""), SONG, 6)


def figure(path, width_cm, caption):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(8)
    p.paragraph_format.space_after = Pt(4)
    keep_with_next(p)
    p.add_run().add_picture(path, width=Cm(width_cm))
    cap = doc.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cap.paragraph_format.space_after = Pt(12)
    set_run(cap.add_run(caption), SONG, 9, color=LIGHT_GRAY)


def table(headers, rows, widths, header_size=9.5, body_size=9, first_col_bold=False):
    t = doc.add_table(rows=1, cols=len(headers))
    t.autofit = False
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    table_borders(t)
    cell_margins(t, top=45, bottom=45, left=100, right=100)

    hdr = t.rows[0]
    trpr = hdr._tr.get_or_add_trPr()
    trpr.append(OxmlElement("w:tblHeader"))
    for i, text in enumerate(headers):
        cell = hdr.cells[i]
        cell.width = Cm(widths[i])
        shade(cell, NAVY_HEX)
        p = cell.paragraphs[0]
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.line_spacing = 1.25
        if i > 0:
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        set_run(p.add_run(text), HEI, header_size, bold=True, color=WHITE)

    for r, row in enumerate(rows):
        cells = t.add_row().cells
        for i, text in enumerate(row):
            cell = cells[i]
            cell.width = Cm(widths[i])
            if r % 2 == 1:
                shade(cell, PANEL_HEX)
            p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.32
            bold = first_col_bold and i == 0
            set_run(p.add_run(text), SONG, body_size, bold=bold, color=INK)
    for row in t.rows:
        row._tr.get_or_add_trPr().append(OxmlElement("w:cantSplit"))
    after = doc.add_paragraph()
    after.paragraph_format.space_after = Pt(4)
    after.paragraph_format.line_spacing = 1.0
    set_run(after.add_run(""), SONG, 6)
    return t


# ---------------------------------------------------------------- 封面
def cover():
    for _ in range(3):
        p = doc.add_paragraph()
        p.paragraph_format.space_after = Pt(0)
        set_run(p.add_run(""), SONG, 12)

    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(6)
    set_run(p.add_run("技 术 汇 报"), HEI, 10.5, bold=True, color=TEAL)

    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(10)
    p.paragraph_format.space_after = Pt(6)
    p.paragraph_format.line_spacing = 1.25
    set_run(p.add_run("XWiki 与 AI 融合"), HEI, 34, bold=True, color=NAVY)

    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(10)
    p.paragraph_format.line_spacing = 1.3
    set_run(p.add_run("应用场景与落地路径"), HEI, 24, bold=True, color=NAVY)

    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(6)
    p.paragraph_format.space_after = Pt(0)
    set_run(p.add_run("知识库平台（Confluence 替代）的 AI 能力规划"), SONG, 13, color=GRAY)
    bottom_rule(p, color=TEAL_HEX, size=10)

    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(14)
    p.paragraph_format.space_after = Pt(40)
    p.paragraph_format.line_spacing = 1.6
    set_run(p.add_run("结论先行：工具已经能用，接下来要证明它值得推广。"), SONG, 11, italic=True, color=GRAY)

    info = [
        ("汇报主题", "XWiki 与 AI 的结合方式、应用场景与分阶段落地建议"),
        ("适用范围", "公司内网知识库平台（基于 XWiki 18.1 二次开发）"),
        ("汇报人", "【待填】"),
        ("汇报对象", "【待填】"),
        ("日期", "2026 年 12 月"),
        ("文档版本", "v1.0"),
    ]
    t = doc.add_table(rows=0, cols=2)
    t.autofit = False
    for key, value in info:
        cells = t.add_row().cells
        cells[0].width = Cm(3.2)
        cells[1].width = Cm(13.4)
        p0 = cells[0].paragraphs[0]
        p0.paragraph_format.space_after = Pt(3)
        set_run(p0.add_run(key), SONG, 10, color=LIGHT_GRAY)
        p1 = cells[1].paragraphs[0]
        p1.paragraph_format.space_after = Pt(3)
        set_run(p1.add_run(value), SONG, 10, color=INK)

    doc.add_page_break()


TEAL_HEX = "0F766E"

# ---------------------------------------------------------------- 一、结论摘要
def section_summary():
    h1("结论摘要", "一")
    para("本报告回答三个问题：XWiki 和 AI 能结合成什么样、哪些场景真正值得做、我们已经走到哪一步、下一步怎么走。"
         "为避免“讲概念”，全文尽量以我们在代码里已经实现或明确规划的能力为依据。", indent=True)

    h2("1.1 五条结论")
    numbered(1, "结合方式不是“加个聊天框”，而是三层递进的能力。",
             "知识问答（L1）→ 写作与治理（L2）→ 可被 AI Agent 调用的知识底座（L3）。三层共用同一套索引、"
             "权限与配置，前一层的投入不会因为做后一层而废弃。")
    numbered(2, "长期价值最大的是 L3，而不是问答框。",
             "L1、L2 是“人用 wiki 更省力”；L3 是“AI 直接把 wiki 当作可检索、可写入的工作记忆”。"
             "过去一年行业在这一点上已经收敛到 MCP 这个标准协议，方向是确定的。")
    numbered(3, "我们的自研模块已经把 L1 做完、L3 做到可用原型。",
             "语义检索问答（逐条引用、流式输出）、全站浮窗、MCP 服务端（10 个工具、个人令牌、"
             "调用审计）已经跑通，不再停留在调研阶段。")
    numbered(4, "真正的差异点在权限和数据闭环，不在模型。",
             "检索阶段就按 XWiki 原生权限逐条过滤，模型看到的只是提问者有权看的内容；模型与索引都在内网。"
             "这意味着换模型、换供应商，这套结构都不用重做。")
    numbered(5, "落地节奏建议“先能用、再好用、最后可被调用”。",
             "一期收尾已具备演示条件；二期做写作助手与存量文档治理；三期做 Agent 底座与 IM 机器人。"
             "每一期都能独立交付价值，不存在“全部做完才有用”。")

    callout("一句话建议",
            "以“一期能力在 1–2 个部门试点 + 二期立项”的方式推进：先用真实提问数据证明准确率与使用意愿，"
            "再决定三期投入。这样最坏的结果是“多了一个没推广起来的功能”，而不是“投了一大笔钱没见效”。")

    h2("1.2 三个关键判断")
    bullet("AI 对知识库最大的改变不是“能问答”，而是把知识的消费方式从“人翻目录”变成“人提问、机器调用”。",
           bold_lead="入口在变：")
    bullet("过去 AI 只能读正文，现在能读页面结构、附件正文、历史版本，还能写回。知识库从“只读资料”变成“可操作对象”。",
           bold_lead="边界在扩：")
    bullet("模型会迭代、会换供应商，但“权限怎么管、数据在哪、审计怎么留”是我们自己的资产，值得优先投入。",
           bold_lead="资产在哪：")

    doc.add_page_break()


# ---------------------------------------------------------------- 二、背景
def section_background():
    h1("背景：迁移之后的新问题", "二")

    h2("2.1 存量内容成了“沉睡资产”")
    para("把 Confluence 换掉，解决的是“平台贵、不可控”的问题；但迁移完成并不等于知识被用起来。从日常反馈看，"
         "迁移后的知识库普遍面临三个结构性痛点，而这三点恰好是 AI 擅长的地方。")

    table(
        ["痛点", "具体表现", "传统做法", "AI 介入后"],
        [
            ["找不到", "知道“应该有这个文档”，但搜不到；关键词对不上就出不来；目录靠人维护，越维护越乱。",
             "优化目录、加标签、做培训", "用自然语言描述需求，直接给答案并附原文链接"],
            ["写不动", "写一篇规范文档要反复查资料、对齐格式，成本高，于是能不写就不写。",
             "模板、写作规范", "选中素材直接生成初稿；摘要、翻译、改写一键完成"],
            ["管不住", "内容过期、重复、口径不一致，没人有精力逐页清理。",
             "定期人工巡检", "批量识别过期页面、生成摘要与标签、发现口径冲突"],
        ],
        widths=[2.2, 6.4, 3.6, 4.4], first_col_bold=True)
    para("这三个痛点合起来，本质是同一件事：知识的“生产”和“消费”都太依赖人。AI 的价值就在于把这两端都变轻。",
         indent=True)

    h2("2.2 为什么是 XWiki，而不是再买一个 AI 知识库")
    para("市面上有大量“AI 知识库”产品，但对我们来说，把 AI 能力长在现有 XWiki 上比另起一套更划算，原因有四条：")
    bullet("我们本来就在做二次开发，能改代码、能定权限、能补监控，不存在“厂商不给改”的问题。",
           bold_lead="可控：")
    bullet("页面级、空间级、组级的权限体系已经存在且经过验证。AI 直接复用这套规则，不需要再造一套 ACL，也不会出现“AI 能看到但人看不到”的漏洞。",
           bold_lead="权限原生：")
    bullet("模型走公司内网网关，索引和页面都不出域。这一点决定了方案能不能过安全评审。",
           bold_lead="可自托管：")
    bullet("XWiki 的内容不只是文本，还有对象、类、应用（AWM）。AI 不只可以“读文章”，还可以读结构化数据、按字段查询。",
           bold_lead="结构化：")
    para("反过来说，如果另买一个 AI 知识库，就会出现“两套知识、两套权限、两份维护成本”，"
         "而且和 Confluence 迁移这件事完全脱节——迁移过来的内容反而用不上。", indent=True)

    doc.add_page_break()


# ---------------------------------------------------------------- 三、三种形态
def section_forms():
    h1("XWiki 与 AI 结合的三种形态", "三")
    para("把“XWiki + AI”拆开看，能落地的形态只有三种。它们不是互相替代的关系，而是能力递进："
         "下层做好，上层才成立；上层做好，下层的价值被放大。")

    h2("3.1 L1 知识问答：把“找文档”变成“问一句”")
    para("这是最容易理解、也最容易演示的一层。员工在浮窗或问答页输入问题，系统做四件事："
         "把问题转成向量、在索引里找相似片段、按当前用户权限逐条过滤、把剩下的片段交给模型生成带引用的回答。")
    rich_para([("与“接个大模型”最本质的区别是可追溯：", True, INK),
               ("每条结论后面都有 [1] [2] 这样的编号，对应到具体页面；点一下跳到原文。"
                "资料里没有的内容，要求模型明确说“没有”，而不是编一个看起来合理的答案。", False, INK)])
    para("用户能感知到的形态有三个：右下角的全站浮窗、独立的问答页（带示例问题）、以及可以嵌进任意页面的问答控件。")

    h2("3.2 L2 写作与治理：把“写文档”变轻")
    para("这一层解决的不是“查”，而是“产出”和“维护”。它有两个方向：")
    bullet("在编辑器里选中一段文字，直接做摘要、翻译、改写、扩写；也可以按预设的提示词模板生成固定格式的内容（如会议纪要、周报、方案框架）。",
           bold_lead="写作侧：")
    bullet("对存量页面批量生成摘要、打标签、识别过期内容、检查术语与口径是否一致。迁移过来的老文档越多，这一层的价值越大——相当于顺手把历史欠账还了。",
           bold_lead="治理侧：")
    para("这一层技术门槛低于 L1（只需要对话模型，不需要向量检索），但业务感知最强，适合作为二期的主攻方向。")

    h2("3.3 L3 Agent 底座：让知识库成为 AI 的工具")
    para("MCP（Model Context Protocol）可以理解为“AI 应用与外部系统之间的标准接口”——类比 USB："
         "以前每个 AI 工具要对接每个系统，各写一套适配；有了标准接口，AI 工具只要支持 MCP，就能直接调用任何支持 MCP 的系统。")
    para("把 XWiki 包装成 MCP 服务端之后，Claude Code、Cursor 或公司内部的 Agent 可以直接：")
    bullet("读页面、读页面树、读历史版本与差异、读出链与反链、读附件正文（PDF/Word 自动抽取）。")
    bullet("按关键词或语义检索全库内容，返回带页面定位的片段。")
    bullet("新建页面、按版本号修改页面——修改必须带上“我看到的是哪个版本”，避免覆盖别人的编辑。")
    para("这带来的场景变化很直接：工程师在 IDE 里问“我们内部这个组件的初始化顺序是什么”，Agent 会去 wiki 查，"
         "而不是靠训练数据瞎猜；开会时让 Agent 把纪要写成页面、把待办拆成任务、把表格变成 AWM 应用。"
         "这些是“聊天框”给不了的。")

    h2("3.4 三种形态的定位对比")
    table(
        ["", "L1 知识问答", "L2 写作与治理", "L3 Agent 底座"],
        [
            ["谁在用", "全体员工", "文档作者、知识运营", "AI 工具与 Agent"],
            ["入口", "浮窗 / 问答页 / 内嵌", "编辑器工具栏 / 批量任务", "MCP 端点"],
            ["依赖", "对话模型 + 向量模型", "只需对话模型", "MCP + 令牌鉴权"],
            ["当前状态", "已实现，可演示", "规划中（二期）", "原型可用（写工具已通）"],
            ["价值", "少翻目录，答案可溯源", "降低写作与维护成本", "知识库变成 AI 可调用的资产"],
        ],
        widths=[2.4, 4.6, 4.6, 5.0], first_col_bold=True)

    figure(os.path.join(HERE, "arch.png"), 16.6, "图 1　分层能力架构：彩色为本项目自研模块，白色为 XWiki 原生能力")


# ---------------------------------------------------------------- 四、场景
def section_scenarios():
    doc.add_page_break()
    h1("应用场景：九个能落地的方向", "四")
    para("场景不按技术分类，按“谁在什么情况下受益”来排。下表是全景，后面挑四个展开说明。")

    h2("4.1 场景全景")
    table(
        ["场景", "主要用户", "AI 做什么", "价值"],
        [
            ["制度与流程问答", "全员", "自然语言问报销、考勤、采购流程，回答附制度原文链接",
             "减少 HR / 行政重复答疑"],
            ["新人入职自助", "新员工", "按岗位给出学习路径与必读文档，随问随答",
             "缩短上手周期"],
            ["研发知识检索", "研发", "在 IDE 里通过 Agent 查组件用法、接口约定、踩坑记录",
             "少打断同事，少重复踩坑"],
            ["运维手册与故障复盘", "运维 / SRE", "按现象检索历史故障与处置步骤，附复盘原文",
             "缩短故障定位时间"],
            ["售前方案复用", "售前 / 交付", "按客户行业与需求检索历史方案、投标素材",
             "提高方案复用率"],
            ["会议纪要到任务", "管理者 / PM", "把纪要整理成页面，拆分待办并归档",
             "减少会后手工整理"],
            ["存量文档治理", "知识运营", "批量生成摘要与标签，识别过期页面",
             "让老文档重新可用"],
            ["跨系统知识联动", "全员", "在 IM 群里 @机器人 提问，答案来自 wiki",
             "不打断工作流"],
            ["交付文档一致性", "交付", "检查同类交付物的章节结构、术语是否一致",
             "降低返工与投诉"],
        ],
        widths=[3.5, 2.6, 6.3, 4.2], first_col_bold=True, body_size=9)

    h2("4.2 四个重点场景展开")

    h3("场景一：制度与流程问答（覆盖面最广）")
    rich_para([("现在的做法：", True, TEAL),
               ("员工在群里问 HR，HR 复制粘贴回答；或者自己去翻目录，翻不到就放弃。同一个问题一年被问几十遍。", False, INK)], indent=False)
    rich_para([("引入 AI 后：", True, TEAL),
               ("员工在浮窗里问“出差住宿标准是多少，超标怎么审批”，系统返回答案并附《差旅管理办法》的段落链接；"
                "如果制度里没写，会明确说“资料中没有提到”，而不是编一个数。", False, INK)], indent=False)
    rich_para([("衡量方式：", True, TEAL),
               ("统计高频问题的重复提问次数是否下降、HR 答疑工时是否减少。这是最容易向业务方证明价值的一个场景。", False, INK)], indent=False)

    h3("场景二：研发知识检索与 AI 编程助手联动（差异化最强）")
    rich_para([("痛点：", True, TEAL),
               ("组件怎么初始化、某个配置项的默认值是多少、上次这个报错怎么解决的——这些答案都在 wiki 里，"
                "但工程师不会为了一个问题去翻 wiki，于是直接问同事，同事也被打断。", False, INK)], indent=False)
    rich_para([("引入 AI 后：", True, TEAL),
               ("在 Claude Code / Cursor 里通过 MCP 连上 wiki，Agent 自己检索并引用原文。"
                "工程师留在编辑器里，不用切换上下文；答案仍然可溯源，不是模型猜的。", False, INK)], indent=False)
    rich_para([("为什么重要：", True, TEAL),
               ("这是“知识库”和“研发日常工具链”第一次真正打通。别的知识库产品给不了这个，因为它没有 MCP 服务端，"
                "也没有和我们权限体系对齐的身份。", False, INK)], indent=False)

    h3("场景三：会议纪要到任务闭环")
    rich_para([("现在的做法：", True, TEAL),
               ("会后有人整理纪要、发邮件、再手工录入任务系统；整理的人一忙，纪要就烂在聊天记录里。", False, INK)], indent=False)
    rich_para([("引入 AI 后：", True, TEAL),
               ("把会议记录交给 Agent，由它按模板生成纪要页面、拆分待办、关联到相关项目页面。"
                "写操作有版本校验和作者归属，出问题能追溯到具体是谁（哪个令牌）改的。", False, INK)], indent=False)

    h3("场景四：存量文档治理（迁移项目的直接红利）")
    rich_para([("背景：", True, TEAL),
               ("从 Confluence 迁过来的内容里，有大量没有摘要、没有标签、几年没人看的页面。人工巡检不现实。", False, INK)], indent=False)
    rich_para([("引入 AI 后：", True, TEAL),
               ("批量给页面生成 100 字摘要与 3–5 个标签；按“最后修改时间 + 被引用次数 + 是否被问答命中”识别候选过期页面，"
                "交给人确认。治理的产出又反过来提升检索质量——这是个正循环。", False, INK)], indent=False)

    h2("4.3 边界：哪些场景现在不建议做")
    para("把边界讲清楚，比把能力讲满更容易建立信任。以下三类建议明确排除：")
    bullet("需要强实时数据的（如“现在库存多少”）。知识库有索引延迟，这类问题应该走向业务系统的接口，不要用 RAG 硬凑。")
    bullet("结论必须承担合规责任的（法律意见、财务口径、人事决定）。AI 可以辅助找依据，但不能作为最终结论。")
    bullet("没有原始资料支撑的判断。没有素材时模型只能编，这类需求本质上不是知识库能解决的，应该先补文档。")


# ---------------------------------------------------------------- 五、现状
def section_status():
    doc.add_page_break()
    h1("我们已经具备什么", "五")
    para("这一节是汇报的事实基础：下面列的每一条都在当前分支上实现了，不是规划。")

    h2("5.1 能力清单")
    table(
        ["能力", "说明", "状态"],
        [
            ["语义问答", "向量检索 + 关键词兜底，取前 5 个片段，逐条引用，支持流式输出", "已实现"],
            ["全站浮窗", "右下角气泡，全站启用，可在任意页面打开", "已实现"],
            ["问答页", "独立入口，带示例问题与使用说明", "已实现"],
            ["增量索引", "页面保存即入队，提问前最多补 5 页，避免索引永远落后", "已实现"],
            ["全量重建", "后台任务执行，有进度与统计，可在管理页触发", "已实现"],
            ["MCP 服务端", "标准 JSON-RPC，10 个工具，可被 Claude Code / Cursor 直接连接", "原型可用"],
            ["读写工具", "读页面 / 树 / 历史 / 反链 / 附件，建页 / 改页", "已实现"],
            ["令牌管理", "个人访问令牌，read / write 作用域，强制有效期，页面内自助管理", "已实现"],
            ["调用审计", "记录谁、用哪个令牌、调了什么工具、结果如何", "已实现"],
            ["写作与治理", "摘要、翻译、改写、批量打标签、过期识别", "二期规划"],
        ],
        widths=[3.0, 11.0, 2.6], body_size=9)

    h2("5.2 四个关键设计取舍")
    para("这几个决定看起来是技术细节，实际上决定了这套东西能不能在内网推得开。")

    h3("① 权限不旁路：先过滤，再给模型")
    para("检索回来的片段会逐条用 XWiki 的 VIEW 权限校验，没有权限的直接丢弃，模型根本看不到。"
         "这不是“回答完再检查”，也不是“在提示词里告诉模型别乱说”——后者在工程上不可靠。")
    figure(os.path.join(HERE, "flow.png"), 16.6, "图 2　一次问答的关键链路，红色为权限卡点")

    h3("② 双路召回：AI 组件故障时问答仍可用")
    para("向量检索优先；当向量索引不可用或向量服务超时时，自动退回关键词检索。这样即使模型网关抖动、"
         "embedding 服务挂了，问答功能也只是“答得差一点”，而不是“整个不能用”。对内部系统来说，可用性比效果上限更重要。")

    h3("③ 写操作安全：三道闸")
    bullet("新建页面时如果已存在，直接拒绝，要求改用修改接口——避免误覆盖。", bold_lead="存在性检查：")
    bullet("修改必须带上“我看到的版本号”，版本不一致就报冲突，要求重新读取。", bold_lead="版本校验：")
    bullet("同一页面的并发写按页面加锁，避免两个 Agent 同时改一页导致丢失更新。", bold_lead="按页互斥：")

    h3("④ 令牌最小化：可回收、可追溯、不可永久")
    para("MCP 用的是个人访问令牌，不是共享账号：令牌绑定到具体用户，权限就是这个用户的权限；有 read / write 作用域，"
         "默认只给读；有效期强制填写，不提供“永不过期”选项；数据库里只存哈希；调用留审计。"
         "出事时可以精确吊销某一个令牌，而不是把整个功能关掉。")

    h2("5.3 自研与官方方案的关系")
    para("XWiki 官方也有一条 AI 产品线（社区扩展 ai-llm），我们的做法是参考它的产品思路，自己实现。差别在于：")
    table(
        ["维度", "官方扩展", "我们的自研模块"],
        [
            ["安装形态", "装多个扩展，需锁定版本矩阵，混装容易冲突", "随主工程编译，与 18.1 主线一致"],
            ["鉴权", "依赖 OpenID Connect Provider 扩展", "复用现有登录态 + 个人访问令牌"],
            ["权限", "按 XWiki 权限过滤", "按 XWiki 权限过滤，且可按公司模型定制"],
            ["可观测性", "较薄，排障依赖日志", "自带索引统计与调用审计"],
            ["维护成本", "跟随上游升级", "自行维护（这是代价）"],
        ],
        widths=[2.4, 7.0, 7.2], first_col_bold=True, body_size=9)

    h2("5.4 目前还不够的地方")
    para("下面这些问题不解决，推广到全公司会遇到瓶颈。建议在二期一并处理：")
    bullet("没有检索质量面板，不知道哪些问题答得差、哪些页面从没被命中。", bold_lead="效果看不见：")
    bullet("用户无法对答案点赞或纠错，模型和索引都缺少反馈信号。", bold_lead="没有反馈闭环：")
    bullet("中文长文档的切块策略还比较朴素，表格与代码块的切分容易丢上下文。", bold_lead="切块偏简单：")
    bullet("没有按部门 / 空间的限流与配额，高峰期可能把模型网关打满。", bold_lead="缺少限流：")
    bullet("目前是“全库一个索引”，还不能按知识域分别配置范围与策略。", bold_lead="知识域未隔离：")


# ---------------------------------------------------------------- 六、技术方案
def section_tech():
    doc.add_page_break()
    h1("技术方案要点", "六")
    para("这一节面向技术评审，业务侧可以只看结论：不引入新的中间件，不改变现有搜索，不把数据送出内网。")

    h2("6.1 部署形态")
    table(
        ["组件", "作用", "说明"],
        [
            ["XWiki 18.1", "承载页面、权限、索引与 AI 接口", "现有部署，无需改造"],
            ["AI 模块", "问答、索引、MCP、令牌", "随工程编译，无外部依赖"],
            ["Solr", "两套 core：wiki core 与向量 core", "向量 core 独立，不影响现有搜索"],
            ["模型网关", "提供 chat 与 embedding 两类接口", "OpenAI 兼容协议，内网部署"],
            ["反向代理", "统一入口与证书", "注意来源链接需使用外部域名"],
        ],
        widths=[3.0, 6.8, 6.8], first_col_bold=True, body_size=9)

    h2("6.2 配置项")
    para("所有 AI 相关配置集中在 xwiki.properties，换环境只改配置、不改代码：")
    table(
        ["配置项", "含义", "示例"],
        [
            ["ai.chat.baseUrl", "OpenAI 兼容接口地址（含 /v1）", "http://gateway.internal/v1"],
            ["ai.chat.apiKey", "网关签发的密钥，无鉴权可留空", "sk-****"],
            ["ai.chat.model", "对话模型名", "qwen2.5-72b-instruct"],
            ["ai.chat.maxTokens", "单次生成长度上限", "2048"],
            ["ai.embedding.baseUrl", "向量模型接口地址（含 /v1）", "http://gateway.internal/v1"],
            ["ai.embedding.model", "向量模型名，须与维度匹配", "bge-m3"],
            ["ai.embedding.dimensions", "向量维度，与模型输出一致", "1024"],
            ["ai.retrieval.minScore", "检索相似度下限，低于则丢弃", "0.3"],
        ],
        widths=[4.4, 7.4, 4.8], body_size=9)

    h2("6.3 安全设计")
    table(
        ["关注点", "做法"],
        [
            ["身份", "复用现有登录态；MCP 走个人访问令牌，令牌绑定到具体用户"],
            ["授权", "检索结果逐条校验 VIEW 权限；写操作用户权限不足则拒绝"],
            ["数据边界", "页面、附件、向量索引、模型调用全部在内网；不调用外部 API"],
            ["写保护", "存在性检查 + 版本校验 + 按页互斥，避免覆盖与丢更新"],
            ["审计", "记录调用者、令牌、工具、参数摘要、结果状态"],
            ["可关闭", "AI 是独立模块，关闭后 wiki 全部原有功能不受影响"],
        ],
        widths=[2.8, 13.8], first_col_bold=True, body_size=9)

    h2("6.4 性能与成本")
    para("三个需要提前说清楚的量：")
    bullet("取决于模型速度，一般在 1–3 秒；开启流式输出后首字延迟明显更低。", bold_lead="单次问答耗时：")
    bullet("页面数 × 平均切块数 × 每次向量化调用。粗估一个 5 万页的知识库，切块后在 20–40 万条量级，"
           "首次全量索引建议放在夜间以后台任务执行，可中断、可续跑。", bold_lead="索引成本：")
    bullet("向量索引只占存储，查询是毫秒级；真正的成本在模型调用，靠对话模型的配额与限流控制。",
           bold_lead="存储开销：")


# ---------------------------------------------------------------- 七、路线图
def section_roadmap():
    doc.add_page_break()
    h1("落地路线图", "七")
    para("三期划分的原则是：每一期都能独立交付价值，不依赖下一期；下一期复用上一期的索引与权限，不重复建设。")

    h2("7.1 三期规划")
    table(
        ["阶段", "目标", "主要交付物", "验收标准"],
        [
            ["一期\n已基本完成",
             "把问答跑通并能演示",
             "语义问答、全站浮窗、问答页、增量与全量索引、MCP 原型",
             "20 条真实业务问题，命中率与引用准确率达到可接受水平；低权限账号验证不越权"],
            ["二期\n建议下季度",
             "从“能查”到“好用”，并开始治理存量",
             "编辑器写作助手、批量摘要与打标签、过期页面识别、检索质量面板、用户反馈",
             "试点部门周活跃达到设定目标；过期文档处理量可统计"],
            ["三期\n视二期效果",
             "把知识库变成 Agent 底座",
             "MCP 正式开放、IM 机器人、多知识域隔离、限流与配额",
             "至少一个研发团队在 IDE 中常态化使用；Agent 调用量稳定"],
        ],
        widths=[2.6, 4.0, 5.6, 4.4], first_col_bold=True, body_size=9)

    h2("7.2 每一期解决什么问题")
    rich_para([("一期解决“有没有”：", True, INK),
               ("证明技术路线可行、权限能管住、答案能用。这一期的产出已经具备，缺的是真实业务问题的验证数据。", False, INK)])
    rich_para([("二期解决“用不用”：", True, INK),
               ("问答只是“偶尔用一下”，写作助手才是“每天都要用”。同时把迁移过来的存量文档治理一遍，"
                "既提升检索质量，也让老内容重新产生价值——这是迁移项目的直接红利。", False, INK)])
    rich_para([("三期解决“值不值”：", True, INK),
               ("当 AI 能直接调用知识库，知识库就从“一个网站”变成“公司的基础设施”。这一期的判断依据是二期的真实使用数据，"
                "不建议现在就承诺上线时间。", False, INK)])

    h2("7.3 关键前置条件")
    bullet("模型网关需要同时提供对话与向量化两类接口。只有对话接口时，二期（写作助手）可以先做，但问答能力无法启用。",
           bold_lead="接口：")
    bullet("明确哪些空间进索引、哪些不进；访客与外部人员是否可见。", bold_lead="范围：")
    bullet("反向代理下来源链接必须使用外部域名，否则引用点开是内网 IP。", bold_lead="域名：")
    bullet("指定 1–2 个试点部门，并约定验收口径（问题集、准确率、活跃度）。", bold_lead="试点：")


# ---------------------------------------------------------------- 八、价值
def section_value():
    h1("价值与度量", "八")
    para("“AI 提升了效率”这句话在汇报里没有说服力。建议用可测量的指标说话，并且先花两周测基线。")

    h2("8.1 指标设计")
    table(
        ["指标", "口径", "期望方向"],
        [
            ["检索命中率", "人工标注的问题集中，前 5 条片段包含答案的比例", "持续上升"],
            ["回答准确率", "抽样评审：结论正确且引用支撑成立的比例", "持续上升"],
            ["引用点击率", "回答中点开来源链接的比例", "反映可信度"],
            ["周活跃提问人数", "一周内至少提问一次的人数", "反映采纳度"],
            ["单次查找耗时", "从产生问题到拿到答案的时间（含翻目录）", "明显下降"],
            ["过期文档处理量", "经 AI 识别并由人工确认处理的页面数", "反映治理产出"],
            ["Agent 调用量", "MCP 工具调用次数与成功率", "反映基础设施价值"],
        ],
        widths=[3.4, 10.2, 3.0], first_col_bold=True, body_size=9)

    h2("8.2 工时节省的测算口径")
    para("不建议拍一个总数，建议用可核对的公式，让业务方自己代入：")
    callout("年化节省工时 ≈ 人均每周查找次数 × 使用人数 × 单次节省分钟数 × 48 周 ÷ 60",
            "其中“单次节省分钟数”= 改造前平均查找耗时 − 改造后平均耗时，两个数都在试点期实测；"
            "使用人数按试点部门实际活跃人数计，不外推到全公司，避免数字失真。")

    h2("8.3 先做两周基线测量")
    para("在推广前，用两周时间记录三件事：谁在问什么、问了多久、最后有没有找到。这三组数据既是价值测算的基线，"
         "也是二期优化检索的直接输入。没有基线就开始推广，后面很难说清楚到底改善了多少。")


# ---------------------------------------------------------------- 九、风险
def section_risk():
    h1("风险与应对", "九")
    table(
        ["风险", "可能的影响", "应对"],
        [
            ["模型编造内容", "用户看到似是而非的答案，一次错误就可能失去信任",
             "强制引用来源；资料不足时明确说没有；关键结论要求人工复核"],
            ["权限越界", "答出用户无权查看的内容，属安全事故",
             "检索阶段逐条校验权限；定期用低权限账号做越权测试"],
            ["索引质量不佳", "答案不准，用户放弃使用",
             "优化切块策略；建立问题集做回归；把检索质量面板做进二期"],
            ["模型服务不稳定", "问答不可用或变慢",
             "关键词兜底；超时与降级提示；不把 AI 放在关键业务路径上"],
            ["成本失控", "索引与调用费用超出预算",
             "限流与配额；全量索引夜间执行；按部门统计消耗"],
            ["供应商锁定", "换模型要重做适配",
             "坚持 OpenAI 兼容协议；模型名配置化，不在代码里写死"],
            ["组织不采纳", "功能上线但没人用",
             "选对试点部门；把入口放在用户已经在的地方（浮窗、IM、IDE）"],
            ["合规与审计", "无法回答“谁在什么时候问了什么”",
             "调用审计留痕；敏感空间不入索引；保留一键关闭能力"],
        ],
        widths=[3.0, 6.4, 7.2], first_col_bold=True, body_size=9)


# ---------------------------------------------------------------- 十、决策
def section_decisions():
    h1("需要决策与支持的事项", "十")
    para("以下五件事需要本次汇报明确，否则后续推进会有卡点：")

    numbered(1, "模型网关补上向量化接口。",
             "这是问答能力的前置条件。只有对话接口时，二期（写作助手）可以先做，但问答能力无法启用。")
    numbered(2, "确定可检索的数据范围与分级。",
             "哪些空间进索引、哪些明确排除、访客与外部人员是否可见，需要业务与安全共同确认。")
    numbered(3, "指定试点部门与验收口径。",
             "建议 1–2 个文档密度高、提问频繁的部门；同时约定问题集与准确率门槛。")
    numbered(4, "明确二期投入。",
             "粗估：后端 1 人、前端 0.5 人、知识运营 0.5 人，周期一个季度。")
    numbered(5, "安全评审：Agent 写权限的开放范围。",
             "建议先只对有明确需求的团队开放写权限，且限制在指定空间；读权限可先行全量开放。")

    callout("如果只能记住一句话",
            "这套东西的价值不在于“我们也有 AI 了”，而在于“公司十年积累的文档，第一次可以被机器直接使用”。")


# ---------------------------------------------------------------- 附录
def section_appendix():
    doc.add_page_break()
    h1("附录", "附")
    h2("A. 术语表")
    table(
        ["术语", "解释"],
        [
            ["RAG", "检索增强生成。先从知识库检索相关片段，再让模型基于片段回答，可以减少编造。"],
            ["Embedding / 向量化", "把文本转成一串数字，语义相近的文本在向量空间里距离更近，用于语义检索。"],
            ["Chunk / 分块", "把长页面切成小段再向量化。切得太大检索不准，太小丢上下文。"],
            ["MCP", "Model Context Protocol，AI 应用调用外部系统工具的标准协议。"],
            ["PAT", "个人访问令牌。用于程序化访问，绑定到具体用户，可设作用域与有效期。"],
            ["SSE", "服务器推送事件，用于让回答逐字输出的流式效果。"],
            ["Solr core", "Solr 中的独立索引单元。向量索引单独一个 core，与现有搜索互不影响。"],
        ],
        widths=[3.4, 13.2], first_col_bold=True, body_size=9)

    h2("B. 参考资料与代码位置")
    para("本报告的技术细节均可在代码与调研文档中核对：", indent=True)
    bullet("AI 模块：xwiki-platform-core/xwiki-platform-ai（问答、索引、MCP、令牌）")
    bullet("调研文档：docs/2026-11-16-xwiki-ai-research.md（官方产品线、社区实践、部署踩坑）")
    bullet("官方扩展：github.com/xwiki-contrib/ai-llm；官方 MCP 公告见 xwiki.org 博客")
    bullet("协议规范：modelcontextprotocol.io")


# ---------------------------------------------------------------- 组装
cover()
section_summary()
section_background()
section_forms()
section_scenarios()
section_status()
section_tech()
section_roadmap()
section_value()
section_risk()
section_decisions()
section_appendix()

doc.core_properties.title = "XWiki 与 AI 融合：应用场景与落地路径"
doc.core_properties.subject = "知识库平台 AI 能力规划汇报"
doc.core_properties.author = "【待填】"
doc.core_properties.comments = "基于 xwiki-platform-ai 自研模块的现状与规划"

doc.save(OUT)
print("saved", OUT)
