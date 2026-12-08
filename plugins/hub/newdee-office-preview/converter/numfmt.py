# -*- coding: utf-8 -*-
"""Excel number-format rendering (a practical subset).

``openpyxl`` hands us the raw format string (``#,##0;[Red](#,##0);-``) but no
rendered text, so the preview used to fall back to ``str(value)``.  This module
understands the parts of the format language that real documents rely on:

* up to four sections: ``positive;negative;zero;text``
* digit placeholders ``0`` / ``#`` / ``?``, decimals and thousands separators
* percentages (one multiplication per ``%``) and scientific notation
* colour tokens ``[Red]`` / ``[Color 12]``
* quoted literals, escaped characters, ``_x`` spacing and ``*x`` fill (ignored)
* date/time tokens (``yyyy mm dd hh ss``, with ``m`` disambiguated by context)

Anything it does not understand returns ``None`` so callers keep their previous
behaviour instead of showing something wrong.
"""

from __future__ import annotations

import datetime as _dt
import re
from decimal import Decimal, ROUND_HALF_UP

__all__ = ["format_value", "looks_like_date_format"]

_COLOR_NAMES = {
    "black": "#000000",
    "blue": "#0000ff",
    "cyan": "#00ffff",
    "green": "#008000",
    "magenta": "#ff00ff",
    "red": "#c00000",
    "white": "#ffffff",
    "yellow": "#ffff00",
}

# Excel's indexed palette, only the entries that differ from a plain guess.
_COLOR_INDEX = {
    1: "#000000",
    2: "#ffffff",
    3: "#ff0000",
    4: "#00ff00",
    5: "#0000ff",
    6: "#ffff00",
    7: "#ff00ff",
    8: "#00ffff",
    9: "#800000",
    10: "#008000",
    11: "#000080",
    12: "#808000",
    13: "#800080",
    14: "#008080",
    15: "#808080",
}

_COLOR_TOKEN_RE = re.compile(
    r"\[(black|blue|cyan|green|magenta|red|white|yellow|color\s*(\d+))\]",
    re.IGNORECASE,
)
_CONDITION_TOKEN_RE = re.compile(r"\[([<>]=?|=|<>)\s*([^\]]+)\]")
_LOCALE_TOKEN_RE = re.compile(r"\[\$([^\]]*)\]")
_EXCEL_EPOCH = _dt.datetime(1899, 12, 30)


def _split_sections(number_format: str) -> list[str]:
    """Split on ``;`` while honouring quotes, escapes and ``[...]`` tokens."""

    sections: list[str] = []
    current: list[str] = []
    index = 0
    length = len(number_format)
    while index < length:
        char = number_format[index]
        if char == '"':
            end = number_format.find('"', index + 1)
            if end == -1:
                current.append(number_format[index:])
                index = length
            else:
                current.append(number_format[index : end + 1])
                index = end + 1
            continue
        if char == "\\":
            current.append(number_format[index : index + 2])
            index += 2
            continue
        if char == "[":
            end = number_format.find("]", index)
            if end == -1:
                current.append(number_format[index:])
                index = length
            else:
                current.append(number_format[index : end + 1])
                index = end + 1
            continue
        if char == ";":
            sections.append("".join(current))
            current = []
            index += 1
            continue
        current.append(char)
        index += 1
    sections.append("".join(current))
    return sections


