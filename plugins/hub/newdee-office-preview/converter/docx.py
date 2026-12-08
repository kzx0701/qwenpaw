# -*- coding: utf-8 -*-
"""DOCX (Word) to HTML rendering.

The primary renderer walks the OOXML with ``python-docx`` and resolves styles,
themes and numbering through :mod:`converter.docx_styles`, so centring, colours,
spacing, borders and list indents survive. ``mammoth`` stays as a semantic
fallback for documents the styled renderer cannot handle.
"""

from __future__ import annotations

import html
import io
import logging
import re
from typing import Any

try:  # python-docx is a hard dependency of the styled renderer
    from docx.oxml.ns import qn
except Exception:  # pragma: no cover - reduced environments
    qn = None  # type: ignore[assignment]

from .docx_styles import (
    Numbering,
    StyleSheet,
    Theme,
    _border_css,
    _cell_margins_css,
    _fmt,
    bullet_glyph,
    cell_css,
    format_counter,
    paragraph_css,
    row_css,
    run_css,
    table_css,
)
from .html_doc import document
from .images import image_data_uri
from .sanitize import sanitize_fragment

logger = logging.getLogger(__name__)

# Word documents produced with a localised UI store localised style names.
# Mammoth matches style names, so map the common CJK names explicitly.
_LOCALISED_STYLE_MAP = """
p[style-name='标题 1'] => h1:fresh
p[style-name='标题 2'] => h2:fresh
p[style-name='标题 3'] => h3:fresh
p[style-name='标题 4'] => h4:fresh
p[style-name='标题 5'] => h5:fresh
p[style-name='标题 6'] => h6:fresh
p[style-name='副标题'] => p.qop-subtitle:fresh
p[style-name='引用'] => blockquote:fresh
p[style-name='标题 1 Char'] => h1:fresh
r[style-name='强调'] => em
r[style-name='加粗'] => strong
"""

_MAX_UNSUPPORTED_MESSAGES = 8

# Word stores list numbering either directly on the paragraph or through the
# paragraph style. Mammoth only honours the direct form, so style-driven lists
# ("List Number", "List Bullet", localised equivalents) are promoted here.
_ORDERED_STYLES = {
    "list number",
    "list number 2",
    "list number 3",
    "列表编号",
    "编号列表",
    "listnumber",
}
_BULLET_STYLES = {
    "list bullet",
    "list bullet 2",
    "list bullet 3",
    "list paragraph",
    "列表段落",
    "项目符号",
    "listbullet",
}


class DocxRenderError(RuntimeError):
    """Raised when the DOCX package cannot be parsed at all."""


def _mammoth_convert(data: bytes) -> tuple[str, list[str]]:
    import mammoth
    from mammoth import images

    warnings: list[str] = []

    def _promote_style_numbering(paragraph):
        if paragraph.numbering is not None:
            return paragraph
        name = (paragraph.style_name or "").strip().lower()
        style_id = (paragraph.style_id or "").strip().lower()
        ordered = name in _ORDERED_STYLES or style_id in _ORDERED_STYLES
        bullet = name in _BULLET_STYLES or style_id in _BULLET_STYLES
        if not ordered and not bullet:
            return paragraph
        from mammoth import documents

        return documents.Paragraph(
            children=paragraph.children,
            style_id=paragraph.style_id,
            style_name=paragraph.style_name,
            numbering=documents.numbering_level(0, ordered),
            alignment=paragraph.alignment,
            indent=paragraph.indent,
        )

    def _convert_image(image) -> dict[str, str]:
        try:
            with image.open() as handle:
                blob = handle.read()
        except Exception as exc:  # pragma: no cover - malformed package
            logger.debug("DOCX image could not be read: %s", exc)
            return {"src": ""}
        uri, _, _ = image_data_uri(
            blob,
            getattr(image, "content_type", "image/png"),
        )
        # An empty ``src`` makes browsers request the page itself; use a tiny
        # transparent pixel instead so unsupported vector art disappears.
        if not uri:
            uri = (
                "data:image/gif;base64,"
                "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="
            )
        return {"src": uri}

    styles = """
p[style-name='Title'] => h1:fresh
p[style-name='Subtitle'] => p.qop-subtitle:fresh
p[style-name='Quote'] => blockquote:fresh
p[style-name='Intense Quote'] => blockquote:fresh
""" + _LOCALISED_STYLE_MAP

    with io.BytesIO(data) as stream:
        result = mammoth.convert_to_html(
            stream,
            convert_image=images.img_element(_convert_image),
            style_map=styles,
            transform_document=mammoth.transforms.paragraph(
                _promote_style_numbering,
            ),
        )
    for message in result.messages:
        if getattr(message, "type", "") == "warning":
            warnings.append(str(message.message))
    return result.value, warnings


