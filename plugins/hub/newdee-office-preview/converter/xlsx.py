# -*- coding: utf-8 -*-
"""XLSX (Excel) to HTML rendering with sheet tabs, merges and basic styles."""

from __future__ import annotations

import datetime as _dt
import html
import io
import logging
import math
from typing import Any

from .formula_eval import Err, WorkbookEvaluator
from .html_doc import xlsx_document
from .numfmt import format_value as render_number_format

logger = logging.getLogger(__name__)

MAX_ROWS_PER_SHEET = 400
MAX_COLS_PER_SHEET = 60
MAX_SHEETS = 30
MAX_EVALUATED_FORMULAS = 5000
_COL_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
_UNSET = object()

_BORDER_STYLES = {
    "thin": "1px solid",
    "hair": "1px solid",
    "medium": "2px solid",
    "thick": "3px solid",
    "dashed": "1px dashed",
    "mediumDashed": "2px dashed",
    "dashDot": "1px dashed",
    "mediumDashDot": "2px dashed",
    "slantDashDot": "1px dashed",
    "dotted": "1px dotted",
    "dashDotDot": "1px dotted",
    "mediumDashDotDot": "2px dotted",
    "double": "3px double",
}

_VERTICAL_ALIGN = {
    "top": "top",
    "center": "middle",
    "bottom": "bottom",
    "justify": "middle",
    "distributed": "middle",
}


class XlsxRenderError(RuntimeError):
    """Raised when the workbook cannot be parsed."""


def _escape(value: Any) -> str:
    return html.escape(str(value) if value is not None else "", quote=False)


def _column_label(index: int) -> str:
    label = ""
    index += 1
    while index:
        index, rem = divmod(index - 1, 26)
        label = _COL_LETTERS[rem] + label
    return label


def _column_index(letters: str) -> int:
    """``"C"`` -> ``3``; ignores any non-letter suffix."""

    index = 0
    for char in str(letters).upper():
        if not char.isalpha():
            break
        index = index * 26 + (ord(char) - 64)
    return index


def _formula_text(value: Any) -> str | None:
    """Return the formula source for plain strings and array/data-table cells."""

    if isinstance(value, str):
        return value if value.startswith("=") else None
    text = getattr(value, "text", None)
    if isinstance(text, str) and text.startswith("="):
        return text
    return None


def _hidden_rows(worksheet: Any) -> set[int]:
    hidden: set[int] = set()
    try:
        dimensions = worksheet.row_dimensions
    except Exception:
        return hidden
    try:
        items = list(dimensions.items())
    except Exception:
        return hidden
    for key, dimension in items:
        try:
            if not getattr(dimension, "hidden", False):
                continue
            start = int(getattr(dimension, "min", None) or key)
            end = int(getattr(dimension, "max", None) or key)
        except Exception:
            continue
        for row in range(min(start, end), max(start, end) + 1):
            hidden.add(row)
    return hidden


def _hidden_columns(worksheet: Any) -> set[int]:
    hidden: set[int] = set()
    try:
        dimensions = worksheet.column_dimensions
    except Exception:
        return hidden
    try:
        items = list(dimensions.items())
    except Exception:
        return hidden
    for key, dimension in items:
        try:
            if not getattr(dimension, "hidden", False):
                continue
            start = getattr(dimension, "min", None)
            end = getattr(dimension, "max", None)
            if not start or not end:
                start = end = _column_index(key)
            start, end = int(start), int(end)
        except Exception:
            continue
        for column in range(min(start, end), max(start, end) + 1):
            hidden.add(column)
    return hidden


def _row_height_px(worksheet: Any, row: int) -> str:
    """Excel row height is in points; return a CSS height or an empty string."""

    try:
        dimension = worksheet.row_dimensions.get(row)
    except Exception:
        return ""
    if dimension is None:
        return ""
    try:
        height = float(dimension.height or 0)
    except (TypeError, ValueError):
        return ""
    if height <= 0:
        return ""
    return f"height:{min(400.0, max(10.0, height * 96.0 / 72.0)):.1f}px"