def _tokenize(section: str) -> tuple[list[tuple[str, str]], str | None, bool]:
    """Return ``(tokens, colour, has_condition)`` for one format section."""

    tokens: list[tuple[str, str]] = []
    literal: list[str] = []
    colour: str | None = None
    has_condition = False

    def flush() -> None:
        if literal:
            tokens.append(("lit", "".join(literal)))
            literal.clear()

    index = 0
    length = len(section)
    while index < length:
        char = section[index]
        if char == '"':
            end = section.find('"', index + 1)
            if end == -1:
                literal.append(section[index + 1 :])
                index = length
            else:
                literal.append(section[index + 1 : end].replace('""', '"'))
                index = end + 1
            continue
        if char == "\\":
            if index + 1 < length:
                literal.append(section[index + 1])
            index += 2
            continue
        if char == "[":
            end = section.find("]", index)
            token = section[index + 1 : end] if end != -1 else section[index + 1 :]
            index = (end + 1) if end != -1 else length
            colour_match = _COLOR_TOKEN_RE.fullmatch(f"[{token}]")
            if colour_match:
                name = colour_match.group(1).lower().replace(" ", "")
                if name.startswith("color"):
                    colour = _COLOR_INDEX.get(int(colour_match.group(2) or 0))
                else:
                    colour = _COLOR_NAMES.get(name, colour)
            elif _CONDITION_TOKEN_RE.fullmatch(f"[{token}]"):
                has_condition = True
            elif token.startswith("$"):
                # [$-409] style locale tags may carry a currency symbol.
                parts = token.split("-", 1)
                if len(parts) == 2 and parts[1] and not parts[1].isdigit():
                    literal.append(parts[1])
            continue
        if char in "_*":
            # Width/fill directives consume the following character.
            index += 2
            continue
        if char in "0#?":
            flush()
            tokens.append(("ph", char))
            index += 1
            continue
        if char == ".":
            flush()
            tokens.append(("dot", char))
            index += 1
            continue
        if char == ",":
            flush()
            tokens.append(("comma", char))
            index += 1
            continue
        if char == "%":
            flush()
            tokens.append(("pct", char))
            index += 1
            continue
        if char in "eE" and section[index + 1 : index + 2] in {"+", "-"}:
            flush()
            tokens.append(("exp", section[index + 1]))
            index += 2
            continue
        if char == "@":
            flush()
            tokens.append(("text", char))
            index += 1
            continue
        if char == "/":
            flush()
            tokens.append(("slash", char))
            index += 1
            continue
        if char in "ymdhs":
            flush()
            tokens.append(("date", char.lower()))
            index += 1
            continue
        if char in "AM/PMam/pm":
            # AM/PM markers are rare in previews; treat the letters as literals.
            literal.append(char)
            index += 1
            continue
        literal.append(char)
        index += 1

    flush()
    return tokens, colour, has_condition


def _pick_section(sections: list[str], value) -> str:
    if len(sections) == 1:
        return sections[0]
    if isinstance(value, str):
        return sections[3] if len(sections) > 3 else "General"
    try:
        numeric = float(value)
    except (TypeError, ValueError):
        return sections[0]
    if numeric < 0 and len(sections) > 1:
        return sections[1]
    if numeric == 0 and len(sections) > 2:
        return sections[2]
    return sections[0]


def _quantize(number: Decimal, decimals: int) -> Decimal:
    quantum = Decimal(1).scaleb(-decimals)
    return number.quantize(quantum, rounding=ROUND_HALF_UP)