# ---------------------------------------------------------------------------
# python-docx fallback
# ---------------------------------------------------------------------------

_HEADING_RE = re.compile(r"^(?:heading|标题)\s*([1-9])$", re.IGNORECASE)
_NUMBERING_RE = re.compile(r"^(?:list number|列表编号)", re.IGNORECASE)
_BULLET_RE = re.compile(r"^(?:list bullet|列表段落|项目符号)", re.IGNORECASE)


def _run_html(run, document_part) -> str:
    from docx.oxml.ns import qn

    pieces: list[str] = []
    text = run.text or ""
    if text:
        pieces.append(html.escape(text, quote=False))
    # Inline images live inside the run's XML, not on the run object.
    for blip in run._element.iter(qn("a:blip")):  # noqa: SLF001
        rel_id = blip.get(qn("r:embed"))
        if not rel_id:
            continue
        try:
            part = document_part.related_parts[rel_id]
            uri, _, _ = image_data_uri(part.blob, part.content_type)
        except Exception:  # pragma: no cover - missing relationship
            continue
        if uri:
            alt = html.escape(text or "image", quote=True)
            pieces.append(f'<img src="{uri}" alt="{alt}">')
    if not pieces:
        return ""
    markup = "".join(pieces)
    if run.bold:
        markup = f"<strong>{markup}</strong>"
    if run.italic:
        markup = f"<em>{markup}</em>"
    if run.underline:
        markup = f"<u>{markup}</u>"
    if run.font is not None and run.font.strike:
        markup = f"<s>{markup}</s>"
    return markup


def _paragraph_html(paragraph, document_part) -> tuple[str, str]:
    """Return ``(markup, list_kind)``; ``list_kind`` is ``ul``/``ol``/``""``."""

    body = "".join(_run_html(run, document_part) for run in paragraph.runs)
    if not body:
        # Empty paragraphs are meaningful spacing in Word.
        return "<p>&nbsp;</p>", ""
    style_name = ""
    try:
        style_name = (paragraph.style.name or "").strip()
    except Exception:  # pragma: no cover - broken style table
        style_name = ""
    match = _HEADING_RE.match(style_name)
    if match:
        level = int(match.group(1))
        return f"<h{level}>{body}</h{level}>", ""
    if _NUMBERING_RE.match(style_name):
        return body, "ol"
    if _BULLET_RE.match(style_name):
        return body, "ul"
    lower = style_name.lower()
    if lower == "title":
        return f"<h1>{body}</h1>", ""
    if lower in {"subtitle", "quote", "intense quote"}:
        tag = "blockquote" if "quote" in lower else "p"
        cls = ' class="qop-subtitle"' if lower == "subtitle" else ""
        return f"<{tag}{cls}>{body}</{tag}>", ""
    # Manual numbering / bullets are extremely common in real documents.
    stripped = (paragraph.text or "").lstrip()
    if re.match(r"^[•·▪◦‣∙]\s*", stripped):
        return re.sub(r"^[•·▪◦‣∙]\s*", "", body, count=1), "ul"
    if re.match(r"^\d{1,3}[.)、]\s*", stripped):
        return re.sub(r"^\d{1,3}[.)、]\s*", "", body, count=1), "ol"
    align = ""
    try:
        alignment = paragraph.alignment
        if alignment is not None:
            mapping = {0: "left", 1: "center", 2: "right", 3: "justify"}
            if int(alignment) in mapping:
                align = f' style="text-align:{mapping[int(alignment)]}"'
    except Exception:  # pragma: no cover
        pass
    return f"<p{align}>{body}</p>", ""


def _table_html(table, document_part) -> str:
    rows: list[str] = []
    for row in table.rows:
        cells: list[str] = []
        for cell in row.cells:
            chunks: list[str] = []
            for paragraph in cell.paragraphs:
                markup, _ = _paragraph_html(paragraph, document_part)
                if markup == "<p>&nbsp;</p>":
                    continue
                chunks.append(markup)
            for nested in getattr(cell, "tables", []):
                chunks.append(_table_html(nested, document_part))
            cells.append(f"<td>{''.join(chunks)}</td>")
        rows.append(f"<tr>{''.join(cells)}</tr>")
    return f"<table><tbody>{''.join(rows)}</tbody></table>"