def _border_declarations(cell: Any) -> list[str]:
    declarations: list[str] = []
    try:
        border = cell.border
    except Exception:
        return declarations
    if border is None:
        return declarations
    for side_name in ("left", "right", "top", "bottom"):
        try:
            side = getattr(border, side_name, None)
        except Exception:
            side = None
        if side is None or not getattr(side, "style", None):
            continue
        css = _BORDER_STYLES.get(str(side.style), "1px solid")
        colour = None
        try:
            colour = _argb_to_hex(getattr(side.color, "rgb", None))
        except Exception:
            colour = None
        declarations.append(
            f"border-{side_name}:{css} {colour or 'var(--qop-border)'}"
        )
    return declarations


def _argb_to_hex(value: Any) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    # Excel/openpyxl store ARGB. The alpha channel is not meaningful for a
    # preview (and openpyxl often writes "00" for opaque author colours), so
    # only the RGB part is used.
    if len(text) == 8:
        return f"#{text[2:]}"
    if len(text) == 6:
        return f"#{text}"
    return None


def _format_number(value: float, number_format: str) -> str:
    fmt = (number_format or "").lower()
    try:
        if "%" in fmt:
            decimals = 0
            if "." in fmt:
                decimals = min(6, len(fmt.split(".", 1)[1].split("%", 1)[0]))
            return f"{value * 100:.{decimals}f}%"
        currency = next(
            (symbol for symbol in ("¥", "$", "€", "£", "￥") if symbol in fmt),
            None,
        )
        if currency:
            decimals = 2
            if "." in fmt:
                decimals = min(6, len(fmt.split(".", 1)[1].split()[0]))
            return f"{currency}{value:,.{decimals}f}"
        if "0.00" in fmt:
            return f"{value:,.2f}"
        if "0.0" in fmt:
            return f"{value:,.1f}"
        if math.isfinite(value) and abs(value - round(value)) < 1e-9:
            return str(int(round(value)))
        return f"{value:.10g}"
    except (TypeError, ValueError, OverflowError):
        return str(value)


def _format_value(cell: Any, value: Any = _UNSET) -> tuple[str, str, str]:
    """Return ``(display_text, css_classes, extra_css)`` for one cell."""

    if value is _UNSET:
        value = cell.value
    if value is None:
        return "", "", ""
    if isinstance(value, Err):
        return value.code, "qop-formula", ""

    number_format = getattr(cell, "number_format", "") or ""

    if isinstance(value, bool):
        return ("TRUE" if value else "FALSE"), "qop-bool", ""

    if isinstance(value, (_dt.datetime, _dt.date, _dt.time)):
        rendered = render_number_format(value, number_format)
        if rendered is not None:
            text, colour = rendered
            return text, "qop-num", (f"color:{colour}" if colour else "")
        if isinstance(value, _dt.datetime):
            text = value.isoformat(sep=" ")
            if text.endswith(" 00:00:00"):
                text = text[:10]
            return text, "qop-num", ""
        return value.isoformat(), "qop-num", ""

    if isinstance(value, (int, float)):
        rendered = render_number_format(float(value), number_format)
        if rendered is not None:
            text, colour = rendered
            return text, "qop-num", (f"color:{colour}" if colour else "")
        return _format_number(float(value), number_format), "qop-num", ""

    if isinstance(value, str):
        rendered = render_number_format(value, number_format)
        if rendered is not None:
            text, colour = rendered
            return text, "", (f"color:{colour}" if colour else "")
        return value, "", ""

    return str(value), "", ""