def _render_numeric(
    value: float,
    tokens: list[tuple[str, str]],
    auto_sign: bool = True,
) -> str | None:
    if any(kind == "slash" for kind, _ in tokens):
        return None  # fractions (# ?/?) are not worth approximating

    placeholders = [(index, token) for index, (kind, token) in enumerate(tokens) if kind == "ph"]
    if not placeholders:
        return None

    first = placeholders[0][0]
    last = placeholders[-1][0]
    core = tokens[first : last + 1]

    int_digits = 0
    int_zeros = 0
    int_questions = 0
    decimals = 0
    dec_zeros = 0
    seen_dot = False
    use_thousands = False
    exponent: tuple[str, int] | None = None

    for position, (kind, token) in enumerate(core):
        if kind == "ph":
            if seen_dot:
                decimals += 1
                if token == "0":
                    dec_zeros += 1
            else:
                int_digits += 1
                if token == "0":
                    int_zeros += 1
                elif token == "?":
                    int_questions += 1
        elif kind == "dot":
            if seen_dot:
                return None  # a second dot is not a pattern we can honour
            seen_dot = True
        elif kind == "comma":
            # A comma right after the integer digits means "scale by 1000".
            following = [k for k, _ in core[position + 1 :]]
            if following and all(k in {"ph", "dot", "exp"} for k in following):
                use_thousands = True
        elif kind == "exp":
            sign = token
            digits = 0
            for kind2, token2 in core[position + 1 :]:
                if kind2 != "ph":
                    break
                digits += 1
            exponent = (sign, max(1, digits))
            break

    percent_count = sum(1 for kind, _ in tokens if kind == "pct")
    number = Decimal(str(value))
    if percent_count:
        number = number * (Decimal(100) ** percent_count)

    if exponent is not None:
        return _render_scientific(
            number, core, tokens, first, last, exponent, auto_sign
        )

    negative = number < 0
    number = _quantize(abs(number), decimals)
    text = format(number, "f")
    if decimals:
        integer_part, _, fraction_part = text.partition(".")
    else:
        integer_part, fraction_part = text, ""

    if use_thousands:
        integer_part = _group_thousands(integer_part)

    if len(integer_part) < int_zeros:
        integer_part = "0" * (int_zeros - len(integer_part)) + integer_part
    if len(integer_part) < int_questions:
        integer_part = " " * (int_questions - len(integer_part)) + integer_part

    if decimals:
        keep = dec_zeros
        stripped = fraction_part.rstrip("0")
        fraction_part = stripped.ljust(keep, "0") if keep else stripped
        if not fraction_part and int_digits and not int_zeros and not integer_part:
            fraction_part = ""

    prefix = "".join(
        token for kind, token in tokens[:first] if kind in {"lit", "pct"}
    )
    suffix = "".join(
        token for kind, token in tokens[last + 1 :] if kind in {"lit", "pct"}
    )

    # Excel applies the negative section to the absolute value, so the sign is
    # only added when a single section has to serve positive and negative.
    sign = ""
    if negative and auto_sign and "-" not in prefix and "-" not in suffix:
        sign = "-"

    rendered = f"{sign}{prefix}{integer_part}"
    if fraction_part:
        rendered += f".{fraction_part}"
    return rendered + suffix


def _render_scientific(
    number: Decimal,
    core: list[tuple[str, str]],
    tokens: list[tuple[str, str]],
    first: int,
    last: int,
    exponent: tuple[str, int],
    auto_sign: bool = True,
) -> str | None:
    sign, exponent_digits = exponent
    mantissa_decimals = 0
    seen_dot = False
    for kind, _ in core:
        if kind == "exp":
            break
        if kind == "dot":
            seen_dot = True
        elif kind == "ph" and seen_dot:
            mantissa_decimals += 1
    if number == 0:
        mantissa, exp_value = Decimal(0), 0
    else:
        exp_value = 0
        mantissa = abs(number)
        while mantissa >= 10:
            mantissa /= 10
            exp_value += 1
        while mantissa < 1:
            mantissa *= 10
            exp_value -= 1
        mantissa = _quantize(mantissa, mantissa_decimals)
        if mantissa >= 10:
            mantissa /= 10
            exp_value += 1
    mantissa_text = format(mantissa, "f")
    # Width covers the sign plus the requested exponent digits.
    exp_text = (
        f"{exp_value:+0{exponent_digits + 1}d}"
        if exp_value
        else f"+{'0' * exponent_digits}"
    )
    prefix = "".join(
        token for kind, token in tokens[:first] if kind in {"lit", "pct"}
    )
    suffix = "".join(
        token for kind, token in tokens[last + 1 :] if kind in {"lit", "pct"}
    )
    sign_text = "-" if (number < 0 and auto_sign) else ""
    return f"{sign_text}{prefix}{mantissa_text}E{exp_text}{suffix}"


def _group_thousands(digits: str) -> str:
    if not digits:
        return digits
    grouped: list[str] = []
    while len(digits) > 3:
        grouped.insert(0, digits[-3:])
        digits = digits[:-3]
    grouped.insert(0, digits)
    return ",".join(grouped)