def _python_docx_convert(data: bytes) -> tuple[str, list[str]]:
    from docx import Document
    from docx.oxml.ns import qn
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    try:
        doc = Document(io.BytesIO(data))
    except Exception as exc:
        raise DocxRenderError(f"无法解析 DOCX 文件：{exc}") from exc

    warnings: list[str] = []
    output: list[str] = []
    open_list: str | None = None

    def close_list() -> None:
        nonlocal open_list
        if open_list:
            output.append(f"</{open_list}>")
            open_list = None

    for child in doc.element.body.iterchildren():
        if child.tag == qn("w:p"):
            paragraph = Paragraph(child, doc)
            # Explicit page breaks split the rendered page.
            if child.findall(f".//{qn('w:br')}"):
                for br in child.iter(qn("w:br")):
                    if br.get(qn("w:type")) == "page":
                        close_list()
                        output.append("<hr>")
            markup, list_kind = _paragraph_html(paragraph, doc.part)
            if list_kind:
                if open_list != list_kind:
                    close_list()
                    output.append(f"<{list_kind}>")
                    open_list = list_kind
                output.append(f"<li>{markup}</li>")
            else:
                close_list()
                output.append(markup)
        elif child.tag == qn("w:tbl"):
            close_list()
            output.append(_table_html(Table(child, doc), doc.part))
    close_list()
    if not any(line.strip() for line in output):
        warnings.append("文档中没有可显示的正文内容。")
    return "".join(output), warnings


# ---------------------------------------------------------------------------
# Styled renderer (styles + theme + numbering)
# ---------------------------------------------------------------------------

_HEADING_TAGS = {0: "h1", 1: "h2", 2: "h3", 3: "h4", 4: "h5", 5: "h6"}


class _RenderContext:
    """Everything a paragraph needs while walking the document body."""

    def __init__(self, doc: Any):
        self.doc = doc
        self.part = doc.part
        self.sheet = StyleSheet(doc.styles.element if doc.styles is not None else None)
        theme_blob = None
        try:
            for part in doc.part.package.iter_parts():
                if str(part.partname).endswith("theme/theme1.xml"):
                    theme_blob = part.blob
                    break
        except Exception:  # pragma: no cover - unusual packages
            theme_blob = None
        self.theme = Theme.from_xml(theme_blob)
        numbering_element = None
        try:
            numbering_part = doc.part.numbering_part
            numbering_element = numbering_part.element
        except Exception:
            numbering_element = None
        self.numbering = Numbering(numbering_element)
        self.counters: dict[tuple[str, int], int] = {}


def _style_id(paragraph_el: Any) -> str | None:
    ppr = paragraph_el.find(qn("w:pPr"))
    if ppr is None:
        return None
    style = ppr.find(qn("w:pStyle"))
    if style is None:
        return None
    return style.get(qn("w:val"))


def _direct_numbering(paragraph_el: Any) -> tuple[str | None, int | None]:
    ppr = paragraph_el.find(qn("w:pPr"))
    if ppr is None:
        return None, None
    num_pr = ppr.find(qn("w:numPr"))
    if num_pr is None:
        return None, None
    num_id_el = num_pr.find(qn("w:numId"))
    if num_id_el is None:
        return None, None
    num_id = num_id_el.get(qn("w:val"))
    ilvl_el = num_pr.find(qn("w:ilvl"))
    try:
        ilvl = int(ilvl_el.get(qn("w:val"))) if ilvl_el is not None else 0
    except (TypeError, ValueError):
        ilvl = 0
    return num_id, ilvl


def _image_html(element: Any, part: Any) -> str:
    pieces: list[str] = []
    for blip in element.iter(qn("a:blip")):
        rel_id = blip.get(qn("r:embed"))
        if not rel_id:
            continue
        try:
            image_part = part.related_parts[rel_id]
            uri, _, _ = image_data_uri(image_part.blob, image_part.content_type)
        except Exception:  # pragma: no cover - missing relationship
            continue
        if uri:
            pieces.append(f'<img src="{uri}" alt="">')
    return "".join(pieces)


