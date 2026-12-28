"""Local transcript rendering. No remote resources or user-selected file paths."""
from html import escape
from io import BytesIO
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

from . import chrome


ROOT = Path(__file__).resolve().parents[1]
_INLINE = re.compile(r"\*\*([^*\n]+)\*\*|`([^`\n]+)`")
_FENCE = re.compile(r" {0,3}(`{3,}|~{3,})(.*)")
_HEADING = re.compile(r" {0,3}#{1,6}[ \t]+(.+)")
_XML_INVALID = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")


def _spans(line):
    offset = 0
    for match in _INLINE.finditer(line):
        if match.start() > offset:
            yield "", line[offset:match.start()]
        yield ("strong", match[1]) if match[1] else ("code", match[2])
        offset = match.end()
    if offset < len(line):
        yield "", line[offset:]


def _cells(line):
    if "|" not in line:
        return []
    parts = re.split(r"(?<!\\)\|", line.strip())
    if parts and not parts[0]:
        parts.pop(0)
    if parts and not parts[-1]:
        parts.pop()
    return [part.strip().replace(r"\|", "|") for part in parts]


def _blocks(sections):
    """Parse only unambiguous structures. Retain unsupported markup as visible text."""
    for section in sections:
        if section["heading"]:
            yield "heading", section["heading"]
        lines = section["body"].replace("\r\n", "\n").replace("\r", "\n").split("\n")
        i = 0
        while i < len(lines):
            line = lines[i]
            i += 1
            if not line.strip():
                continue
            fence = _FENCE.fullmatch(line)
            if fence:
                marker = fence[1]
                start = i
                while i < len(lines):
                    end = lines[i].strip()
                    if end.startswith(marker) and end.rstrip(marker[0]) == "":
                        break
                    i += 1
                # Keep incomplete snippets verbatim, including their opening line.
                if i == len(lines):
                    yield "pre", "\n".join(lines[start-1:])
                else:
                    if fence[2].strip():
                        yield "language", fence[2].strip()
                    yield "pre", "\n".join(lines[start:i])
                    i += 1
                continue
            header = _HEADING.fullmatch(line)
            if header:
                yield "subhead", header[1]
                continue
            if i < len(lines) and "|" in line and "-" in lines[i] and "|" in lines[i]:
                cells = _cells(line)
                rules = _cells(lines[i])
                # Extra-wide tables stay readable as wrapped text.
                if (2 <= len(cells) <= 8 and len(cells) == len(rules)
                        and all(re.fullmatch(r":?-{3,}:?", rule) for rule in rules)):
                    rows = [cells]
                    i += 1
                    while i < len(lines):
                        row = _cells(lines[i])
                        if len(row) != len(cells):
                            break
                        rows.append(row)
                        i += 1
                    yield "table", rows
                    continue
            if line.startswith(("- ", "* ", "+ ")):
                yield "bullet", line[2:]
            else:
                yield "p", line