def _serial_to_datetime(value: float) -> _dt.datetime:
    return _EXCEL_EPOCH + _dt.timedelta(days=float(value))


def _nearest_date_token(
    tokens: list[tuple[str, str]],
    start: int,
    step: int,
) -> str | None:
    """Return the closest date token on one side, skipping literals."""

    index = start
    while 0 <= index < len(tokens):
        kind, token = tokens[index]
        if kind == "date":
            return token
        if kind != "lit":
            return None
        index += step
    return None


def _render_date(
    moment: _dt.datetime,
    tokens: list[tuple[str, str]],
) -> str | None:
    parts: list[str] = []
    index = 0
    total = len(tokens)
    while index < total:
        kind, token = tokens[index]
        if kind == "lit":
            parts.append(token)
            index += 1
            continue
        if kind != "date":
            return None
        run = 1
        while index + run < total and tokens[index + run] == ("date", token):
            run += 1
        before = _nearest_date_token(tokens, index - 1, -1)
        after = _nearest_date_token(tokens, index + run, 1)
        is_minute = token == "m" and (before == "h" or after == "s")
        if token == "y":
            parts.append(f"{moment.year % 100:02d}" if run <= 2 else f"{moment.year:04d}")
        elif token == "m" and is_minute:
            parts.append(f"{moment.minute:02d}" if run >= 2 else str(moment.minute))
        elif token == "m":
            parts.append(f"{moment.month:02d}" if run >= 2 else str(moment.month))
        elif token == "d":
            parts.append(f"{moment.day:02d}" if run >= 2 else str(moment.day))
        elif token == "h":
            parts.append(f"{moment.hour:02d}" if run >= 2 else str(moment.hour))
        elif token == "s":
            parts.append(f"{moment.second:02d}" if run >= 2 else str(moment.second))
        index += run
    return "".join(parts)


def looks_like_date_format(number_format: str) -> bool:
    if not number_format:
        return False
    for section in _split_sections(number_format)[:1]:
        tokens, _, _ = _tokenize(section)
        return any(kind == "date" for kind, _ in tokens)
    return False


def format_value(value, number_format: str | None) -> tuple[str, str | None] | None:
    """Render *value* with *number_format*.

    Returns ``(text, css_colour)`` or ``None`` when the format is not
    understood, in which case the caller should keep its own fallback.
    """

    if number_format is None:
        return None
    number_format = number_format.strip()
    if not number_format or number_format.lower() == "general":
        return None

    sections = _split_sections(number_format)
    section = _pick_section(sections, value)
    tokens, colour, has_condition = _tokenize(section)
    if has_condition:
        return None
    if not tokens:
        # An empty section means "render nothing" in Excel.
        return ("", colour) if not section.strip() else None

    if any(kind == "text" for kind, _ in tokens):
        if not isinstance(value, str):
            return None
        prefix = "".join(token for kind, token in tokens if kind == "lit")
        return f"{prefix}{value}", colour

    has_date = any(kind == "date" for kind, _ in tokens)
    has_digits = any(kind == "ph" for kind, _ in tokens)

    if has_date and not has_digits:
        if isinstance(value, _dt.datetime):
            moment = value
        elif isinstance(value, _dt.date):
            moment = _dt.datetime(value.year, value.month, value.day)
        elif isinstance(value, (int, float)) and not isinstance(value, bool):
            moment = _serial_to_datetime(float(value))
        else:
            return None
        text = _render_date(moment, tokens)
        return (text, colour) if text is not None else None

    if not has_digits:
        # Sections such as the "-" zero placeholder are pure literals.
        if all(kind == "lit" for kind, _ in tokens):
            return "".join(token for _, token in tokens), colour
        return None

    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        numeric = float(value)
    elif isinstance(value, _dt.datetime):
        numeric = (value - _EXCEL_EPOCH).total_seconds() / 86400.0
    else:
        return None

    text = _render_numeric(numeric, tokens, auto_sign=len(sections) == 1)
    if text is None:
        return None
    return text, colour