def _run_markup(run_el: Any, ctx: _RenderContext, base_css: dict[str, str]) -> str:
    rpr = run_el.find(qn("w:rPr"))
    css = dict(base_css)
    style_el = rpr.find(qn("w:rStyle")) if rpr is not None else None
    if style_el is not None:
        css.update(ctx.sheet.run_css(style_el.get(qn("w:val")), ctx.theme))
    if rpr is not None:
        css.update(run_css(rpr, ctx.theme))

    pieces: list[str] = []
    for child in run_el.iterchildren():
        tag = child.tag
        if tag == qn("w:t"):
            pieces.append(html.escape(child.text or "", quote=False))
        elif tag == qn("w:tab"):
            pieces.append('<span class="qop-tab">\u00a0\u00a0\u00a0\u00a0</span>')
        elif tag == qn("w:br"):
            if child.get(qn("w:type")) == "page":
                pieces.append('<hr class="qop-pagebreak">')
            else:
                pieces.append("<br>")
        elif tag in {qn("w:drawing"), qn("w:pict")}:
            pieces.append(_image_html(child, ctx.part))
        elif tag == qn("w:noBreakHyphen"):
            pieces.append("-")
        elif tag == qn("w:instrText"):
            # A field instruction (``PAGE``, ``NUMPAGES``…) in a header or
            # footer; the cached result lives in a sibling run.
            pieces.append(_field_text(run_el))
    if not pieces:
        return ""
    inner = "".join(pieces)
    if not css:
        return inner
    return f'<span style="{_css_text(css)}">{inner}</span>'


def _css_text(css: dict[str, str]) -> str:
    return ";".join(f"{key}:{value}" for key, value in css.items() if value)


def _style_attr(css: dict[str, str]) -> str:
    """Render a ``style="…"`` attribute with the value escaped."""

    text = _css_text(css)
    if not text:
        return ""
    return f' style="{html.escape(text, quote=True)}"' 


def _iter_run_elements(container: Any) -> Any:
    """Yield ``w:r`` elements, unwrapping hyperlinks, insertions and SDTs."""

    for child in container.iterchildren():
        tag = child.tag
        if tag == qn("w:r"):
            yield child, None
        elif tag == qn("w:hyperlink"):
            rel_id = child.get(qn("r:id"))
            for run in child.findall(qn("w:r")):
                yield run, rel_id
        elif tag in {qn("w:ins"), qn("w:smartTag")}:
            yield from _iter_run_elements(child)
        elif tag == qn("w:sdt"):
            content = child.find(qn("w:sdtContent"))
            if content is not None:
                yield from _iter_run_elements(content)


