# -*- coding: utf-8 -*-
"""Resolve Word styles, themes and numbering into CSS declarations.

Word stores formatting in three layers: document defaults, the style a
paragraph or run points at (which itself inherits through ``w:basedOn``), and
the direct formatting on the element. ``mammoth`` drops all of it, which is why
previews lose centring, colours, spacing and borders; this module rebuilds the
chain and turns it into plain CSS.
"""

from __future__ import annotations

import re
from typing import Any

try:  # python-docx is optional in offline bundles that fall back to mammoth
    from docx.oxml.ns import qn
except Exception:  # pragma: no cover - reduced environments
    qn = None  # type: ignore[assignment]

__all__ = [
    "Numbering",
    "StyleSheet",
    "Theme",
    "bullet_glyph",
    "cell_css",
    "format_counter",
    "paragraph_css",
    "row_css",
    "run_css",
    "table_css",
]

_TWIPS_PER_POINT = 20
# A typical CJK-capable font (Microsoft YaHei, SimSun) has an ascent plus
# descent of roughly 1.3 em, which is what Word calls "single" line spacing.
_NATURAL_LINE_HEIGHT = 1.3
_HIGHLIGHTS = {
    "black": "#000000",
    "blue": "#0000ff",
    "cyan": "#00ffff",
    "darkblue": "#000080",
    "darkcyan": "#008080",
    "darkgray": "#808080",
    "darkgreen": "#008000",
    "darkmagenta": "#800080",
    "darkred": "#800000",
    "darkyellow": "#808000",
    "green": "#00ff00",
    "lightgray": "#c0c0c0",
    "magenta": "#ff00ff",
    "red": "#ff0000",
    "white": "#ffffff",
    "yellow": "#ffff00",
}
_BORDER_STYLES = {
    "single": "solid",
    "thick": "solid",
    "double": "double",
    "dashed": "dashed",
    "dashsmallgap": "dashed",
    "dashdotstacked": "dashed",
    "dotted": "dotted",
    "dotdash": "dashed",
    "dotdotdash": "dashed",
    "triple": "double",
    "wave": "solid",
}
_THEME_ALIASES = {
    "dark1": "dk1",
    "text1": "dk1",
    "light1": "lt1",
    "background1": "lt1",
    "dark2": "dk2",
    "text2": "dk2",
    "light2": "lt2",
    "background2": "lt2",
    "hyperlink": "hlink",
    "followedhyperlink": "folHlink",
}
_UNDERLINES = {
    "single": "underline",
    "words": "underline",
    "thick": "underline",
    "double": "underline",
    "dotted": "underline",
    "dash": "underline",
    "wave": "underline",
    "wavyheavy": "underline",
}


def _attr(element: Any, name: str) -> str | None:
    if element is None:
        return None
    return element.get(qn(f"w:{name}"))


def _child(element: Any, tag: str) -> Any:
    if element is None:
        return None
    return element.find(qn(tag))


def _on_off(element: Any) -> bool | None:
    """``<w:b/>`` means on, ``w:val="0"`` means off."""

    if element is None:
        return None
    value = _attr(element, "val")
    if value is None:
        return True
    return value.strip().lower() not in {"0", "false", "off", "none"}


def _points(twips: str | None) -> float | None:
    if not twips:
        return None
    try:
        return int(twips) / _TWIPS_PER_POINT
    except ValueError:
        return None


def _fmt(value: float) -> str:
    text = f"{value:.2f}".rstrip("0").rstrip(".")
    return text or "0"


def _hex_to_rgb(value: str) -> tuple[int, int, int] | None:
    text = value.strip().lstrip("#")
    if len(text) == 3:
        text = "".join(char * 2 for char in text)
    if len(text) != 6 or not re.fullmatch(r"[0-9a-fA-F]{6}", text):
        return None
    return int(text[0:2], 16), int(text[2:4], 16), int(text[4:6], 16)


