# -*- coding: utf-8 -*-
"""Self-contained HTML documents used by the preview iframe.

Every renderer returns one complete HTML document with inline CSS and inline
(data-URI) images so the Console can put it in a sandboxed ``iframe`` without
loading any external resource.
"""

from __future__ import annotations

import html

# Conversion warnings are still returned in the JSON payload, but they are not
# rendered inside the preview iframe so the document area stays clean.
SHOW_WARNINGS = False

_LIGHT_VARS = """
  --qop-fg: #1f2328;
  --qop-fg-muted: #5b6472;
  --qop-bg: #eef1f5;
  --qop-paper: #ffffff;
  --qop-border: #d7dce3;
  --qop-accent: #2563eb;
  --qop-soft: #f4f6f9;
  --qop-code-bg: #f0f2f5;
"""

_DARK_VARS = """
  --qop-fg: #e6e9ef;
  --qop-fg-muted: #a0a8b6;
  --qop-bg: #14171c;
  --qop-paper: #1c2027;
  --qop-border: #313743;
  --qop-accent: #7aa2ff;
  --qop-soft: #232830;
  --qop-code-bg: #262c35;
"""

_BASE_CSS = r"""
:root {
  color-scheme: light dark;
""" + _LIGHT_VARS + r"""
}
@media (prefers-color-scheme: dark) {
  :root {
""" + _DARK_VARS + r"""
  }
}
/* The Console can force its own theme, overriding the OS preference. */
html.qop-theme-light {
  color-scheme: light;
""" + _LIGHT_VARS + r"""
}
html.qop-theme-dark {
  color-scheme: dark;
""" + _DARK_VARS + r"""
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
html {
  background: var(--qop-bg);
  scrollbar-width: none;
}
html::-webkit-scrollbar { width: 0; height: 0; }
* {
  scrollbar-color: var(--qop-border) transparent;
  scrollbar-width: thin;
}
*::-webkit-scrollbar { width: 8px; height: 8px; }
*::-webkit-scrollbar-thumb {
  background: var(--qop-border);
  border-radius: 4px;
}
*::-webkit-scrollbar-track { background: transparent; }
body {
  min-height: 100vh;
  padding: 22px 16px 48px;
  background: var(--qop-bg);
  color: var(--qop-fg);
  font-family: "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei",
    "Noto Sans CJK SC", system-ui, -apple-system, sans-serif;
  font-size: 15px;
  line-height: 1.7;
  -webkit-font-smoothing: antialiased;
  overflow-wrap: anywhere;
}
.qop-doc {
  max-width: 940px;
  margin: 0 auto;
  padding: 44px 52px 56px;
  background: var(--qop-paper);
  border: 1px solid var(--qop-border);
  border-radius: 10px;
  box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08), 0 2px 6px rgba(15, 23, 42, 0.04);
}
/* A Word document is a white sheet carrying absolute colours, so a themed
   paper would put #1F3864 headings on a near-black background (contrast 1.4).
   The sheet therefore always uses the light palette; only the surround
   follows the host theme. */
.qop-doc {
  color-scheme: light;
  --qop-fg: #1f2328;
  --qop-fg-muted: #5b6472;
  --qop-paper: #ffffff;
  --qop-border: #d7dce3;
  --qop-accent: #2563eb;
  --qop-soft: #f4f6f9;
  --qop-code-bg: #f0f2f5;
  color: var(--qop-fg);
}
.qop-doc > :first-child { margin-top: 0; }
.qop-doc > :last-child { margin-bottom: 0; }
h1, h2, h3, h4, h5, h6 {
  margin: 1.5em 0 0.6em;
  line-height: 1.3;
  font-weight: 650;
  color: var(--qop-fg);
}
h1 { font-size: 1.9em; }
h2 { font-size: 1.55em; }
h3 { font-size: 1.28em; }
h4 { font-size: 1.1em; }
h5, h6 { font-size: 1em; }
p { margin: 0.72em 0; }
a { color: var(--qop-accent); text-decoration: none; }
a:hover { text-decoration: underline; }
ul, ol { margin: 0.6em 0; padding-left: 2em; }
.qop-list { list-style: none; margin: 0.4em 0; padding-left: 0; }
.qop-list > li { margin: 0.12em 0; }
/* The marker is a fixed-width box so the text after it lands on the same
   column Word indents it to; ``text-indent`` on the ``li`` pulls it back. */
.qop-li-marker {
  display: inline-block;
  box-sizing: border-box;
  min-width: 1.5em;
  text-indent: 0;
}
.qop-tab { display: inline-block; }
.qop-pagebreak {
  border: 0;
  border-top: 1px dashed var(--qop-border);
  margin: 1.2em 0;
}
/* Word draws no rule above a footer or below a header unless the story itself
   declares one, so the preview adds spacing only. */
.qop-page-header { margin-bottom: 1.4em; }
.qop-page-footer { margin-top: 2.2em; }
.qop-page-header > :first-child,
.qop-page-footer > :first-child { margin-top: 0; }
.qop-page-header > :last-child,
.qop-page-footer > :last-child { margin-bottom: 0; }
li { margin: 0.22em 0; }
blockquote {
  margin: 1em 0;
  padding: 0.4em 1em;
  border-left: 3px solid var(--qop-border);
  color: var(--qop-fg-muted);
  background: var(--qop-soft);
}
code, pre {
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  font-size: 0.9em;
  background: var(--qop-code-bg);
  border-radius: 5px;
}
code { padding: 0.1em 0.35em; }
pre { padding: 0.9em 1.1em; overflow: auto; }
pre code { padding: 0; background: none; }
img { max-width: 100%; height: auto; }
hr { border: 0; border-top: 1px solid var(--qop-border); margin: 2em 0; }
table {
  border-collapse: collapse;
  width: 100%;
  margin: 1em 0;
  font-size: 0.94em;
}
th, td {
  border: 1px solid var(--qop-border);
  padding: 0.42em 0.62em;
  vertical-align: top;
  text-align: left;
}
/* Word gives a cell paragraph no outer spacing — the cell margins do the
   padding — so the global paragraph margin must not apply inside a table. */
th > p, td > p { margin: 0; }
th > :first-child, td > :first-child { margin-top: 0; }
th > :last-child, td > :last-child { margin-bottom: 0; }
th { background: var(--qop-soft); font-weight: 600; }
/* Inside a Word sheet every one of those defaults has to go: an undecorated
   header cell is white and unbolded, and an undecorated table has no rules. */
.qop-doc table { margin: 0; font-size: inherit; }
.qop-doc th, .qop-doc td {
  background: none;
  border: 0;
  font-weight: inherit;
  padding: 0;
}
.qop-subtitle { color: var(--qop-fg-muted); font-size: 1.05em; margin-top: -0.4em; }
.qop-meta {
  max-width: 940px;
  margin: 0 auto 14px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  color: var(--qop-fg-muted);
  font-size: 12px;
}
.qop-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 9px;
  border: 1px solid var(--qop-border);
  border-radius: 999px;
  background: var(--qop-paper);
}
.qop-warning {
  max-width: 940px;
  margin: 0 auto 14px;
  padding: 9px 13px;
  border: 1px solid #f0c36d;
  border-radius: 8px;
  background: rgba(240, 195, 109, 0.12);
  color: var(--qop-fg);
  font-size: 13px;
}
.qop-empty { color: var(--qop-fg-muted); font-style: italic; }
@media (max-width: 640px) {
  body { padding: 10px 6px 28px; }
  .qop-doc { padding: 24px 18px 30px; border-radius: 6px; }
}
@media print {
  body { background: #fff; padding: 0; }
  .qop-doc { border: 0; box-shadow: none; max-width: none; padding: 0; }
  .qop-meta, .qop-warning { display: none; }
}
"""