def _word(title, sections):
    from docx import Document
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Mm, Pt, RGBColor
    from docx.enum.text import WD_ALIGN_PARAGRAPH

    document = Document()
    page = document.sections[0]
    page.page_width, page.page_height = Mm(210), Mm(297)
    page.left_margin = page.right_margin = Mm(22)
    page.top_margin = page.bottom_margin = Mm(22)
    document.core_properties.author = "AI Nexus"
    document.core_properties.title = title[:220]

    for name, size, color in [
        ("Normal", 11, "203044"), ("Title", 19, "152A3B"),
        ("Heading 1", 14, "006B59"), ("Heading 2", 12, "152A3B"),
        ("List Bullet", 11, "203044"), ("Footer", 9, "657482"),
    ]:
        style = document.styles[name]
        style.font.name = "Calibri"
        fonts = style.element.get_or_add_rPr().rFonts
        for attr in list(fonts.attrib):
            if "theme" in attr.lower():
                del fonts.attrib[attr]
        fonts.set(qn("w:eastAsia"), "Microsoft YaHei")
        style.font.size = Pt(size)
        style.font.color.rgb = RGBColor.from_string(color)
        style.font.bold = size >= 12
        pf = style.paragraph_format
        pf.space_before = Pt(12 if name == "Heading 1" else 5 if name == "Heading 2" else 0)
        pf.space_after = Pt(6)
        pf.line_spacing = 1.25
        pf.keep_with_next = size >= 12
        for border in style.element.xpath("./w:pPr/w:pBdr"):
            border.getparent().remove(border)

    footer = page.footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    footer.add_run("AI Nexus     ")
    counter = OxmlElement("w:fldSimple")
    counter.set(qn("w:instr"), "PAGE")
    footer._p.append(counter)

    def rich(p, text):
        for tag, part in _spans(text):
            run = p.add_run(part)
            if tag == "strong":
                run.bold = True
            elif tag == "code":
                run.font.name = "Consolas"
                run.font.size = Pt(10)

    def table(rows):
        grid = document.add_table(rows=0, cols=len(rows[0]))
        grid.autofit = False
        grid.style = "Table Grid"
        for i, values in enumerate(rows):
            row = grid.add_row()
            if i == 0:
                row._tr.get_or_add_trPr().append(OxmlElement("w:tblHeader"))
            for cell, value in zip(row.cells, values):
                p = cell.paragraphs[0]
                p.paragraph_format.space_before = p.paragraph_format.space_after = Pt(4)
                rich(p, value)
                for run in p.runs:
                    run.font.size = Pt(10)
                    if i == 0:
                        run.bold = True
                if i == 0:
                    shade = OxmlElement("w:shd")
                    shade.set(qn("w:fill"), "E5F3EF")
                    cell._tc.get_or_add_tcPr().append(shade)

    document.add_heading(title, level=0)
    for kind, value in _blocks(sections):
        if kind == "heading":
            document.add_heading(value, level=1)
        elif kind == "table":
            table(value)
        elif kind in ("language", "pre"):
            p = document.add_paragraph()
            p.paragraph_format.left_indent = Mm(4)
            p.paragraph_format.keep_with_next = kind == "language"
            run = p.add_run(value)
            run.font.name = "Consolas"
            run.font.size = Pt(10)
            run.font.color.rgb = RGBColor.from_string("304F66")
        else:
            style = {"bullet": "List Bullet", "subhead": "Heading 2"}.get(kind, "Normal")
            rich(document.add_paragraph(style=style), value)
    data = BytesIO()
    document.save(data)
    return data.getvalue()