def _paragraph_markup(
    paragraph_el: Any,
    ctx: _RenderContext,
    in_table: bool = False,
) -> tuple[str, str, dict[str, str]]:
    """Return ``(markup, list_kind, list_meta)`` for one ``w:p``."""

    style_id = _style_id(paragraph_el)
    style_name = ctx.sheet.name(style_id)
    css = ctx.sheet.paragraph_css(style_id, ctx.theme)
    ppr = paragraph_el.find(qn("w:pPr"))
    if ppr is not None:
        css.update(paragraph_css(ppr, ctx.theme))
    if in_table:
        # Word gives a cell paragraph no outer spacing; the cell margins do the
        # padding, so the browser default would double it up.
        css.pop("margin-top", None)
        css.pop("margin-bottom", None)

    base_run_css = ctx.sheet.run_css(style_id, ctx.theme)

    runs: list[str] = []
    for run_el, rel_id in _iter_run_elements(paragraph_el):
        markup = _run_markup(run_el, ctx, base_run_css)
        if not markup:
            continue
        if rel_id:
            try:
                target = ctx.part.rels[rel_id].target_ref
            except Exception:
                target = ""
            if target:
                markup = f'<a href="{html.escape(target, quote=True)}">{markup}</a>'
        runs.append(markup)
    body = "".join(runs)

    num_id, ilvl = _direct_numbering(paragraph_el)
    if num_id is None:
        num_id, ilvl = ctx.sheet.numbering(style_id)
    list_kind = ""
    marker = ""
    list_css: dict[str, str] = {}
    if num_id is not None:
        level = ctx.numbering.level(num_id, ilvl or 0)
        if level is not None:
            num_format = level["format"]
            list_kind = "ul" if num_format == "bullet" else "ol"
            key = (num_id, ilvl or 0)
            current = ctx.counters.get(key)
            if current is None:
                current = level["start"] - 1
            current += 1
            ctx.counters[key] = current
            for deeper in [k for k in ctx.counters if k[0] == num_id and k[1] > (ilvl or 0)]:
                ctx.counters.pop(deeper, None)
            text = level["text"] or ("•" if list_kind == "ul" else "%1.")
            if list_kind == "ul":
                text = bullet_glyph(text)
            for index in range(1, 10):
                placeholder = f"%{index}"
                if placeholder in text:
                    value = ctx.counters.get((num_id, index - 1), level["start"])
                    text = text.replace(placeholder, format_counter(value, num_format))
            marker = text
            if level["pPr"] is not None:
                list_css = paragraph_css(level["pPr"], ctx.theme)
            if level["rPr"] is not None:
                list_css.update(run_css(level["rPr"], ctx.theme))

    if list_kind:
        # The paragraph's own spacing still applies inside a list item; only the
        # indent comes from the numbering definition.
        item_css: dict[str, str] = {}
        for prop in ("margin-top", "margin-bottom", "line-height", "text-align"):
            if prop in css:
                item_css[prop] = css[prop]

        left = list_css.get("margin-left", "")
        hanging = list_css.get("text-indent", "")
        if left:
            item_css["padding-left"] = left
        if hanging.startswith("-"):
            item_css["text-indent"] = hanging

        # The marker occupies exactly the hanging indent, so the text after it
        # starts on the same column Word puts it on.
        marker_width = hanging.lstrip("-") if hanging.startswith("-") else ""
        marker_css = {
            key: value
            for key, value in list_css.items()
            if key in {"color", "font-family", "font-size", "font-weight"}
        }
        if marker_width:
            marker_css["width"] = marker_width
        marker_html = (
            f'<span class="qop-li-marker"{_style_attr(marker_css)}">'
            f"{html.escape(marker, quote=False)}</span>"
            if marker
            else ""
        )
        return f"<li{_style_attr(item_css)}>{marker_html}{body}</li>", list_kind, {}

    level = ctx.sheet.outline_level(style_id)
    tag = "p"
    match = _HEADING_RE.match(style_name)
    if match:
        tag = _HEADING_TAGS.get(int(match.group(1)) - 1, "h6")
    elif level is not None and 0 <= level <= 5:
        tag = _HEADING_TAGS[level]
    elif style_name.strip().lower() in {"title", "标题"}:
        tag = "h1"
    elif style_name.strip().lower() in {"subtitle", "副标题"}:
        tag = "p"

    if not body:
        return f"<{tag}{_style_attr(css)}>&nbsp;</{tag}>", "", {}
    return f"<{tag}{_style_attr(css)}>{body}</{tag}>", "", {}


def _grid_spans(table_el: Any) -> list[int]:
    """``w:tblGrid`` column widths in twips, falling back to equal columns."""

    grid = table_el.find(qn("w:tblGrid"))
    widths: list[int] = []
    if grid is not None:
        for column in grid.findall(qn("w:gridCol")):
            try:
                widths.append(int(column.get(qn("w:w")) or 0))
            except (TypeError, ValueError):
                widths.append(0)
    return widths


def _grid_span(cell_el: Any) -> int:
    """``w:gridSpan`` — how many grid columns the cell covers."""

    tc_pr = cell_el.find(qn("w:tcPr"))
    if tc_pr is None:
        return 1
    span = tc_pr.find(qn("w:gridSpan"))
    if span is None:
        return 1
    try:
        return max(1, int(span.get(qn("w:val")) or 1))
    except (TypeError, ValueError):
        return 1


def _v_merge(cell_el: Any) -> str | None:
    """``"restart"``, ``"continue"`` or ``None`` for ``w:vMerge``."""

    tc_pr = cell_el.find(qn("w:tcPr"))
    if tc_pr is None:
        return None
    merge = tc_pr.find(qn("w:vMerge"))
    if merge is None:
        return None
    # ``<w:vMerge/>`` without a value means "continue the cell above".
    return merge.get(qn("w:val")) or "continue"