def _cell_style(cell: Any) -> str:
    declarations: list[str] = []
    try:
        font = cell.font
        if font is not None:
            if font.bold:
                declarations.append("font-weight:600")
            if font.italic:
                declarations.append("font-style:italic")
            if font.underline:
                declarations.append("text-decoration:underline")
            color = _argb_to_hex(getattr(font.color, "rgb", None))
            if color:
                declarations.append(f"color:{color}")
            size = getattr(font, "size", None)
            if size:
                try:
                    points = float(size)
                except (TypeError, ValueError):
                    points = 0.0
                # 11pt is Excel's default and already matches the base CSS.
                if points > 0 and abs(points - 11.0) > 0.01:
                    pixels = min(96.0, max(6.0, points * 96.0 / 72.0))
                    declarations.append(f"font-size:{pixels:.1f}px")
    except Exception:
        pass
    try:
        fill = cell.fill
        if fill is not None and getattr(fill, "patternType", None) == "solid":
            color = _argb_to_hex(getattr(fill.fgColor, "rgb", None))
            if color:
                declarations.append(f"background:{color}")
    except Exception:
        pass
    try:
        alignment = cell.alignment
        if alignment is not None:
            horizontal = (alignment.horizontal or "").lower()
            if horizontal in {"left", "center", "right", "justify"}:
                declarations.append(f"text-align:{horizontal}")
            vertical = _VERTICAL_ALIGN.get((alignment.vertical or "").lower())
            if vertical:
                declarations.append(f"vertical-align:{vertical}")
            if alignment.wrap_text:
                declarations.append("white-space:pre-wrap")
            try:
                rotation = int(getattr(alignment, "textRotation", 0) or 0)
            except (TypeError, ValueError):
                rotation = 0
            if rotation == 255:
                declarations.append("writing-mode:vertical-rl")
            elif 0 < rotation <= 90:
                declarations.append(f"transform:rotate(-{rotation}deg)")
                declarations.append("transform-origin:left bottom")
            elif 90 < rotation <= 180:
                declarations.append(f"transform:rotate({180 - rotation}deg)")
                declarations.append("transform-origin:left bottom")
    except Exception:
        pass
    declarations.extend(_border_declarations(cell))
    return ";".join(declarations)


def _merged_maps(worksheet: Any) -> tuple[dict[tuple[int, int], tuple[int, int]], set[tuple[int, int]]]:
    spans: dict[tuple[int, int], tuple[int, int]] = {}
    covered: set[tuple[int, int]] = set()
    try:
        ranges = list(worksheet.merged_cells.ranges)
    except Exception:
        return spans, covered
    for merged in ranges:
        try:
            min_row, max_row = merged.min_row, merged.max_row
            min_col, max_col = merged.min_col, merged.max_col
        except Exception:
            continue
        spans[(min_row, min_col)] = (
            max_row - min_row + 1,
            max_col - min_col + 1,
        )
        for row in range(min_row, max_row + 1):
            for col in range(min_col, max_col + 1):
                if (row, col) != (min_row, min_col):
                    covered.add((row, col))
    return spans, covered