_HTML = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>
@page { size: A4; margin: 22mm;
 @bottom-center { content: "AI Nexus    " counter(page); font: 9pt Arial; color:#657482 } }
body { margin:0; color:#203044; overflow-wrap:anywhere;
 font:11pt/1.62 Calibri,"Microsoft YaHei","Noto Sans CJK SC",sans-serif }
h1,h2,h3,.language { break-after:avoid; margin:12pt 0 6pt; line-height:1.35; color:#152a3b }
h1 { font-size:19pt; margin-top:0 }
h2 { font-size:14pt; color:#006b59 }
h3 { font-size:12pt }
p,pre,li,td,th { margin:0 0 6pt; white-space:pre-wrap; tab-size:4 }
li { margin-left:1.5em }
pre,code,.language { font:10pt/1.5 Consolas,"Microsoft YaHei",monospace; color:#304f66 }
pre { margin-left:4mm }
table { width:100%; border-collapse:collapse; table-layout:fixed; margin-bottom:8pt }
td,th { border:1px solid #c8d4d3; padding:4pt 6pt; font-size:10pt; vertical-align:top; text-align:left }
th { background:#e5f3ef; print-color-adjust:exact }
</style>"""


def _html(title, sections):
    def rich(text):
        return "".join(f"<{tag}>{escape(part)}</{tag}>" if tag else escape(part)
                       for tag, part in _spans(text))

    parts = [_HTML, f"<title>{escape(title)}</title></head><body><h1>{escape(title)}</h1>"]
    listing = False
    for kind, value in _blocks(sections):
        if listing != (kind == "bullet"):
            listing = not listing
            parts.append('<ul style="padding:0">' if listing else "</ul>")
        if kind == "table":
            parts.append("<table><thead><tr>")
            parts.extend(f"<th>{rich(v)}</th>" for v in value[0])
            parts.append("</tr></thead><tbody>")
            for row in value[1:]:
                parts.append("<tr>" + "".join(f"<td>{rich(v)}</td>" for v in row) + "</tr>")
            parts.append("</tbody></table>")
        elif kind == "language":
            parts.append(f'<div class="language">{escape(value)}</div>')
        else:
            tag = {"heading": "h2", "subhead": "h3", "bullet": "li"}.get(kind, kind)
            text = escape(value) if kind in ("pre", "heading") else rich(value)
            parts.append(f"<{tag}>{text}</{tag}>")
    if listing:
        parts.append("</ul>")
    return "".join(parts) + "</body></html>"


def _renderer():
    browser = chrome.browser()
    if browser:
        return browser
    for key in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
        root = Path(os.environ.get(key, ""))
        edge = root / "Microsoft/Edge/Application/msedge.exe"
        if root.is_absolute() and edge.is_file():
            return edge
    raise ValueError("导出 PDF 需要本机安装 Chrome 或 Edge。")


def _pdf(title, sections):
    browser = _renderer()
    try:
        # Never use the desktop window's profile. No user text enters the command line.
        with TemporaryDirectory(prefix=".nexus-pdf-", dir=ROOT) as temp:
            root = Path(temp)
            source, target = root / "input.html", root / "result.pdf"
            source.write_text(_html(title, sections), encoding="utf-8")
            subprocess.run([
                browser, "--headless", "--no-first-run", "--no-default-browser-check",
                "--disable-background-networking", "--disable-component-update",
                "--disable-extensions", "--disable-sync", "--disable-breakpad",
                "--host-resolver-rules=MAP * ~NOTFOUND", "--proxy-server=http://127.0.0.1:0",
                "--no-pdf-header-footer", f"--user-data-dir={root / 'profile'}",
                f"--print-to-pdf={target}", source.as_uri(),
            ], cwd=root, shell=False, check=True, timeout=90,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            data = target.read_bytes()
            if not (data.startswith(b"%PDF-") and data.rstrip().endswith(b"%%EOF")):
                raise ValueError("本机 PDF 文件生成不完整，请重试。")
            return data
    except (OSError, subprocess.SubprocessError):
        raise ValueError("本机 PDF 导出失败，请重试或选择 Word 格式。") from None


def render_document(fmt, title, sections):
    """Return a complete document as bytes. The caller decides where to save it."""
    if fmt not in ("docx", "pdf", "md", "txt"):
        raise ValueError("不支持的导出格式。")
    if (not isinstance(title, str) or not isinstance(sections, list) or not sections
            or any(not isinstance(s, dict) or not isinstance(s.get("heading"), str)
                   or not isinstance(s.get("body"), str) for s in sections)):
        raise ValueError("导出内容无效或为空。")
    if fmt in ("md", "txt"):
        h1, h2 = ("# ", "## ") if fmt == "md" else ("", "")
        parts = [h1 + title]
        for s in sections:
            if s["heading"]:
                parts.append(h2 + s["heading"])
            parts.append(s["body"])
        return ("\n\n".join(parts) + "\n").encode("utf-8", "replace")
    # Invalid XML control characters should not block exporting an entire transcript.
    clean = [{"heading": _XML_INVALID.sub("\ufffd", s["heading"]),
              "body": _XML_INVALID.sub("\ufffd", s["body"])} for s in sections]
    return (_word if fmt == "docx" else _pdf)(_XML_INVALID.sub("\ufffd", title), clean)
