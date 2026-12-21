# -*- coding: utf-8 -*-
"""生成汇报文档所需的两张示意图（Pillow 绘制），带文字溢出自检。"""
import math
import os

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
FONT_PATH = "/Library/Fonts/Arial Unicode.ttf"

INK = (31, 41, 55)
MUTED = (91, 107, 127)
FAINT = (138, 151, 166)
LINE = (154, 167, 182)
NAVY = (30, 58, 95)
PANEL = (244, 247, 250)
BG = (255, 255, 255)

WARNINGS = []
RECTS = []
SEGMENTS = []


def font(size):
    return ImageFont.truetype(FONT_PATH, size)


def rrect(draw, box, fill, outline, width=2, radius=10):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def text_center(draw, box, lines, fnt, fill, gap=1.45):
    x0, y0, x1, y1 = box
    if isinstance(lines, str):
        lines = lines.split("\n")
    heights = []
    for line in lines:
        bbox = draw.textbbox((0, 0), line, font=fnt)
        heights.append(bbox[3] - bbox[1])
    total = sum(heights) + (len(lines) - 1) * (fnt.size * (gap - 1) + fnt.size * 0.25)
    cy = (y0 + y1) / 2 - total / 2
    for line, h in zip(lines, heights):
        bbox = draw.textbbox((0, 0), line, font=fnt)
        w = bbox[2] - bbox[0]
        draw.text(((x0 + x1 - w) / 2, cy - bbox[1]), line, font=fnt, fill=fill)
        cy += h + fnt.size * (gap - 1) + fnt.size * 0.25


def card(draw, box, title, body=None, fill=BG, outline=LINE, title_fill=INK, body_fill=MUTED,
         title_size=30, body_size=23, width=2, name=""):
    rrect(draw, box, fill, outline, width=width)
    RECTS.append((name or title, box))
    x0, y0, x1, y1 = box
    tf = font(title_size)
    inner_w = (x1 - x0) - 36
    tw = draw.textlength(title, font=tf)
    if tw > inner_w:
        WARNINGS.append(f"title overflow [{name or title}] {tw:.0f} > {inner_w:.0f}")
    if body:
        bf = font(body_size)
        tb = draw.textbbox((0, 0), title, font=tf)
        th = tb[3] - tb[1]
        body_lines = body.split("\n")
        widths = [draw.textlength(l, font=bf) for l in body_lines]
        for line, w in zip(body_lines, widths):
            if w > inner_w:
                WARNINGS.append(f"body overflow [{name or title}] '{line}' {w:.0f} > {inner_w:.0f}")
        bl_h = [draw.textbbox((0, 0), l, font=bf)[3] - draw.textbbox((0, 0), l, font=bf)[1] for l in body_lines]
        body_h = sum(bl_h) + (len(body_lines) - 1) * (body_size * 0.55)
        total = th + 14 + body_h
        if total > (y1 - y0) - 16:
            WARNINGS.append(f"height overflow [{name or title}] {total:.0f} > {y1 - y0 - 16:.0f}")
        cy = y0 + (y1 - y0 - total) / 2
        draw.text(((x0 + x1 - (tb[2] - tb[0])) / 2, cy - tb[1]), title, font=tf, fill=title_fill)
        cy += th + 14
        for line, h in zip(body_lines, bl_h):
            bb = draw.textbbox((0, 0), line, font=bf)
            draw.text(((x0 + x1 - (bb[2] - bb[0])) / 2, cy - bb[1]), line, font=bf, fill=body_fill)
            cy += h + body_size * 0.55
    else:
        if draw.textbbox((0, 0), title, font=tf)[3] > (y1 - y0) - 12:
            WARNINGS.append(f"height overflow [{name or title}]")
        text_center(draw, box, title, tf, title_fill)


def arrow(draw, start, end, color=LINE, width=3, dashed=False, head=15):
    x0, y0 = start
    x1, y1 = end
    SEGMENTS.append((start, end))
    dx, dy = x1 - x0, y1 - y0
    length = math.hypot(dx, dy) or 1.0
    ux, uy = dx / length, dy / length
    shaft_end = (x1 - ux * head * 1.05, y1 - uy * head * 1.05)
    if dashed:
        step, on, t = 16, True, 0.0
        seg_len = length - head * 1.05
        while t < seg_len:
            t2 = min(t + step, seg_len)
            if on:
                draw.line([(x0 + ux * t, y0 + uy * t), (x0 + ux * t2, y0 + uy * t2)], fill=color, width=width)
            on = not on
            t = t2
    else:
        draw.line([start, shaft_end], fill=color, width=width)
    px, py = -uy, ux
    draw.polygon([
        (x1, y1),
        (x1 - ux * head * 1.2 + px * head * 0.55, y1 - uy * head * 1.2 + py * head * 0.55),
        (x1 - ux * head * 1.2 - px * head * 0.55, y1 - uy * head * 1.2 - py * head * 0.55),
    ], fill=color)