def _apply_tint_shade(color: str, tint: str | None, shade: str | None) -> str:
    rgb = _hex_to_rgb(color)
    if rgb is None:
        return color
    red, green, blue = rgb
    if tint:
        try:
            ratio = int(tint, 16) / 255.0
        except ValueError:
            ratio = 1.0
        red = red * ratio + 255 * (1 - ratio)
        green = green * ratio + 255 * (1 - ratio)
        blue = blue * ratio + 255 * (1 - ratio)
    if shade:
        try:
            ratio = int(shade, 16) / 255.0
        except ValueError:
            ratio = 1.0
        red *= ratio
        green *= ratio
        blue *= ratio
    clamp = lambda channel: max(0, min(255, int(round(channel))))
    return f"#{clamp(red):02X}{clamp(green):02X}{clamp(blue):02X}"


class Theme:
    """Colour and font scheme from ``word/theme/theme1.xml``."""

    def __init__(self, colors: dict[str, str], fonts: dict[str, str]):
        self.colors = colors
        self.fonts = fonts

    @classmethod
    def from_xml(cls, blob: bytes | None) -> Theme:
        colors = {
            "dk1": "#000000",
            "lt1": "#FFFFFF",
            "dk2": "#44546A",
            "lt2": "#E7E6E6",
            "accent1": "#4472C4",
            "accent2": "#ED7D31",
            "accent3": "#A5A5A5",
            "accent4": "#FFC000",
            "accent5": "#5B9BD5",
            "accent6": "#70AD47",
            "hlink": "#0563C1",
            "folHlink": "#954F72",
        }
        fonts = {"major": "", "minor": "", "majorEa": "", "minorEa": ""}
        if not blob:
            return cls(colors, fonts)
        try:
            from lxml import etree

            root = etree.fromstring(blob)
        except Exception:
            return cls(colors, fonts)
        ns = {"a": "http://schemas.openxmlformats.org/drawingml/2006/main"}
        scheme = root.find(".//a:clrScheme", ns)
        if scheme is not None:
            for entry in scheme:
                name = etree.QName(entry).localname
                srgb = entry.find("a:srgbClr", ns)
                sys_clr = entry.find("a:sysClr", ns)
                value = None
                if srgb is not None:
                    value = srgb.get("val")
                elif sys_clr is not None:
                    value = sys_clr.get("lastClr")
                if value and re.fullmatch(r"[0-9a-fA-F]{6}", value):
                    colors[name] = f"#{value.upper()}"
        font_scheme = root.find(".//a:fontScheme", ns)
        if font_scheme is not None:
            for key, tag in (("major", "majorFont"), ("minor", "minorFont")):
                node = font_scheme.find(f"a:{tag}", ns)
                if node is None:
                    continue
                latin = node.find("a:latin", ns)
                east = node.find("a:ea", ns)
                if latin is not None and latin.get("typeface"):
                    fonts[key] = latin.get("typeface") or ""
                if east is not None and east.get("typeface"):
                    fonts[f"{key}Ea"] = east.get("typeface") or ""
        return cls(colors, fonts)

    def color(
        self,
        value: str | None,
        theme_color: str | None = None,
        tint: str | None = None,
        shade: str | None = None,
    ) -> str | None:
        if theme_color:
            key = _THEME_ALIASES.get(theme_color.lower(), theme_color)
            base = self.colors.get(key) or self.colors.get(key.lower())
            if base:
                return _apply_tint_shade(base, tint, shade)
        if value and re.fullmatch(r"[0-9a-fA-F]{6}", value) and value.lower() != "auto":
            return f"#{value.upper()}"
        return None

    def font(self, name: str | None, theme_name: str | None) -> str | None:
        if name and not name.startswith("+"):
            return name
        if theme_name:
            key = theme_name
            lowered = theme_name.lower()
            if lowered.startswith("major"):
                key = "majorEa" if "ea" in lowered or "east" in lowered else "major"
            elif lowered.startswith("minor"):
                key = "minorEa" if "ea" in lowered or "east" in lowered else "minor"
            resolved = self.fonts.get(key)
            if resolved:
                return resolved
        return name or None