def _cell_inner(cell_el: Any, ctx: _RenderContext) -> str:
    chunks: list[str] = []
    for child in cell_el.iterchildren():
        if child.tag == qn("w:p"):
            markup, list_kind, _ = _paragraph_markup(child, ctx, in_table=True)
            if list_kind:
                markup = f"<{list_kind}>{markup}</{list_kind}>"
            chunks.append(markup)
        elif child.tag == qn("w:tbl"):
            chunks.append(_table_markup(child, ctx))
    return "".join(chunks) or "&nbsp;"


def _table_markup(table_el: Any, ctx: _RenderContext) -> str:
    tbl_pr = table_el.find(qn("w:tblPr"))
    table_style = table_css(tbl_pr, ctx.theme)
    # Word paints the inside grid lines through ``insideH`` / ``insideV``; a
    # collapsed HTML table lets each cell carry them instead.
    inside_borders: dict[str, str] = {}
    borders_el = tbl_pr.find(qn("w:tblBorders")) if tbl_pr is not None else None
    if borders_el is not None:
        horizontal = _border_css(borders_el.find(qn("w:insideH")))
        vertical = _border_css(borders_el.find(qn("w:insideV")))
        if horizontal and horizontal != "none":
            inside_borders["border-top"] = horizontal
            inside_borders["border-bottom"] = horizontal
        if vertical and vertical != "none":
            inside_borders["border-left"] = vertical
            inside_borders["border-right"] = vertical

    grid = _grid_spans(table_el)
    total_width = sum(width for width in grid if width > 0)

    # ``w:tblCellMar`` is the table-wide default; a cell overrides it with its
    # own ``w:tcMar``. Without this, cells that declare neither fall back to
    # the browser default padding instead of Word's.
    table_margins = _cell_margins_css(
        tbl_pr.find(qn("w:tblCellMar")) if tbl_pr is not None else None
    )

    # Pass 1: collect the cells so vertical merges can be resolved before any
    # markup is emitted. Each entry keeps its column so later rows can find it.
    rows: list[dict[str, Any]] = []
    for row_el in table_el.findall(qn("w:tr")):
        tr_pr = row_el.find(qn("w:trPr"))
        entry: dict[str, Any] = {
            "css": row_css(tr_pr, ctx.theme),
            "header": tr_pr is not None and tr_pr.find(qn("w:tblHeader")) is not None,
            "cells": [],
        }
        column = 0
        for cell_el in row_el.findall(qn("w:tc")):
            colspan = _grid_span(cell_el)
            entry["cells"].append(
                {
                    "el": cell_el,
                    "column": column,
                    "colspan": colspan,
                    "merge": _v_merge(cell_el),
                    "rowspan": 1,
                    "skip": False,
                }
            )
            column += colspan
        rows.append(entry)

    # Pass 2: a ``continue`` cell extends the rowspan of the nearest ``restart``
    # cell above it in the same column; the cell itself is not emitted.
    for index, entry in enumerate(rows):
        for cell in entry["cells"]:
            if cell["merge"] != "continue":
                continue
            for previous in reversed(rows[:index]):
                origin = next(
                    (item for item in previous["cells"] if item["column"] == cell["column"]),
                    None,
                )
                if origin is None or origin["skip"]:
                    continue
                if origin["merge"] == "restart":
                    origin["rowspan"] += 1
                    cell["skip"] = True
                break

    head_rows: list[str] = []
    body_rows: list[str] = []
    for entry in rows:
        rendered: list[str] = []
        for cell in entry["cells"]:
            if cell["skip"]:
                continue
            cell_el = cell["el"]
            cell_style = dict(table_margins)
            cell_style.update(cell_css(cell_el.find(qn("w:tcPr")), ctx.theme))
            # Inside lines only apply where the cell does not set its own.
            for prop, value in inside_borders.items():
                cell_style.setdefault(prop, value)
            # Prefer the grid width so the columns line up with Word.
            column = cell["column"]
            colspan = cell["colspan"]
            if "width" not in cell_style and total_width and grid:
                span_width = sum(grid[column : column + colspan])
                if span_width:
                    cell_style["width"] = f"{_fmt(span_width / total_width * 100)}%"

            tag = "th" if entry["header"] else "td"
            attrs = ""
            if colspan > 1:
                attrs += f' colspan="{colspan}"'
            if cell["rowspan"] > 1:
                attrs += f' rowspan="{cell["rowspan"]}"'
            inner = _cell_inner(cell_el, ctx)
            rendered.append(f"<{tag}{_style_attr(cell_style)}{attrs}>{inner}</{tag}>")

        row_html = f"<tr{_style_attr(entry['css'])}>{''.join(rendered)}</tr>"
        (head_rows if entry["header"] else body_rows).append(row_html)

    if head_rows:
        head = f'<thead>{"".join(head_rows)}</thead>'
        body = f'<tbody>{"".join(body_rows)}</tbody>' if body_rows else ""
        return f'<table{_style_attr(table_style)}>{head}{body}</table>'
    return f'<table{_style_attr(table_style)}><tbody>{"".join(body_rows)}</tbody></table>'