def band(draw, box):
    draw.rounded_rectangle(box, radius=14, fill=PANEL)


def architecture():
    W, H = 2400, 1520
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)

    d.text((70, 46), "XWiki 与 AI 融合：分层能力架构", font=font(54), fill=NAVY)
    d.text((72, 126), "彩色模块为本次自研的 AI 能力（xwiki-platform-ai），白色模块为 XWiki 平台原生能力",
           font=font(26), fill=MUTED)

    # 入口
    band(d, (60, 200, 2260, 400))
    d.text((90, 288), "入口", font=font(28), fill=FAINT)
    card(d, (230, 215, 810, 385), "员工（浏览器）", "查制度 · 查方案 · 写文档", title_size=31, body_size=23, name="员工")
    card(d, (860, 215, 1440, 385), "AI 编程助手", "Claude Code / Cursor / 内部 Agent", title_size=31, body_size=23, name="编程助手")
    card(d, (1490, 215, 2230, 385), "IM / 流程机器人", "群内提问 · 纪要自动归档", title_size=31, body_size=23, name="机器人")

    # 接入层
    band(d, (60, 440, 2260, 620))
    d.text((90, 518), "接入层", font=font(28), fill=FAINT)
    blue = dict(fill=(238, 246, 251), outline=(122, 168, 201))
    card(d, (230, 455, 520, 605), "全站浮窗", "右下角气泡", title_size=26, body_size=20, name="浮窗", **blue)
    card(d, (555, 455, 845, 605), "问答页", "/ai 入口", title_size=26, body_size=20, name="问答页", **blue)
    card(d, (880, 455, 1150, 605), "页面内嵌", "控件预览", title_size=26, body_size=20, name="内嵌", **blue)
    card(d, (1185, 455, 1600, 605), "MCP 端点", "标准协议 · JSON-RPC", title_size=26, body_size=20, name="MCP", **blue)
    card(d, (1635, 455, 2230, 605), "个人访问令牌 + 审计", "read / write 作用域 · 有效期强制",
         title_size=26, body_size=20, name="令牌", **blue)

    # 能力层
    band(d, (60, 660, 2260, 940))
    d.text((90, 785), "能力层", font=font(28), fill=FAINT)
    card(d, (230, 680, 1030, 920), "RAG 知识问答",
         "向量 + 关键词双路召回\nTop-5 片段 · 逐条引用 · 流式输出\n资料里没有，就说\"没有\"",
         fill=(234, 244, 243), outline=(95, 156, 150), title_size=36, body_size=23, width=3, name="RAG")
    card(d, (1075, 680, 1600, 920), "写作与治理",
         "摘要 · 翻译 · 改写\n批量打标签 · 过期识别",
         fill=(253, 246, 236), outline=(200, 160, 106), title_size=30, body_size=22, name="写作")
    card(d, (1645, 680, 2230, 920), "MCP 工具集",
         "10 个工具\n读页面 · 历史 · 附件\n建页 · 改页 · 冲突保护",
         fill=(234, 244, 243), outline=(95, 156, 150), title_size=30, body_size=22, name="工具集")

    # 索引层
    band(d, (60, 980, 2260, 1180))
    d.text((90, 1062), "索引层", font=font(28), fill=FAINT)
    purple = dict(fill=(243, 240, 250), outline=(138, 127, 181))
    card(d, (230, 995, 640, 1165), "分块", "600 字 / 80 字重叠\n中英混排切分", title_size=26, body_size=19, name="分块", **purple)
    card(d, (680, 995, 1120, 1165), "向量化", "OpenAI 兼容接口\n批量 8 条", title_size=26, body_size=19, name="向量化", **purple)
    card(d, (1160, 995, 1620, 1165), "向量索引", "独立 Solr core\n不动现有搜索", title_size=26, body_size=19, name="索引", **purple)
    card(d, (1660, 995, 2230, 1165), "增量更新", "保存即入队 · 提问前补索引\n全量重建走后台任务", title_size=26, body_size=19, name="增量", **purple)

    # 平台底座
    band(d, (60, 1220, 2260, 1400))
    d.text((90, 1298), "底座", font=font(28), fill=FAINT)
    card(d, (230, 1235, 800, 1385), "权限模型", "VIEW 校验 · SecureQuery", title_size=26, body_size=20, name="权限")
    card(d, (840, 1235, 1410, 1385), "页面 / 附件 / 对象", "版本历史 · 作者归属", title_size=26, body_size=20, name="页面")
    card(d, (1450, 1235, 2230, 1385), "Solr 检索", "现有 wiki core 保持不动", title_size=26, body_size=20, name="Solr")

    # 模型网关
    card(d, (230, 1425, 1560, 1495), "公司模型网关（内网 · OpenAI 兼容协议）", None,
         fill=NAVY, outline=NAVY, title_fill=BG, title_size=27, width=2, name="网关")
    d.text((230, 1502), "chat 模型 · embedding 模型 · 数据不出内网", font=font(21), fill=MUTED)

    # 垂直箭头
    for x in (500, 1350, 1990):
        arrow(d, (x, 390), (x, 452))
    arrow(d, (600, 607), (600, 676))
    arrow(d, (1350, 607), (1340, 676))
    arrow(d, (1900, 607), (1900, 676))
    arrow(d, (700, 924), (560, 991))
    arrow(d, (500, 1169), (500, 1231))
    arrow(d, (1300, 1169), (1300, 1231))

    # 能力层 → 模型网关：走右侧总线，避免横穿卡片
    bus = 2330
    arrow(d, (2262, 800), (bus - 2, 800), color=NAVY, width=3, dashed=True)
    arrow(d, (bus, 800), (bus, 1462), color=NAVY, width=3, dashed=True)
    arrow(d, (bus, 1462), (1566, 1462), color=NAVY, width=3, dashed=True)

    img.save(os.path.join(HERE, "arch.png"))
    print("arch.png", img.size)