_PPTX_CSS = r"""
body.qop-pptx {
  background: var(--qop-bg);
  padding-bottom: 40px;
}
.qop-slides {
  position: relative;
  width: 100%;
  max-width: 1000px;
  margin: 0 auto;
  container-type: inline-size;
  overflow: hidden;
}
.qop-slide {
  position: relative;
  width: 100%;
  height: auto;
  margin: 0 auto 14px;
  background: var(--qop-paper);
  border: 1px solid var(--qop-border);
  border-radius: 8px;
  box-shadow: 0 8px 22px rgba(15, 23, 42, 0.1);
  overflow: hidden;
  scroll-margin-top: 56px;
}
.qop-slide-inner { position: absolute; inset: 0; }
.qop-shape { position: absolute; overflow: visible; }
.qop-shape-text { white-space: pre-wrap; word-break: break-word; }
.qop-shape-text p { margin: 0; }
.qop-shape-text .qop-run { white-space: pre-wrap; }
.qop-shape-img { display: block; }
.qop-slide-no {
  position: absolute;
  right: 10px;
  bottom: 6px;
  font-size: clamp(9px, 1.15cqw, 12px);
  color: var(--qop-fg-muted);
  z-index: 2;
}
.qop-notes {
  max-width: 1000px;
  margin: 0 auto 26px;
  padding: 10px 14px;
  border: 1px dashed var(--qop-border);
  border-radius: 8px;
  background: var(--qop-paper);
  color: var(--qop-fg-muted);
  font-size: 13px;
}
.qop-notes summary { cursor: pointer; color: var(--qop-fg); }
.qop-outline {
  position: sticky;
  top: 0;
  z-index: 6;
  max-width: 1000px;
  margin: 0 auto 18px;
  padding: 8px 14px;
  background: var(--qop-paper);
  border: 1px solid var(--qop-border);
  border-radius: 8px;
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.06);
}
.qop-outline > summary {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  list-style: none;
  font-size: 13px;
  color: var(--qop-fg-muted);
  user-select: none;
}
.qop-outline > summary::-webkit-details-marker { display: none; }
.qop-outline > summary::before {
  content: "\25B8";
  font-size: 11px;
  transition: transform .15s ease;
}
.qop-outline[open] > summary::before { transform: rotate(90deg); }
.qop-outline-list {
  list-style: none;
  margin: 10px 0 2px;
  padding: 0;
  columns: 2;
  column-gap: 22px;
}
.qop-outline-list li { margin: 2px 0; break-inside: avoid; }
.qop-outline-list label {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 3px 6px;
  border-radius: 6px;
  color: var(--qop-fg);
  cursor: pointer;
}
.qop-outline-list label:hover { background: var(--qop-soft); }
.qop-outline-no {
  flex: 0 0 auto;
  min-width: 1.7em;
  font-size: 11.5px;
  color: var(--qop-fg-muted);
  font-variant-numeric: tabular-nums;
}
.qop-outline-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.qop-radio {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  opacity: 0;
  pointer-events: none;
}
.qop-track {
  display: flex;
  align-items: flex-start;
  transition: transform .32s cubic-bezier(.22, .78, .24, 1);
  will-change: transform;
}
.qop-slide-item { flex: 0 0 100%; min-width: 0; }
.qop-pager {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  max-width: 1000px;
  margin: 10px auto 14px;
  font-size: 12.5px;
  color: var(--qop-fg-muted);
}
.qop-pager .qop-state {
  order: 1;
  display: none;
  align-items: center;
  gap: 2px;
  padding: 4px;
  border: 1px solid var(--qop-border);
  border-radius: 999px;
  background: var(--qop-paper);
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.06);
}
.qop-pager .qop-state label {
  padding: 5px 14px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--qop-accent);
  cursor: pointer;
  user-select: none;
}
.qop-pager .qop-state label:hover { background: var(--qop-soft); }
.qop-pager .qop-nav-off {
  padding: 5px 14px;
  color: var(--qop-border);
  cursor: default;
}
.qop-pager .qop-pos {
  min-width: 3.6em;
  text-align: center;
  font-variant-numeric: tabular-nums;
  color: var(--qop-fg);
}
.qop-pager .qop-dots {
  order: 2;
  display: inline-flex;
  align-items: center;
  gap: 7px;
}
.qop-pager .qop-dot {
  width: 8px;
  height: 8px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--qop-border);
  cursor: pointer;
  transition: width .2s ease, background-color .2s ease;
}
.qop-pager .qop-dot:hover { background: var(--qop-fg-muted); }
.qop-pager .qop-all-only { order: 1; display: none; }
.qop-pager .qop-all-only label {
  padding: 5px 16px;
  border: 1px solid var(--qop-border);
  border-radius: 999px;
  background: var(--qop-paper);
  color: var(--qop-accent);
  cursor: pointer;
}
.qop-pager .qop-all-only label:hover { background: var(--qop-soft); }
.qop-float {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  z-index: 5;
  display: flex;
  align-items: center;
}
.qop-float-prev { left: 12px; }
.qop-float-next { right: 12px; }
.qop-fstate { display: none; }
.qop-fbtn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--qop-border);
  background: var(--qop-paper);
  color: var(--qop-fg);
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.18);
  opacity: .5;
  transition: opacity .16s ease, transform .16s ease, background-color .16s ease;
  cursor: pointer;
  user-select: none;
}
.qop-fbtn .qop-ico { display: block; width: 20px; height: 20px; }
label.qop-fbtn:hover {
  opacity: 1;
  background: var(--qop-soft);
  transform: scale(1.06);
}
.qop-fbtn.qop-foff {
  opacity: .2;
  cursor: default;
  box-shadow: none;
}
@media (prefers-reduced-motion: reduce) {
  .qop-track { transition: none; }
}
@media print {
  .qop-track { display: block !important; transform: none !important; }
  .qop-pager, .qop-outline, .qop-radio { display: none !important; }
}
.qop-chart-table { font-size: 11px; }
.qop-chart-table th, .qop-chart-table td { padding: 2px 6px; }
.qop-swatch { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 5px; vertical-align: -1px; }
@media (max-width: 1030px) {
  .qop-slides, .qop-outline, .qop-notes { max-width: none; }
  .qop-slide { width: 100%; }
}
"""