def _border_css(side: Any) -> str | None:
    if side is None:
        return None
    value = (_attr(side, "val") or "").strip().lower()
    if value in {"none", "nil", ""}:
        return "none"
    style = _BORDER_STYLES.get(value, "solid")
    try:
        size = int(_attr(side, "sz") or 4) / 8.0
    except ValueError:
        size = 0.5
    size = max(0.5, min(size, 12.0))
    colour = _attr(side, "color") or "auto"
    if colour.lower() == "auto":
        colour = "currentColor"
    elif re.fullmatch(r"[0-9a-fA-F]{6}", colour):
        colour = f"#{colour.upper()}"
    else:
        colour = "currentColor"
    return f"{_fmt(size)}pt {style} {colour}"


def _shading_css(shd: Any) -> str | None:
    if shd is None:
        return None
    fill = _attr(shd, "fill")
    value = (_attr(shd, "val") or "").lower()
    if value in {"clear", "nil", "auto"} and not fill:
        return None
    if fill and re.fullmatch(r"[0-9a-fA-F]{6}", fill) and fill.lower() != "auto":
        return f"#{fill.upper()}"
    return None


def _cell_margins_css(mar: Any) -> dict[str, str]:
    """``w:tblCellMar`` / ``w:tcMar`` → padding declarations."""

    css: dict[str, str] = {}
    if mar is None:
        return css
    for tag, prop in (
        ("w:top", "padding-top"),
        ("w:left", "padding-left"),
        ("w:bottom", "padding-bottom"),
        ("w:right", "padding-right"),
    ):
        side = _child(mar, tag)
        if side is None:
            continue
        # ``w:type="dxa"`` is twips; ``pct``/``nil`` have no useful equivalent.
        if (_attr(side, "type") or "dxa") != "dxa":
            continue
        value = _points(_attr(side, "w"))
        if value is not None:
            css[prop] = f"{_fmt(value)}pt"
    return css


def _width_css(width_el: Any) -> str | None:
    """``w:tblW`` / ``w:tcW`` → a CSS width, or ``None`` for auto."""

    if width_el is None:
        return None
    kind = (_attr(width_el, "type") or "auto").lower()
    raw = _attr(width_el, "w")
    if raw is None:
        return None
    try:
        amount = int(raw)
    except ValueError:
        return None
    if kind == "pct":
        # Word stores percentages in fiftieths of a percent.
        return f"{_fmt(amount / 50.0)}%"
    if kind == "dxa" and amount > 0:
        return f"{_fmt(amount / _TWIPS_PER_POINT)}pt"
    return None


def table_css(tbl_pr: Any, theme: Theme) -> dict[str, str]:
    """CSS declarations for a ``w:tblPr`` element."""

    css: dict[str, str] = {}
    if tbl_pr is None:
        return css

    width = _width_css(_child(tbl_pr, "w:tblW"))
    if width:
        css["width"] = width

    # ``w:jc`` on a table aligns the whole table inside the text column.
    jc = (_attr(_child(tbl_pr, "w:jc"), "val") or "").lower()
    if jc in {"center"}:
        css["margin-left"] = "auto"
        css["margin-right"] = "auto"
    elif jc in {"right", "end"}:
        css["margin-left"] = "auto"
        css["margin-right"] = "0"

    indent = _child(tbl_pr, "w:tblInd")
    if indent is not None and (_attr(indent, "type") or "dxa") == "dxa":
        value = _points(_attr(indent, "w"))
        if value:
            css.setdefault("margin-left", f"{_fmt(value)}pt")

    # Table-level borders become the outer frame; the inside edges are applied
    # per cell, because a collapsed table lets cells paint their own borders.
    borders = _child(tbl_pr, "w:tblBorders")
    if borders is not None:
        for tag, prop in (
            ("w:top", "border-top"),
            ("w:left", "border-left"),
            ("w:bottom", "border-bottom"),
            ("w:right", "border-right"),
        ):
            declaration = _border_css(_child(borders, tag))
            if declaration and declaration != "none":
                css[prop] = declaration

    return css