def _render_sheet(
    worksheet: Any,
    formula_sheet: Any,
    index: int,
    warnings: list[str],
    evaluator: WorkbookEvaluator | None = None,
    stats: dict[str, int] | None = None,
) -> str | None:
    if getattr(worksheet, "sheet_state", "visible") != "visible":
        return None

    try:
        max_row = int(worksheet.max_row or 0)
        max_col = int(worksheet.max_column or 0)
    except Exception:
        max_row = max_col = 0
    if max_row <= 0 or max_col <= 0:
        return (
            f'<section class="qop-sheet"><h2>{_escape(worksheet.title)}</h2>'
            '<div class="qop-sheet-scroll"><p class="qop-empty" '
            'style="padding:16px">空工作表</p></div></section>'
        )

    rows_truncated = max_row > MAX_ROWS_PER_SHEET
    cols_truncated = max_col > MAX_COLS_PER_SHEET
    if rows_truncated:
        warnings.append(
            f"工作表「{worksheet.title}」共 {max_row} 行，仅显示前 "
            f"{MAX_ROWS_PER_SHEET} 行。",
        )
    if cols_truncated:
        warnings.append(
            f"工作表「{worksheet.title}」共 {max_col} 列，仅显示前 "
            f"{MAX_COLS_PER_SHEET} 列。",
        )
    row_count = min(max_row, MAX_ROWS_PER_SHEET)
    col_count = min(max_col, MAX_COLS_PER_SHEET)

    spans, covered = _merged_maps(worksheet)

    hidden_rows = _hidden_rows(worksheet)
    hidden_columns = _hidden_columns(worksheet)
    visible_rows = [
        row for row in range(1, row_count + 1) if row not in hidden_rows
    ]
    visible_columns = [
        column
        for column in range(1, col_count + 1)
        if column not in hidden_columns
    ]
    if not visible_rows or not visible_columns:
        return (
            f'<section class="qop-sheet"><h2>{_escape(worksheet.title)}</h2>'
            '<div class="qop-sheet-scroll"><p class="qop-empty" '
            'style="padding:16px">没有可见的单元格。</p></div></section>'
        )

    visible_row_set = set(visible_rows)
    visible_column_set = set(visible_columns)

    def _visible_span(row: int, column: int) -> tuple[int, int]:
        """Recount a merged span over the rows/columns that are actually shown."""

        rowspan, colspan = spans[(row, column)]
        rows_in_span = sum(
            1
            for candidate in range(row, row + rowspan)
            if candidate in visible_row_set
        )
        columns_in_span = sum(
            1
            for candidate in range(column, column + colspan)
            if candidate in visible_column_set
        )
        return max(1, rows_in_span), max(1, columns_in_span)

    # Column widths (Excel character units -> approximate pixels).
    colgroup: list[str] = ['<col style="width:52px">']
    for column in visible_columns:
        try:
            letter = _column_label(column - 1)
            width = worksheet.column_dimensions[letter].width
        except Exception:
            width = None
        px = 96 if not width else max(56, min(420, int(width * 7.6)))
        colgroup.append(f'<col style="width:{px}px">')

    header_cells = "".join(
        f"<th>{_column_label(column - 1)}</th>" for column in visible_columns
    )
    body_rows: list[str] = []
    for row in visible_rows:
        cells: list[str] = [f'<th scope="row">{row}</th>']
        for column in visible_columns:
            if (row, column) in covered:
                continue
            try:
                cell = worksheet.cell(row=row, column=column)
            except Exception:
                cells.append("<td></td>")
                continue
            text, classes, extra_css = _format_value(cell)
            if not text and formula_sheet is not None:
                try:
                    formula = _formula_text(
                        formula_sheet.cell(row=row, column=column).value
                    )
                except Exception:
                    formula = None
                if formula:
                    computed = None
                    budget_left = stats is None or (
                        stats.get("computed", 0) + stats.get("unsupported", 0)
                        < MAX_EVALUATED_FORMULAS
                    )
                    if evaluator is not None and budget_left:
                        try:
                            computed = evaluator.cell(worksheet.title, row, column)
                        except Exception:
                            computed = None
                    if computed is None or (
                        isinstance(computed, Err) and computed.code == "#NAME?"
                    ):
                        text = formula
                        classes = "qop-formula"
                        extra_css = ""
                        if stats is not None:
                            stats["unsupported"] = stats.get("unsupported", 0) + 1
                    else:
                        text, classes, extra_css = _format_value(cell, computed)
                        if stats is not None:
                            stats["computed"] = stats.get("computed", 0) + 1
            attrs = ""
            span = spans.get((row, column))
            if span:
                rowspan, colspan = _visible_span(row, column)
                if rowspan > 1:
                    attrs += f' rowspan="{rowspan}"'
                if colspan > 1:
                    attrs += f' colspan="{colspan}"'
            style = _cell_style(cell)
            if extra_css:
                style = f"{style};{extra_css}" if style else extra_css
            if style:
                attrs += f' style="{style}"'
            class_attr = f' class="{classes}"' if classes else ""
            cells.append(f"<td{attrs}{class_attr}>{_escape(text)}</td>")
        row_height = _row_height_px(worksheet, row)
        row_attr = f' style="{row_height}"' if row_height else ""
        body_rows.append(f"<tr{row_attr}>{''.join(cells)}</tr>")

    note = ""
    if rows_truncated or cols_truncated:
        note = (
            '<p class="qop-empty" style="margin:0;padding:8px 14px;'
            'border-top:1px solid var(--qop-border)">'
            "内容较长，已按上限截断以便快速预览。"
            "</p>"
        )
    return (
        f'<section class="qop-sheet" id="sheet-{index}">'
        f"<h2>{_escape(worksheet.title)}</h2>"
        f'<div class="qop-sheet-scroll"><table class="qop-grid">'
        f"<colgroup>{''.join(colgroup)}</colgroup>"
        f'<thead><tr><th class="qop-corner">#</th>{header_cells}</tr></thead>'
        f"<tbody>{''.join(body_rows)}</tbody></table></div>"
        f"{note}</section>"
    )