def _iter_body_blocks(body_el: Any) -> Any:
    for child in body_el.iterchildren():
        if child.tag in {qn("w:p"), qn("w:tbl")}:
            yield child
        elif child.tag == qn("w:sdt"):
            content = child.find(qn("w:sdtContent"))
            if content is not None:
                yield from _iter_body_blocks(content)


def _field_text(run_el: Any) -> str:
    """Placeholder text for a Word field inside a header or footer.

    The real page number only exists in Word's layout engine, so ``PAGE`` and
    ``NUMPAGES`` are rendered as ``1``; everything else is dropped.
    """

    instr = run_el.find(qn("w:instrText"))
    if instr is None:
        return ""
    name = (instr.text or "").strip().split()[:1]
    if not name:
        return ""
    if name[0].upper() in {"PAGE", "NUMPAGES", "SECTIONPAGES"}:
        return "1"
    return ""


def _story_markup(story_el: Any, ctx: _RenderContext) -> str:
    """Render a ``w:hdr`` / ``w:ftr`` part into paragraphs."""

    chunks: list[str] = []
    for child in story_el.iterchildren():
        if child.tag == qn("w:p"):
            markup, list_kind, _ = _paragraph_markup(child, ctx)
            if list_kind:
                markup = f"<{list_kind}>{markup}</{list_kind}>"
            chunks.append(markup)
        elif child.tag == qn("w:tbl"):
            chunks.append(_table_markup(child, ctx))
    return "".join(chunks)


def _section_stories(doc: Any, ctx: _RenderContext) -> tuple[str, str]:
    """``(header_html, footer_html)`` referenced by the final ``w:sectPr``."""

    sect_pr = doc.element.body.find(qn("w:sectPr"))
    if sect_pr is None:
        return "", ""
    header = footer = ""
    for tag, kind in (("w:headerReference", "header"), ("w:footerReference", "footer")):
        for reference in sect_pr.findall(qn(tag)):
            # Only the default story is shown; first/even pages are Word
            # layout details the preview has no way to reproduce.
            if (reference.get(qn("w:type")) or "default") != "default":
                continue
            rel_id = reference.get(qn("r:id"))
            if not rel_id:
                continue
            try:
                part = ctx.part.related_parts[rel_id]
            except Exception:
                continue
            root = getattr(part, "element", None)
            if root is None:
                continue
            markup = _story_markup(root, ctx)
            if not markup.strip():
                continue
            if kind == "header":
                header = markup
            else:
                footer = markup
    return header, footer


def _page_css(doc: Any) -> str:
    """Page size and margins from ``w:sectPr`` as a CSS override.

    The preview is a continuous scroll rather than paginated sheets, so only
    the text-column width and the page margins are reproduced; that is what
    makes line breaks land where Word puts them.
    """

    sect_pr = doc.element.body.find(qn("w:sectPr"))
    if sect_pr is None:
        return ""
    page_size = sect_pr.find(qn("w:pgSz"))
    margins = sect_pr.find(qn("w:pgMar"))
    if page_size is None or margins is None:
        return ""

    def points(element: Any, name: str) -> float | None:
        try:
            return int(element.get(qn(f"w:{name}")) or 0) / 20.0
        except (TypeError, ValueError):
            return None

    width = points(page_size, "w")
    left = points(margins, "left")
    right = points(margins, "right")
    top = points(margins, "top")
    bottom = points(margins, "bottom")
    if width is None or left is None or right is None:
        return ""
    if width - left - right <= 0:
        return ""

    # ``.qop-doc`` is the sheet itself, so it takes the paper width and the
    # page margins; the text column width then falls out of the box model.
    padding = [
        f"{_fmt(top if top is not None else 0)}pt",
        f"{_fmt(right)}pt",
        f"{_fmt(bottom if bottom is not None else 0)}pt",
        f"{_fmt(left)}pt",
    ]
    paper_px = width * 96.0 / 72.0
    rules = [
        ".qop-doc {"
        f" max-width: {_fmt(width)}pt;"
        f" padding: {' '.join(padding)};"
        " }",
        # The drawer is often narrower than the sheet (its default width is
        # 46% of the window), so the sheet is scaled down to fit instead of
        # being reflowed: line breaks have to stay where Word puts them.
        # ``tan(atan2(a, b))`` is the only way to divide two lengths in CSS,
        # and ``min()`` stops the sheet growing past its real size.
        "body:has(> .qop-doc) { container-type: inline-size; }",
        ".qop-doc {"
        f" zoom: min(1, tan(atan2(100cqw, {_fmt(paper_px)}px)));"
        " }",
    ]
    return "\n".join(rules)