def row_css(tr_pr: Any, theme: Theme) -> dict[str, str]:
    """CSS declarations for a ``w:trPr`` element."""

    css: dict[str, str] = {}
    if tr_pr is None:
        return css

    height = _child(tr_pr, "w:trHeight")
    if height is not None:
        value = _points(_attr(height, "val"))
        if value:
            css["height"] = f"{_fmt(value)}pt"

    return css


def cell_css(tc_pr: Any, theme: Theme) -> dict[str, str]:
    """CSS declarations for a ``w:tcPr`` element."""

    css: dict[str, str] = {}
    if tc_pr is None:
        return css

    width = _width_css(_child(tc_pr, "w:tcW"))
    if width:
        css["width"] = width

    shading = _shading_css(_child(tc_pr, "w:shd"))
    if shading:
        css["background-color"] = shading

    vertical = (_attr(_child(tc_pr, "w:vAlign"), "val") or "").lower()
    if vertical in {"center"}:
        css["vertical-align"] = "middle"
    elif vertical in {"bottom"}:
        css["vertical-align"] = "bottom"
    elif vertical in {"top"}:
        css["vertical-align"] = "top"

    css.update(_cell_margins_css(_child(tc_pr, "w:tcMar")))

    borders = _child(tc_pr, "w:tcBorders")
    if borders is not None:
        for tag, prop in (
            ("w:top", "border-top"),
            ("w:left", "border-left"),
            ("w:bottom", "border-bottom"),
            ("w:right", "border-right"),
        ):
            declaration = _border_css(_child(borders, tag))
            if declaration:
                css[prop] = declaration

    return css


def paragraph_css(ppr: Any, theme: Theme) -> dict[str, str]:
    """CSS declarations for a ``w:pPr`` element."""

    css: dict[str, str] = {}
    if ppr is None:
        return css

    jc = _attr(_child(ppr, "w:jc"), "val")
    if jc:
        mapping = {
            "left": "left",
            "start": "left",
            "right": "right",
            "end": "right",
            "center": "center",
            "both": "justify",
            "distribute": "justify",
        }
        if jc in mapping:
            css["text-align"] = mapping[jc]

    ind = _child(ppr, "w:ind")
    if ind is not None:
        left = _points(_attr(ind, "left") or _attr(ind, "start"))
        right = _points(_attr(ind, "right") or _attr(ind, "end"))
        first = _points(_attr(ind, "firstLine"))
        hanging = _points(_attr(ind, "hanging"))
        if left is not None:
            css["margin-left"] = f"{_fmt(left)}pt"
        if right is not None:
            css["margin-right"] = f"{_fmt(right)}pt"
        if hanging is not None:
            css["text-indent"] = f"-{_fmt(hanging)}pt"
        elif first is not None:
            css["text-indent"] = f"{_fmt(first)}pt"

    spacing = _child(ppr, "w:spacing")
    if spacing is not None:
        before = _points(_attr(spacing, "before"))
        after = _points(_attr(spacing, "after"))
        line = _attr(spacing, "line")
        rule = (_attr(spacing, "lineRule") or "auto").lower()
        if before is not None:
            css["margin-top"] = f"{_fmt(before)}pt"
        if after is not None:
            css["margin-bottom"] = f"{_fmt(after)}pt"
        if line:
            try:
                amount = int(line)
            except ValueError:
                amount = 0
            if amount > 0:
                if rule == "auto":
                    # ``lineRule="auto"`` is a multiple of the font's natural
                    # line height, not of the font size. CSS ``line-height``
                    # multiplies the font size, so the natural height has to be
                    # folded in or every paragraph comes out too tight.
                    css["line-height"] = _fmt(amount / 240.0 * _NATURAL_LINE_HEIGHT)
                else:
                    css["line-height"] = f"{_fmt(amount / _TWIPS_PER_POINT)}pt"

    borders = _child(ppr, "w:pBdr")
    if borders is not None:
        for tag, prop in (
            ("w:top", "border-top"),
            ("w:left", "border-left"),
            ("w:bottom", "border-bottom"),
            ("w:right", "border-right"),
        ):
            declaration = _border_css(_child(borders, tag))
            if declaration:
                css[prop] = declaration

    shading = _shading_css(_child(ppr, "w:shd"))
    if shading:
        css["background-color"] = shading

    if _on_off(_child(ppr, "w:keepNext")):
        css["page-break-after"] = "avoid"

    return css


