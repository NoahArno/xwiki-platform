# -*- coding: utf-8 -*-
"""把汇报 docx 转成 Markdown（标题层级、表格、图、提示框、列表）。"""
import re
import sys

from docx import Document
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph

SRC = sys.argv[1]
OUT = sys.argv[2]

doc = Document(SRC)


def runs_md(runs):
    """把一组 run 转成带 ** / * 标记的 markdown 文本。"""
    out = []
    for r in runs:
        t = r.text
        if not t:
            continue
        core = t.strip()
        if not core:
            out.append(t)
            continue
        lead = t[:len(t) - len(t.lstrip())]
        trail = t[len(t.rstrip()):]
        piece = core
        if r.italic:
            piece = f"*{piece}*"
        if r.bold:
            piece = f"**{piece}**"
        out.append(lead + piece + trail)
    return "".join(out)


def plain(par):
    return "".join(r.text for r in par.runs)


def kind_of(par):
    runs = [r for r in par.runs if r.text.strip()]
    if not runs:
        return "empty", 0
    size = max((r.font.size.pt for r in runs if r.font.size), default=0)
    bold = all(r.bold for r in runs if r.font.size and r.font.size.pt >= 11)
    if size >= 30:
        return "title", size
    if size >= 22:
        return "subtitle", size
    if size >= 17:
        return "h1", size
    if size >= 13:
        return "h2", size
    if size >= 11.5 and bold:
        return "h3", size
    if size <= 9.5:
        return "small", size
    return "body", size


def norm(text):
    return re.sub(r"\s{2,}", " ", text).strip()


def table_md(tbl):
    if len(tbl.columns) == 1:
        cell = tbl.rows[0].cells[0]
        paras = [p.text.strip() for p in cell.paragraphs if p.text.strip()]
        if not paras:
            return ""
        title = paras[0]
        body = "\n> \n> ".join(paras[1:]) if len(paras) > 1 else ""
        if body:
            return f"> **{title}**\n>\n> {body}"
        return f"> **{title}**"

    rows = []
    for r in tbl.rows:
        rows.append([re.sub(r"\s+", " ", c.text).replace("|", "\\|").strip() for c in r.cells])
    ncol = len(rows[0])
    lines = ["| " + " | ".join(rows[0]) + " |", "| " + " | ".join(["---"] * ncol) + " |"]
    for r in rows[1:]:
        lines.append("| " + " | ".join(r) + " |")
    return "\n".join(lines)


blocks = []
captions = {}
pending_img = None

for child in doc.element.body.iterchildren():
    if child.tag == qn("w:p"):
        par = Paragraph(child, doc)
        kind, size = kind_of(par)

        if par._p.findall(".//" + qn("a:blip")):
            idx = len([b for b in blocks if b[1] == "img"]) + 1
            pending_img = idx
            blocks.append((idx, "img"))
            continue

        text = norm(plain(par))
        if not text:
            continue

        if kind == "small":
            if pending_img:
                captions[pending_img] = text
                pending_img = None
            continue

        if kind == "title":
            blocks.append(("# " + text, "title"))
        elif kind == "subtitle":
            blocks.append(("## " + text, "subtitle"))
        elif kind == "h1":
            blocks.append(("## " + text, "h1"))
        elif kind == "h2":
            blocks.append(("### " + text, "h2"))
        elif kind == "h3":
            blocks.append(("#### " + text, "h3"))
        elif text.startswith("· "):
            runs = [r for r in par.runs if r.text]
            if runs and runs[0].text.strip() == "·":
                runs = runs[1:]
            blocks.append(("- " + norm(runs_md(runs)), "li"))
        elif re.match(r"^\d+\.\s", text):
            runs = [r for r in par.runs if r.text]
            m = re.match(r"^(\d+)\.\s*", runs[0].text) if runs else None
            num = m.group(1) if m else text.split(".")[0]
            if m:
                runs = runs[1:]
            blocks.append((f"{num}. " + norm(runs_md(runs)), "ol"))
        else:
            blocks.append((norm(runs_md(par.runs)), "p"))

    elif child.tag == qn("w:tbl"):
        blocks.append((table_md(Table(child, doc)), "table"))

out = []
for content, kind in blocks:
    if kind == "img":
        caption = captions.get(content, "")
        fname = "arch.png" if content == 1 else "flow.png"
        out.append(f"![{caption}]({fname})")
        out.append("")
        if caption:
            out.append(f"*{caption}*")
            out.append("")
    elif kind in ("li", "ol"):
        out.append(content)
    elif content:
        out.append(content)
        out.append("")

# 列表后补空行
fixed = []
for line in out:
    if fixed and (line.startswith("- ") or re.match(r"^\d+\.\s", line)) and fixed[-1] != "":
        fixed.append("")
    fixed.append(line)

text_out = "\n".join(fixed)
text_out = re.sub(r"\n{3,}", "\n\n", text_out).strip() + "\n"
open(OUT, "w", encoding="utf-8").write(text_out)
print("written", OUT, len(text_out), "blocks", len(blocks))