def _styled_convert(data: bytes) -> tuple[str, list[str], str]:
    """Render with styles, theme and numbering resolved.

    Returns ``(body, warnings, extra_css)``.
    """

    from docx import Document

    try:
        doc = Document(io.BytesIO(data))
    except Exception as exc:
        raise DocxRenderError(f"无法解析 DOCX 文件：{exc}") from exc

    ctx = _RenderContext(doc)
    warnings: list[str] = []
    output: list[str] = []
    open_list: str | None = None

    def close_list() -> None:
        nonlocal open_list
        if open_list:
            output.append(f"</{open_list}>")
            open_list = None

    for block in _iter_body_blocks(doc.element.body):
        if block.tag == qn("w:p"):
            markup, list_kind, _ = _paragraph_markup(block, ctx)
            if list_kind:
                if open_list != list_kind:
                    close_list()
                    output.append(f'<{list_kind} class="qop-list">')
                    open_list = list_kind
                output.append(markup)
            else:
                close_list()
                output.append(markup)
        elif block.tag == qn("w:tbl"):
            close_list()
            output.append(_table_markup(block, ctx))
    close_list()

    header, footer = _section_stories(doc, ctx)
    if header:
        output.insert(0, f'<header class="qop-page-header">{header}</header>')
    if footer:
        output.append(f'<footer class="qop-page-footer">{footer}</footer>')

    if not any(chunk.strip() for chunk in output):
        warnings.append("文档中没有可显示的正文内容。")
    return "".join(output), warnings, _page_css(doc)


# ---------------------------------------------------------------------------
# Public entry point
# ---------------------------------------------------------------------------


def render_docx(
    data: bytes,
    *,
    filename: str,
    theme: str = "auto",
    max_warnings: int = _MAX_UNSUPPORTED_MESSAGES,
) -> tuple[str, list[str]]:
    """Render a DOCX byte string into a complete HTML document.

    Returns ``(html, warnings)``.
    """

    warnings: list[str] = []
    body = ""
    extra_css = ""
    try:
        body, warnings, extra_css = _styled_convert(data)
    except DocxRenderError:
        raise
    except Exception as exc:
        logger.info("styled docx render failed for %s: %s", filename, exc)
        warnings.append("样式还原失败，已回退到语义渲染。")

    if not body.strip():
        try:
            body, warnings = _mammoth_convert(data)
        except ImportError:
            warnings.append("未安装 mammoth，已改用简化的 Word 渲染器。")
        except DocxRenderError:
            raise
        except Exception as exc:
            logger.info("mammoth failed for %s: %s", filename, exc)
            warnings.append(f"语义渲染失败（{type(exc).__name__}），已回退到基础渲染。")

    if not body.strip():
        try:
            body, fallback_warnings = _python_docx_convert(data)
        except DocxRenderError:
            raise
        except Exception as exc:
            logger.info("python-docx failed for %s: %s", filename, exc)
            raise DocxRenderError(f"无法读取 Word 文件：{exc}") from exc
        warnings.extend(fallback_warnings)

    body = sanitize_fragment(body)

    if len(warnings) > max_warnings:
        extra = len(warnings) - max_warnings
        warnings = warnings[:max_warnings] + [f"…另有 {extra} 条格式提示"]

    doc = document(
        f'<main class="qop-doc">{body}</main>',
        title=filename,
        extra_css=extra_css,
        warnings=" ".join(html.escape(item, quote=False) for item in warnings),
        theme=theme,
    )
    return doc, warnings