def run_css(rpr: Any, theme: Theme) -> dict[str, str]:
    """CSS declarations for a ``w:rPr`` element."""

    css: dict[str, str] = {}
    if rpr is None:
        return css

    bold = _on_off(_child(rpr, "w:b"))
    if bold is not None:
        css["font-weight"] = "700" if bold else "400"
    italic = _on_off(_child(rpr, "w:i"))
    if italic is not None:
        css["font-style"] = "italic" if italic else "normal"

    decorations: list[str] = []
    underline = _child(rpr, "w:u")
    if underline is not None:
        value = (_attr(underline, "val") or "single").lower()
        if value in {"none", "0", "false"}:
            decorations.append("none")
        elif value in _UNDERLINES:
            decorations.append("underline")
    if _on_off(_child(rpr, "w:strike")) or _on_off(_child(rpr, "w:dstrike")):
        decorations.append("line-through")
    if decorations:
        css["text-decoration"] = " ".join(dict.fromkeys(decorations))

    colour = _child(rpr, "w:color")
    if colour is not None:
        resolved = theme.color(
            _attr(colour, "val"),
            _attr(colour, "themeColor"),
            _attr(colour, "themeTint"),
            _attr(colour, "themeShade"),
        )
        if resolved:
            css["color"] = resolved

    size = _attr(_child(rpr, "w:sz"), "val")
    if size:
        try:
            css["font-size"] = f"{_fmt(int(size) / 2.0)}pt"
        except ValueError:
            pass

    fonts = _child(rpr, "w:rFonts")
    if fonts is not None:
        family = theme.font(
            _attr(fonts, "ascii") or _attr(fonts, "eastAsia") or _attr(fonts, "hAnsi"),
            _attr(fonts, "asciiTheme") or _attr(fonts, "eastAsiaTheme"),
        )
        east = theme.font(
            _attr(fonts, "eastAsia"),
            _attr(fonts, "eastAsiaTheme"),
        )
        names = [name for name in (family, east) if name]
        if names:
            unique = list(dict.fromkeys(names))
            # Single quotes: the declaration lives inside a double-quoted
            # style attribute, so double quotes would truncate it.
            css["font-family"] = ", ".join(f"'{name}'" for name in unique) + ", sans-serif"

    highlight = _child(rpr, "w:highlight")
    if highlight is not None:
        name = (_attr(highlight, "val") or "").lower()
        if name in _HIGHLIGHTS:
            css["background-color"] = _HIGHLIGHTS[name]

    shading = _shading_css(_child(rpr, "w:shd"))
    if shading:
        css["background-color"] = shading

    if _on_off(_child(rpr, "w:caps")):
        css["text-transform"] = "uppercase"
    elif _on_off(_child(rpr, "w:smallCaps")):
        css["font-variant"] = "small-caps"

    vertical = (_attr(_child(rpr, "w:vertAlign"), "val") or "").lower()
    if vertical == "superscript":
        css["vertical-align"] = "super"
        css.setdefault("font-size", "0.75em")
    elif vertical == "subscript":
        css["vertical-align"] = "sub"
        css.setdefault("font-size", "0.75em")

    spacing = _child(rpr, "w:spacing")
    if spacing is not None:
        amount = _points(_attr(spacing, "val"))
        if amount:
            css["letter-spacing"] = f"{_fmt(amount)}pt"

    return css