_XLSX_CSS = r"""
body.qop-xlsx { background: var(--qop-bg); }
.qop-workbook { max-width: 100%; margin: 0 auto; }
.qop-sheet {
  margin: 0 auto 26px;
  background: var(--qop-paper);
  border: 1px solid var(--qop-border);
  border-radius: 8px;
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.08);
  overflow: hidden;
}
.qop-sheet h2 {
  margin: 0;
  padding: 10px 14px;
  font-size: 14px;
  background: var(--qop-soft);
  border-bottom: 1px solid var(--qop-border);
}
.qop-sheet-scroll { overflow: auto; max-height: 78vh; }
table.qop-grid {
  border-collapse: separate;
  border-spacing: 0;
  margin: 0;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}
table.qop-grid th, table.qop-grid td {
  border-right: 1px solid var(--qop-border);
  border-bottom: 1px solid var(--qop-border);
  padding: 3px 7px;
  min-width: 56px;
  max-width: 420px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
table.qop-grid thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--qop-soft);
  font-weight: 600;
  color: var(--qop-fg-muted);
  text-align: center;
}
table.qop-grid tbody th {
  position: sticky;
  left: 0;
  z-index: 1;
  background: var(--qop-soft);
  font-weight: 500;
  color: var(--qop-fg-muted);
  text-align: right;
}
table.qop-grid thead th.qop-corner { left: 0; z-index: 3; }
table.qop-grid td.qop-num { text-align: right; }
table.qop-grid td.qop-bool { text-align: center; }
table.qop-grid td.qop-formula { color: var(--qop-fg-muted); font-family: Consolas, monospace; }
"""