def pipeline():
    W, H = 2320, 560
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)

    d.text((60, 40), "一次问答的关键链路", font=font(40), fill=NAVY)
    d.text((60, 100), "红色为权限卡点：校验发生在内容送进模型之前", font=font(24), fill=MUTED)

    steps = [
        ("提问", "自然语言问题", (238, 246, 251), (122, 168, 201)),
        ("向量化", "问题转成向量", (243, 240, 250), (138, 127, 181)),
        ("召回", "相似片段 Top-24", (243, 240, 250), (138, 127, 181)),
        ("权限过滤", "逐条校验 VIEW", (253, 232, 230), (192, 115, 106)),
        ("拼上下文", "取前 5 条并编号", (234, 244, 243), (95, 156, 150)),
        ("生成", "带引用的回答", (234, 244, 243), (95, 156, 150)),
    ]
    w, gap = 316, 74
    x = 60
    y0, y1 = 190, 380
    for i, (title, body, fill, outline) in enumerate(steps):
        card(d, (x, y0, x + w, y1), title, body, fill=fill, outline=outline,
             title_size=29, body_size=20, width=3 if i == 3 else 2, name=title)
        if i < len(steps) - 1:
            mid = (y0 + y1) // 2
            d.line([(x + w + 4, mid), (x + w + gap - 10, mid)], fill=FAINT, width=3)
            d.polygon([(x + w + gap - 4, mid), (x + w + gap - 20, mid - 8), (x + w + gap - 20, mid + 8)], fill=FAINT)
        x += w + gap

    d.text((60, 462), "关键点：模型看到的内容，就是提问者有权看的那部分——不是事后过滤，也不是靠提示词约束。",
           font=font(24), fill=MUTED)

    img.save(os.path.join(HERE, "flow.png"))
    print("flow.png", img.size)


def check_crossings():
    for start, end in SEGMENTS:
        for name, (rx0, ry0, rx1, ry1) in RECTS:
            rx0, ry0, rx1, ry1 = rx0 + 5, ry0 + 5, rx1 - 5, ry1 - 5
            hit = False
            for i in range(201):
                t = i / 200
                px = start[0] + (end[0] - start[0]) * t
                py = start[1] + (end[1] - start[1]) * t
                if rx0 < px < rx1 and ry0 < py < ry1:
                    hit = True
                    break
            if hit:
                WARNINGS.append(f"arrow {start}->{end} crosses card [{name}]")


if __name__ == "__main__":
    architecture()
    pipeline()
    check_crossings()
    print("warnings:", len(WARNINGS))
    for w in WARNINGS:
        print("  -", w)