class StyleSheet:
    """``word/styles.xml`` with ``w:basedOn`` inheritance resolved on demand."""

    def __init__(self, styles_element: Any):
        self.styles: dict[str, dict[str, Any]] = {}
        self.default_ppr: Any = None
        self.default_rpr: Any = None
        if styles_element is None:
            return
        defaults = _child(styles_element, "w:docDefaults")
        if defaults is not None:
            rpr_default = _child(defaults, "w:rPrDefault")
            ppr_default = _child(defaults, "w:pPrDefault")
            self.default_rpr = _child(rpr_default, "w:rPr")
            self.default_ppr = _child(ppr_default, "w:pPr")
        for style in styles_element.findall(qn("w:style")):
            style_id = _attr(style, "styleId")
            if not style_id:
                continue
            self.styles[style_id] = {
                "type": _attr(style, "type") or "paragraph",
                "name": (_attr(_child(style, "w:name"), "val") or ""),
                "basedOn": _attr(_child(style, "w:basedOn"), "val"),
                "pPr": _child(style, "w:pPr"),
                "rPr": _child(style, "w:rPr"),
            }

    def name(self, style_id: str | None) -> str:
        if not style_id:
            return ""
        return self.styles.get(style_id, {}).get("name", "")

    def chain(self, style_id: str | None) -> list[dict[str, Any]]:
        """Styles from the root ancestor down to *style_id*."""

        chain: list[dict[str, Any]] = []
        seen: set[str] = set()
        current = style_id
        while current and current not in seen:
            seen.add(current)
            style = self.styles.get(current)
            if style is None:
                break
            chain.append(style)
            current = style.get("basedOn")
        chain.reverse()
        return chain

    def paragraph_css(self, style_id: str | None, theme: Theme) -> dict[str, str]:
        css: dict[str, str] = {}
        if self.default_ppr is not None:
            css.update(paragraph_css(self.default_ppr, theme))
        for style in self.chain(style_id):
            css.update(paragraph_css(style["pPr"], theme))
        return css

    def run_css(self, style_id: str | None, theme: Theme) -> dict[str, str]:
        css: dict[str, str] = {}
        if self.default_rpr is not None:
            css.update(run_css(self.default_rpr, theme))
        for style in self.chain(style_id):
            css.update(run_css(style["rPr"], theme))
        return css

    def numbering(self, style_id: str | None) -> tuple[str | None, int | None]:
        """``(numId, ilvl)`` declared by the style chain, if any."""

        for style in reversed(self.chain(style_id)):
            num_pr = _child(style["pPr"], "w:numPr")
            if num_pr is None:
                continue
            num_id = _attr(_child(num_pr, "w:numId"), "val")
            level = _attr(_child(num_pr, "w:ilvl"), "val")
            if num_id:
                try:
                    return num_id, int(level) if level is not None else 0
                except ValueError:
                    return num_id, 0
        return None, None

    def outline_level(self, style_id: str | None) -> int | None:
        for style in reversed(self.chain(style_id)):
            level = _attr(_child(style["pPr"], "w:outlineLvl"), "val")
            if level is not None:
                try:
                    return int(level)
                except ValueError:
                    return None
        return None