def document(
    body: str,
    *,
    title: str,
    extra_css: str = "",
    body_class: str = "",
    meta: str = "",
    warnings: str = "",
    theme: str = "auto",
) -> str:
    """Wrap *body* in a complete, self-contained HTML document."""

    safe_title = html.escape(title or "Office preview", quote=True)
    meta_html = f'<div class="qop-meta">{meta}</div>' if meta else ""
    # Conversion notes are returned in the JSON payload for troubleshooting but
    # stay out of the preview itself, which should remain clean.
    warning_html = (
        f'<div class="qop-warning">{warnings}</div>'
        if warnings and SHOW_WARNINGS
        else ""
    )
    class_attr = f' class="{body_class}"' if body_class else ""
    html_class = ""
    if theme == "dark":
        html_class = ' class="qop-theme-dark"'
    elif theme == "light":
        html_class = ' class="qop-theme-light"'
    return (
        "<!doctype html>\n"
        f'<html lang="zh-CN"{html_class}>\n<head>\n'
        '<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        '<meta name="color-scheme" content="light dark">\n'
        f"<title>{safe_title}</title>\n"
        f"<style>{_BASE_CSS}{extra_css}</style>\n"
        "</head>\n"
        f"<body{class_attr}>\n"
        f"{meta_html}{warning_html}"
        f"{body}\n"
        "</body>\n</html>"
    )