def xlsx_needs_recalc(data: bytes) -> bool:
    """Return True when any formula cell has no cached ``<v>`` result.

    Cheap enough to run before deciding whether LibreOffice is worth starting:
    it only looks at the sheet XML inside the zip container.
    """

    import re
    import zipfile

    cell_pattern = re.compile(rb"<c\b[^>]*>.*?</c>", re.DOTALL)
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            names = [
                name
                for name in archive.namelist()
                if name.startswith("xl/worksheets/") and name.endswith(".xml")
            ]
            for name in names:
                try:
                    payload = archive.read(name)
                except Exception:
                    continue
                for block in cell_pattern.findall(payload):
                    if b"<f" in block and b"<v" not in block:
                        return True
    except Exception:
        return False
    return False


def render_xlsx(
    data: bytes,
    *,
    filename: str,
    theme: str = "auto",
) -> tuple[str, list[str]]:
    from openpyxl import load_workbook

    try:
        workbook = load_workbook(
            io.BytesIO(data),
            data_only=True,
            read_only=False,
            keep_links=False,
        )
    except Exception as exc:
        raise XlsxRenderError(f"无法解析 XLSX 文件：{exc}") from exc

    formula_book = None
    # Reading the workbook twice is only worth it for reasonably sized files;
    # for huge workbooks the cached values are enough and memory matters more.
    if len(data) <= 12 * 1024 * 1024:
        try:
            formula_book = load_workbook(
                io.BytesIO(data),
                data_only=False,
                read_only=False,
                keep_links=False,
            )
        except Exception:
            formula_book = None

    warnings: list[str] = []
    sheets_html: list[str] = []
    stats: dict[str, int] = {"computed": 0, "unsupported": 0}
    evaluator: WorkbookEvaluator | None = None
    if formula_book is not None:
        def _value_getter(sheet: str, row: int, column: int) -> Any:
            try:
                return workbook[sheet].cell(row=row, column=column).value
            except Exception:
                return None

        def _formula_getter(sheet: str, row: int, column: int) -> str | None:
            try:
                raw = formula_book[sheet].cell(row=row, column=column).value
            except Exception:
                return None
            return _formula_text(raw)

        evaluator = WorkbookEvaluator(
            _value_getter,
            _formula_getter,
            list(workbook.sheetnames),
        )

    try:
        sheet_names = list(workbook.sheetnames)
        if len(sheet_names) > MAX_SHEETS:
            warnings.append(
                f"工作簿共 {len(sheet_names)} 个工作表，仅显示前 {MAX_SHEETS} 个。",
            )
        hidden = 0
        for index, name in enumerate(sheet_names[:MAX_SHEETS], start=1):
            worksheet = workbook[name]
            if getattr(worksheet, "sheet_state", "visible") != "visible":
                hidden += 1
                continue
            formula_sheet = None
            if formula_book is not None:
                try:
                    formula_sheet = formula_book[name]
                except Exception:
                    formula_sheet = None
            try:
                rendered = _render_sheet(
                    worksheet,
                    formula_sheet,
                    index,
                    warnings,
                    evaluator,
                    stats,
                )
            except Exception as exc:
                logger.info("Sheet %s failed to render: %s", name, exc)
                warnings.append(f"工作表「{name}」渲染失败，已跳过。")
                continue
            if rendered:
                sheets_html.append(rendered)
        if hidden:
            warnings.append(f"已跳过 {hidden} 个隐藏工作表。")
    finally:
        try:
            workbook.close()
        except Exception:
            pass
        if formula_book is not None:
            try:
                formula_book.close()
            except Exception:
                pass

    if stats.get("computed"):
        warnings.append(
            f"有 {stats['computed']} 个公式没有缓存结果，已由插件现场计算。",
        )
    if stats.get("unsupported"):
        warnings.append(
            f"有 {stats['unsupported']} 个公式使用了暂不支持的函数，仍显示公式原文。",
        )

    if not sheets_html:
        sheets_html.append(
            '<section class="qop-sheet"><h2>工作簿</h2>'
            '<p class="qop-empty" style="padding:16px">没有可显示的工作表。</p>'
            "</section>",
        )

    doc = xlsx_document(
        f'<div class="qop-workbook">{"".join(sheets_html)}</div>',
        title=filename,
        warnings=" ".join(_escape(item) for item in warnings),
        theme=theme,
    )
    return doc, warnings