class Numbering:
    """``word/numbering.xml``: markers, formats and indents per level."""

    def __init__(self, numbering_element: Any):
        self.levels: dict[tuple[str, int], dict[str, Any]] = {}
        self.abstract_by_num: dict[str, str] = {}
        if numbering_element is None:
            return
        for abstract in numbering_element.findall(qn("w:abstractNum")):
            abstract_id = _attr(abstract, "abstractNumId")
            if abstract_id is None:
                continue
            for level in abstract.findall(qn("w:lvl")):
                try:
                    ilvl = int(_attr(level, "ilvl") or 0)
                except ValueError:
                    ilvl = 0
                self.levels[(abstract_id, ilvl)] = {
                    "format": (_attr(_child(level, "w:numFmt"), "val") or "decimal"),
                    "text": (_attr(_child(level, "w:lvlText"), "val") or ""),
                    "start": int(_attr(_child(level, "w:start"), "val") or 1),
                    "pPr": _child(level, "w:pPr"),
                    "rPr": _child(level, "w:rPr"),
                }
        for num in numbering_element.findall(qn("w:num")):
            num_id = _attr(num, "numId")
            abstract_id = _attr(_child(num, "w:abstractNumId"), "val")
            if num_id and abstract_id:
                self.abstract_by_num[num_id] = abstract_id

    def level(self, num_id: str, ilvl: int) -> dict[str, Any] | None:
        abstract_id = self.abstract_by_num.get(num_id)
        if abstract_id is None:
            return None
        return self.levels.get((abstract_id, ilvl)) or self.levels.get(
            (abstract_id, 0)
        )


_CHINESE_DIGITS = "零一二三四五六七八九"

# Word stores bullet glyphs as private-use code points belonging to the Symbol
# / Wingdings / Wingdings 2 fonts. A browser has no way to resolve those, so
# they are swapped for the plain Unicode bullet each one is a picture of.
_PRIVATE_BULLETS = {
    "\uf0b7": "•",  # Symbol bullet
    "\uf0a7": "▪",  # Wingdings small square
    "\uf0fc": "✓",  # Wingdings check mark
    "\uf0a8": "❖",  # Wingdings diamond
    "\uf0d8": "➢",  # Wingdings arrowhead
    "\uf0a1": "○",  # Wingdings hollow circle
    "\uf0b0": "■",  # Wingdings filled square
    "\uf06e": "■",  # Wingdings filled square (alt)
}


def _bullet_glyph(text: str) -> str:
    """Map a Word bullet ``w:lvlText`` to a character browsers can render."""

    if not text:
        return "•"
    if text in _PRIVATE_BULLETS:
        return _PRIVATE_BULLETS[text]
    # Any remaining private-use code point has no safe rendering.
    if any(0xE000 <= ord(char) <= 0xF8FF for char in text):
        return "•"
    return text


bullet_glyph = _bullet_glyph


def format_counter(value: int, num_format: str) -> str:
    """Render a counter the way Word's ``w:numFmt`` asks for."""

    if num_format in {"bullet", "none"}:
        return ""
    if num_format in {"chineseCounting", "chineseCountingThousand", "ideographLegalTraditional"}:
        if value <= 10:
            return "十" if value == 10 else _CHINESE_DIGITS[value]
        if value < 20:
            return "十" + _CHINESE_DIGITS[value - 10]
        if value < 100:
            tens, ones = divmod(value, 10)
            return _CHINESE_DIGITS[tens] + "十" + (_CHINESE_DIGITS[ones] if ones else "")
        return str(value)
    if num_format == "upperRoman":
        return _roman(value).upper()
    if num_format == "lowerRoman":
        return _roman(value)
    if num_format == "upperLetter":
        return _letter(value).upper()
    if num_format == "lowerLetter":
        return _letter(value)
    if num_format == "decimalZero":
        return f"{value:02d}"
    return str(value)


def _roman(value: int) -> str:
    if value <= 0:
        return str(value)
    pairs = [
        (1000, "m"),
        (900, "cm"),
        (500, "d"),
        (400, "cd"),
        (100, "c"),
        (90, "xc"),
        (50, "l"),
        (40, "xl"),
        (10, "x"),
        (9, "ix"),
        (5, "v"),
        (4, "iv"),
        (1, "i"),
    ]
    result = []
    remaining = value
    for amount, glyph in pairs:
        while remaining >= amount:
            result.append(glyph)
            remaining -= amount
    return "".join(result)


def _letter(value: int) -> str:
    if value <= 0:
        return str(value)
    letters = []
    remaining = value
    while remaining > 0:
        remaining, index = divmod(remaining - 1, 26)
        letters.append(chr(97 + index))
    return "".join(reversed(letters))