def carousel_radios_html(slide_ids: list[int]) -> str:
    """Hidden radio inputs that drive the slide track without any script.

    In-document anchors cannot be used: the preview lives in a ``srcDoc``
    iframe with ``sandbox=""``, where a fragment link navigates instead of
    scrolling and blanks the frame. Toggling a radio does not navigate.
    """

    if not slide_ids:
        return ""
    inputs = [
        f'<input type="radio" name="qop-slide" class="qop-radio" '
        f'id="qop-s-{slide_id}"{" checked" if position == 1 else ""}>'
        for position, slide_id in enumerate(slide_ids, start=1)
    ]
    inputs.append(
        '<input type="radio" name="qop-slide" class="qop-radio" id="qop-all">'
    )
    return "".join(inputs)


def outline_html(items: list[tuple[int, str]]) -> str:
    """Collapsible slide index built from labels (no navigation involved)."""

    if not items:
        return ""
    rendered = "".join(
        f'<li><label for="qop-s-{slide_id}">'
        f'<span class="qop-outline-no">{position:02d}</span>'
        f'<span class="qop-outline-title">{html.escape(title, quote=False)}</span>'
        f"</label></li>"
        for position, (slide_id, title) in enumerate(items, start=1)
    )
    return (
        f'<details class="qop-outline" id="qop-top">'
        f"<summary>幻灯片导航（共 {len(items)} 页）</summary>"
        f'<ul class="qop-outline-list">{rendered}</ul>'
        f"</details>"
    )


def carousel_pager_html(slide_ids: list[int], max_dots: int = 60) -> str:
    """Pager markup; only the group matching the checked radio is displayed."""

    if not slide_ids:
        return ""
    total = len(slide_ids)
    groups: list[str] = []
    for position, slide_id in enumerate(slide_ids, start=1):
        previous = (
            f'<label for="qop-s-{slide_ids[position - 2]}">‹ 上一页</label>'
            if position > 1
            else '<span class="qop-nav-off">‹ 上一页</span>'
        )
        following = (
            f'<label for="qop-s-{slide_ids[position]}">下一页 ›</label>'
            if position < total
            else '<span class="qop-nav-off">下一页 ›</span>'
        )
        groups.append(
            f'<span class="qop-state qop-st-{slide_id}">{previous}'
            f'<span class="qop-pos">{position} / {total}</span>{following}</span>'
        )
    dots = ""
    if total <= max_dots:
        dots = "".join(
            f'<label class="qop-dot qop-dot-{slide_id}" for="qop-s-{slide_id}" '
            f'title="第 {position} 页"></label>'
            for position, slide_id in enumerate(slide_ids, start=1)
        )
        dots = f'<span class="qop-dots">{dots}</span>'
    return (
        f'<nav class="qop-pager">{"".join(groups)}{dots}'
        f'<span class="qop-all-only"><label for="qop-s-{slide_ids[0]}">'
        f"单页浏览</label></span></nav>"
    )


_CHEVRON_LEFT = (
    '<svg class="qop-ico" viewBox="0 0 24 24" aria-hidden="true">'
    '<path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" '
    'stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
)
_CHEVRON_RIGHT = (
    '<svg class="qop-ico" viewBox="0 0 24 24" aria-hidden="true">'
    '<path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" '
    'stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
)


def carousel_floats_html(slide_ids: list[int]) -> str:
    """Floating prev/next buttons overlaid on the slide area."""

    total = len(slide_ids)
    if total < 2:
        return ""
    previous: list[str] = []
    following: list[str] = []
    for position, slide_id in enumerate(slide_ids, start=1):
        if position > 1:
            previous.append(
                f'<span class="qop-fstate qop-fst-{slide_id}">'
                f'<label class="qop-fbtn" for="qop-s-{slide_ids[position - 2]}" '
                f'title="上一页" aria-label="上一页">{_CHEVRON_LEFT}</label></span>'
            )
        else:
            previous.append(
                f'<span class="qop-fstate qop-fst-{slide_id}">'
                f'<span class="qop-fbtn qop-foff">{_CHEVRON_LEFT}</span></span>'
            )
        if position < total:
            following.append(
                f'<span class="qop-fstate qop-fst-{slide_id}">'
                f'<label class="qop-fbtn" for="qop-s-{slide_ids[position]}" '
                f'title="下一页" aria-label="下一页">{_CHEVRON_RIGHT}</label></span>'
            )
        else:
            following.append(
                f'<span class="qop-fstate qop-fst-{slide_id}">'
                f'<span class="qop-fbtn qop-foff">{_CHEVRON_RIGHT}</span></span>'
            )
    return (
        f'<div class="qop-float qop-float-prev">{"".join(previous)}</div>'
        f'<div class="qop-float qop-float-next">{"".join(following)}</div>'
    )


def carousel_css(slide_ids: list[int], max_dots: int = 60) -> str:
    """Per-slide rules that translate the track and reveal the right controls.

    The track is nested inside ``.qop-slides`` (that element carries the
    container-query context), so the rules use a sibling-then-descendant
    selector: ``input:checked ~ .qop-slides .qop-track``.
    """

    if not slide_ids:
        return ""
    rules: list[str] = []
    for position, slide_id in enumerate(slide_ids, start=1):
        offset = (position - 1) * 100
        rules.append(
            f"#qop-s-{slide_id}:checked ~ .qop-slides .qop-track "
            f"{{ transform: translateX(-{offset}%); }}"
        )
        rules.append(
            f"#qop-s-{slide_id}:checked ~ .qop-pager .qop-st-{slide_id} "
            f"{{ display: inline-flex; }}"
        )
        rules.append(
            f"#qop-s-{slide_id}:checked ~ .qop-slides .qop-fst-{slide_id} "
            f"{{ display: flex; }}"
        )
        if len(slide_ids) <= max_dots:
            rules.append(
                f"#qop-s-{slide_id}:checked ~ .qop-pager .qop-dot-{slide_id} "
                f"{{ width: 22px; background: var(--qop-accent); }}"
            )
    rules.append(
        "#qop-all:checked ~ .qop-slides .qop-track "
        "{ display: block; transform: none; }"
    )
    rules.append(
        "#qop-all:checked ~ .qop-slides .qop-float { display: none; }"
    )
    rules.append(
        "#qop-all:checked ~ .qop-pager .qop-all-only { display: inline-flex; }"
    )
    rules.append(
        "#qop-all:checked ~ .qop-pager .qop-dots { display: none; }"
    )
    return "\n".join(rules)


def pptx_document(
    body: str,
    *,
    title: str,
    meta: str = "",
    warnings: str = "",
    theme: str = "auto",
    extra_css: str = "",
) -> str:
    return document(
        body,
        title=title,
        extra_css=_PPTX_CSS + extra_css,
        body_class="qop-pptx",
        meta=meta,
        warnings=warnings,
        theme=theme,
    )


def xlsx_document(
    body: str,
    *,
    title: str,
    meta: str = "",
    warnings: str = "",
    theme: str = "auto",
) -> str:
    return document(
        body,
        title=title,
        extra_css=_XLSX_CSS,
        body_class="qop-xlsx",
        meta=meta,
        warnings=warnings,
        theme=theme,
    )
