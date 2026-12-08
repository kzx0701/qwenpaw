# -*- coding: utf-8 -*-
"""A small Excel formula evaluator used when cached results are missing.

Files written by ``openpyxl`` (and therefore most AI-generated spreadsheets)
store ``<f>SUM(C3:F3)</f>`` without the ``<v>`` cached result, so a preview can
only show the formula text.  This module evaluates such formulas with the
standard library only: no LibreOffice, no Excel, no compiled dependency.

Supported: numbers, strings, booleans, error literals, cell and range
references (absolute, relative and cross-sheet), the operators
``+ - * / ^ % & = <> < > <= >=``, and the common function set listed in
:data:`_FUNCTIONS`.  Anything unknown yields ``#NAME?`` so the caller can fall
back to showing the formula text.
"""

from __future__ import annotations

import datetime as _dt
import math
import re
from typing import Any, Callable, Iterable

__all__ = ["Err", "Range", "WorkbookEvaluator", "evaluate_formula"]

_EXCEL_EPOCH = _dt.datetime(1899, 12, 30)
_MAX_RANGE_CELLS = 200_000


class Err:
    """An Excel error value (``#DIV/0!``, ``#VALUE!`` …)."""

    __slots__ = ("code",)

    def __init__(self, code: str):
        self.code = code

    def __repr__(self) -> str:  # pragma: no cover - debugging helper
        return f"Err({self.code})"

    def __str__(self) -> str:
        return self.code

    def __eq__(self, other: object) -> bool:
        return isinstance(other, Err) and other.code == self.code

    def __hash__(self) -> int:
        return hash(("Err", self.code))


DIV0 = Err("#DIV/0!")
VALUE = Err("#VALUE!")
NAME = Err("#NAME?")
REF = Err("#REF!")
NUM = Err("#NUM!")
NA = Err("#N/A")


class Range:
    """A rectangular block of values, row-major."""

    __slots__ = ("rows",)

    def __init__(self, rows: list[list[Any]]):
        self.rows = rows

    def flat(self) -> list[Any]:
        return [value for row in self.rows for value in row]

    def __iter__(self):
        return iter(self.rows)

    @property
    def height(self) -> int:
        return len(self.rows)

    @property
    def width(self) -> int:
        return len(self.rows[0]) if self.rows else 0


# ---------------------------------------------------------------------------
# Tokenizer
# ---------------------------------------------------------------------------

_TOKEN_RE = re.compile(
    r"""
    \s*(?:
      (?P<num>(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)
    | (?P<str>"(?:""|[^"])*")
    | (?P<err>\#(?:REF!|DIV/0!|VALUE!|NAME\?|NUM!|N/A|NULL!))
    | (?P<func>[A-Za-z_][A-Za-z0-9_.]*(?=\s*\())
    | (?P<ref>(?:(?:'(?:[^']|'')+'|[A-Za-z0-9_.\u4e00-\u9fff]+)!)?\$?[A-Za-z]{1,3}\$?[0-9]{1,7})
    | (?P<name>[A-Za-z_][A-Za-z0-9_.]*)
    | (?P<op><=|>=|<>|[+\-*/^&=<>%(),:])
    )
    """,
    re.VERBOSE,
)

_CELL_RE = re.compile(r"^\$?([A-Za-z]{1,3})\$?([0-9]{1,7})$")


def _col_to_index(letters: str) -> int:
    index = 0
    for char in letters.upper():
        index = index * 26 + (ord(char) - 64)
    return index


def _index_to_col(index: int) -> str:
    letters = ""
    while index > 0:
        index, remainder = divmod(index - 1, 26)
        letters = chr(65 + remainder) + letters
    return letters


def _split_ref(token: str) -> tuple[str | None, int, int]:
    sheet: str | None = None
    text = token
    if "!" in text:
        raw_sheet, text = text.rsplit("!", 1)
        if raw_sheet.startswith("'") and raw_sheet.endswith("'"):
            raw_sheet = raw_sheet[1:-1].replace("''", "'")
        sheet = raw_sheet
    match = _CELL_RE.match(text)
    if not match:
        raise ValueError(f"bad cell reference: {token}")
    return sheet, int(match.group(2)), _col_to_index(match.group(1))


def _tokenize(formula: str) -> list[tuple[str, str]]:
    tokens: list[tuple[str, str]] = []
    index = 0
    length = len(formula)
    while index < length:
        if formula[index].isspace():
            index += 1
            continue
        match = _TOKEN_RE.match(formula, index)
        if not match or match.end() == index:
            raise ValueError(f"cannot tokenize at {index}: {formula[index:index + 12]!r}")
        kind = match.lastgroup or ""
        tokens.append((kind, match.group(kind)))
        index = match.end()
    return tokens


# ---------------------------------------------------------------------------
# Parser (recursive descent producing tuple nodes)
# ---------------------------------------------------------------------------


class _Parser:
    def __init__(self, tokens: list[tuple[str, str]]):
        self.tokens = tokens
        self.position = 0

    def peek(self) -> tuple[str, str] | None:
        return self.tokens[self.position] if self.position < len(self.tokens) else None

    def next(self) -> tuple[str, str]:
        token = self.tokens[self.position]
        self.position += 1
        return token

    def expect_op(self, value: str) -> None:
        token = self.next()
        if token != ("op", value):
            raise ValueError(f"expected {value!r}, got {token!r}")

    def parse(self):
        node = self.comparison()
        if self.peek() is not None:
            raise ValueError(f"unexpected trailing token: {self.peek()!r}")
        return node

    def comparison(self):
        node = self.concat()
        while True:
            token = self.peek()
            if token and token[0] == "op" and token[1] in {"=", "<>", "<", ">", "<=", ">="}:
                self.next()
                node = ("bin", token[1], node, self.concat())
            else:
                return node

    def concat(self):
        node = self.additive()
        while True:
            token = self.peek()
            if token == ("op", "&"):
                self.next()
                node = ("bin", "&", node, self.additive())
            else:
                return node

    def additive(self):
        node = self.multiplicative()
        while True:
            token = self.peek()
            if token and token[0] == "op" and token[1] in {"+", "-"}:
                self.next()
                node = ("bin", token[1], node, self.multiplicative())
            else:
                return node

    def multiplicative(self):
        node = self.power()
        while True:
            token = self.peek()
            if token and token[0] == "op" and token[1] in {"*", "/"}:
                self.next()
                node = ("bin", token[1], node, self.power())
            else:
                return node

    def power(self):
        node = self.unary()
        while True:
            token = self.peek()
            if token == ("op", "^"):
                self.next()
                node = ("bin", "^", node, self.unary())
            else:
                return node

    def unary(self):
        token = self.peek()
        if token and token[0] == "op" and token[1] in {"+", "-"}:
            self.next()
            return ("un", token[1], self.unary())
        return self.postfix()

    def postfix(self):
        node = self.primary()
        while True:
            token = self.peek()
            if token == ("op", "%"):
                self.next()
                node = ("pct", node)
            else:
                return node

    def primary(self):
        token = self.next()
        kind, value = token
        if kind == "num":
            return ("num", float(value))
        if kind == "str":
            return ("str", value[1:-1].replace('""', '"'))
        if kind == "err":
            return ("err", value)
        if kind == "func":
            self.expect_op("(")
            args: list[Any] = []
            if self.peek() != ("op", ")"):
                while True:
                    args.append(self.comparison())
                    token = self.peek()
                    if token == ("op", ","):
                        self.next()
                        continue
                    break
            self.expect_op(")")
            return ("func", value.upper(), args)
        if kind == "ref":
            if self.peek() == ("op", ":"):
                self.next()
                second = self.next()
                if second[0] != "ref":
                    raise ValueError(f"bad range end: {second!r}")
                return ("range", value, second[1])
            return ("ref", value)
        if kind == "name":
            upper = value.upper()
            if upper in {"TRUE", "FALSE"}:
                return ("bool", upper == "TRUE")
            return ("err", "#NAME?")
        if kind == "op" and value == "(":
            node = self.comparison()
            self.expect_op(")")
            return node
        raise ValueError(f"unexpected token: {token!r}")


# ---------------------------------------------------------------------------
# Value helpers
# ---------------------------------------------------------------------------


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _to_number(value: Any) -> Any:
    if isinstance(value, Err):
        return value
    if value is None:
        return 0.0
    if isinstance(value, bool):
        return 1.0 if value else 0.0
    if _is_number(value):
        return float(value)
    if isinstance(value, _dt.datetime):
        return (value - _EXCEL_EPOCH).total_seconds() / 86400.0
    if isinstance(value, _dt.date):
        return float((_dt.datetime(value.year, value.month, value.day) - _EXCEL_EPOCH).days)
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return 0.0
        try:
            return float(text)
        except ValueError:
            return VALUE
    return VALUE


def _to_text(value: Any) -> Any:
    if isinstance(value, Err):
        return value
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if _is_number(value):
        number = float(value)
        if number == int(number) and abs(number) < 1e15:
            return str(int(number))
        return repr(round(number, 10)).rstrip("0").rstrip(".")
    if isinstance(value, _dt.datetime):
        return value.strftime("%Y-%m-%d %H:%M:%S")
    return str(value)


def _to_bool(value: Any) -> Any:
    if isinstance(value, Err):
        return value
    if value is None:
        return False
    if isinstance(value, bool):
        return value
    if _is_number(value):
        return float(value) != 0
    if isinstance(value, str):
        upper = value.strip().upper()
        if upper == "TRUE":
            return True
        if upper == "FALSE":
            return False
        return VALUE
    return VALUE


def _iter_numbers(args: Iterable[Any]) -> Any:
    """Yield numeric values, mirroring Excel's range/scalar handling."""

    for arg in args:
        if isinstance(arg, Range):
            for value in arg.flat():
                if isinstance(value, Err):
                    return value
                if _is_number(value):
                    yield float(value)
                elif isinstance(value, _dt.datetime):
                    yield (value - _EXCEL_EPOCH).total_seconds() / 86400.0
        elif isinstance(arg, Err):
            return arg
        elif arg is None:
            continue
        else:
            number = _to_number(arg)
            if isinstance(number, Err):
                return number
            yield number


def _collect_numbers(args: list[Any]) -> Any:
    numbers: list[float] = []
    for item in _iter_numbers(args):
        if isinstance(item, Err):
            return item
        numbers.append(item)
    return numbers


def _compare(left: Any, right: Any) -> Any:
    if isinstance(left, Err):
        return left
    if isinstance(right, Err):
        return right
    if left is None and right is None:
        return 0
    if _is_number(left) or isinstance(left, _dt.datetime):
        left_number = _to_number(left)
    else:
        left_number = None
    if _is_number(right) or isinstance(right, _dt.datetime):
        right_number = _to_number(right)
    else:
        right_number = None
    if left_number is not None and right_number is not None:
        if isinstance(left_number, Err) or isinstance(right_number, Err):
            return VALUE
        return (left_number > right_number) - (left_number < right_number)
    left_text = _to_text(left)
    right_text = _to_text(right)
    if isinstance(left_text, Err) or isinstance(right_text, Err):
        return VALUE
    left_text = left_text.lower()
    right_text = right_text.lower()
    return (left_text > right_text) - (left_text < right_text)


def _matches_criterion(value: Any, criterion: Any) -> bool:
    if isinstance(criterion, Err) or isinstance(value, Err):
        return False
    if isinstance(criterion, str):
        text = criterion.strip()
        operator = "="
        for candidate in ("<=", ">=", "<>", "<", ">", "="):
            if text.startswith(candidate):
                operator = candidate
                text = text[len(candidate) :].strip()
                break
        if operator in {"<", ">", "<=", ">=", "<>"} or text == "":
            target: Any = text
            try:
                target = float(text)
            except ValueError:
                pass
            if operator == "<>":
                return not _matches_criterion(value, text)
            if value is None:
                return False
            if _is_number(value) and _is_number(target):
                left, right = float(value), float(target)
            else:
                left, right = _to_text(value).lower(), _to_text(target).lower()
            if operator == "<":
                return left < right
            if operator == ">":
                return left > right
            if operator == "<=":
                return left <= right
            if operator == ">=":
                return left >= right
            return left == right
        # Plain equality, with Excel wildcards for text.
        if _is_number(value):
            try:
                return float(value) == float(text)
            except ValueError:
                return False
        if value is None:
            return text == ""
        pattern = _wildcard_to_regex(text)
        return bool(re.fullmatch(pattern, _to_text(value), re.IGNORECASE))

    if _is_number(criterion):
        return _is_number(value) and float(value) == float(criterion)
    if isinstance(criterion, bool):
        return isinstance(value, bool) and value == criterion
    if criterion is None:
        return value is None
    return _to_text(value).lower() == _to_text(criterion).lower()


def _wildcard_to_regex(text: str) -> str:
    parts: list[str] = []
    index = 0
    while index < len(text):
        char = text[index]
        if char == "~" and index + 1 < len(text):
            parts.append(re.escape(text[index + 1]))
            index += 2
            continue
        if char == "*":
            parts.append(".*")
        elif char == "?":
            parts.append(".")
        else:
            parts.append(re.escape(char))
        index += 1
    return "".join(parts)


def _round_half_up(value: float, digits: int) -> float:
    factor = 10.0**digits
    scaled = value * factor
    rounded = math.floor(abs(scaled) + 0.5) * (1 if scaled >= 0 else -1)
    return rounded / factor if factor else rounded


# ---------------------------------------------------------------------------
# Function implementations
# ---------------------------------------------------------------------------


def _fn_sum(args: list[Any]) -> Any:
    numbers = _collect_numbers(args)
    if isinstance(numbers, Err):
        return numbers
    return float(sum(numbers))


def _fn_average(args: list[Any]) -> Any:
    numbers = _collect_numbers(args)
    if isinstance(numbers, Err):
        return numbers
    if not numbers:
        return DIV0
    return float(sum(numbers)) / len(numbers)


def _fn_max(args: list[Any]) -> Any:
    numbers = _collect_numbers(args)
    if isinstance(numbers, Err):
        return numbers
    return max(numbers) if numbers else 0.0


def _fn_min(args: list[Any]) -> Any:
    numbers = _collect_numbers(args)
    if isinstance(numbers, Err):
        return numbers
    return min(numbers) if numbers else 0.0


def _fn_median(args: list[Any]) -> Any:
    numbers = _collect_numbers(args)
    if isinstance(numbers, Err):
        return numbers
    if not numbers:
        return NUM
    ordered = sorted(numbers)
    middle = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[middle]
    return (ordered[middle - 1] + ordered[middle]) / 2


def _fn_count(args: list[Any]) -> Any:
    total = 0
    for arg in args:
        if isinstance(arg, Range):
            total += sum(1 for value in arg.flat() if _is_number(value) or isinstance(value, _dt.datetime))
        elif _is_number(arg) or isinstance(arg, _dt.datetime):
            total += 1
    return float(total)


def _fn_counta(args: list[Any]) -> Any:
    total = 0
    for arg in args:
        if isinstance(arg, Range):
            total += sum(1 for value in arg.flat() if value is not None and value != "")
        elif arg is not None and arg != "":
            total += 1
    return float(total)


def _fn_countblank(args: list[Any]) -> Any:
    total = 0
    for arg in args:
        if isinstance(arg, Range):
            total += sum(1 for value in arg.flat() if value is None or value == "")
        elif arg is None or arg == "":
            total += 1
    return float(total)


def _fn_countif(args: list[Any]) -> Any:
    if len(args) < 2:
        return VALUE
    source, criterion = args[0], args[1]
    values = source.flat() if isinstance(source, Range) else [source]
    return float(sum(1 for value in values if _matches_criterion(value, criterion)))


def _fn_sumif(args: list[Any]) -> Any:
    if len(args) < 2:
        return VALUE
    source, criterion = args[0], args[1]
    target = args[2] if len(args) > 2 else source
    source_values = source.flat() if isinstance(source, Range) else [source]
    target_values = target.flat() if isinstance(target, Range) else [target]
    total = 0.0
    for index, value in enumerate(source_values):
        if not _matches_criterion(value, criterion):
            continue
        if index >= len(target_values):
            break
        candidate = target_values[index]
        if _is_number(candidate):
            total += float(candidate)
    return total


def _fn_averageif(args: list[Any]) -> Any:
    if len(args) < 2:
        return VALUE
    source, criterion = args[0], args[1]
    target = args[2] if len(args) > 2 else source
    source_values = source.flat() if isinstance(source, Range) else [source]
    target_values = target.flat() if isinstance(target, Range) else [target]
    picked: list[float] = []
    for index, value in enumerate(source_values):
        if not _matches_criterion(value, criterion):
            continue
        if index >= len(target_values):
            break
        candidate = target_values[index]
        if _is_number(candidate):
            picked.append(float(candidate))
    if not picked:
        return DIV0
    return sum(picked) / len(picked)


def _fn_sumproduct(args: list[Any]) -> Any:
    arrays = [arg.flat() if isinstance(arg, Range) else [arg] for arg in args]
    if not arrays:
        return VALUE
    length = max(len(array) for array in arrays)
    total = 0.0
    for index in range(length):
        product = 1.0
        for array in arrays:
            value = array[index] if index < len(array) else None
            if isinstance(value, Err):
                return value
            product *= float(value) if _is_number(value) else 0.0
        total += product
    return total


def _fn_product(args: list[Any]) -> Any:
    numbers = _collect_numbers(args)
    if isinstance(numbers, Err):
        return numbers
    result = 1.0
    for number in numbers:
        result *= number
    return result if numbers else 0.0


def _fn_abs(args: list[Any]) -> Any:
    number = _to_number(args[0] if args else None)
    return number if isinstance(number, Err) else abs(number)


def _fn_round(args: list[Any]) -> Any:
    number = _to_number(args[0] if args else None)
    digits = _to_number(args[1] if len(args) > 1 else 0)
    if isinstance(number, Err) or isinstance(digits, Err):
        return number if isinstance(number, Err) else digits
    return _round_half_up(number, int(digits))


def _fn_roundup(args: list[Any]) -> Any:
    number = _to_number(args[0] if args else None)
    digits = _to_number(args[1] if len(args) > 1 else 0)
    if isinstance(number, Err) or isinstance(digits, Err):
        return number if isinstance(number, Err) else digits
    factor = 10.0 ** int(digits)
    scaled = number * factor
    return (math.ceil(scaled) if scaled >= 0 else math.floor(scaled)) / factor


def _fn_rounddown(args: list[Any]) -> Any:
    number = _to_number(args[0] if args else None)
    digits = _to_number(args[1] if len(args) > 1 else 0)
    if isinstance(number, Err) or isinstance(digits, Err):
        return number if isinstance(number, Err) else digits
    factor = 10.0 ** int(digits)
    scaled = number * factor
    return (math.floor(scaled) if scaled >= 0 else math.ceil(scaled)) / factor


def _fn_int(args: list[Any]) -> Any:
    number = _to_number(args[0] if args else None)
    return number if isinstance(number, Err) else float(math.floor(number))


def _fn_trunc(args: list[Any]) -> Any:
    number = _to_number(args[0] if args else None)
    digits = _to_number(args[1] if len(args) > 1 else 0)
    if isinstance(number, Err) or isinstance(digits, Err):
        return number if isinstance(number, Err) else digits
    factor = 10.0 ** int(digits)
    return math.trunc(number * factor) / factor


def _fn_mod(args: list[Any]) -> Any:
    left = _to_number(args[0] if args else None)
    right = _to_number(args[1] if len(args) > 1 else None)
    if isinstance(left, Err) or isinstance(right, Err):
        return left if isinstance(left, Err) else right
    if right == 0:
        return DIV0
    return left - right * math.floor(left / right)


def _fn_power(args: list[Any]) -> Any:
    base = _to_number(args[0] if args else None)
    exponent = _to_number(args[1] if len(args) > 1 else None)
    if isinstance(base, Err) or isinstance(exponent, Err):
        return base if isinstance(base, Err) else exponent
    try:
        result = base**exponent
    except (OverflowError, ValueError, ZeroDivisionError):
        return NUM
    return result if isinstance(result, complex) is False else NUM


def _fn_sqrt(args: list[Any]) -> Any:
    number = _to_number(args[0] if args else None)
    if isinstance(number, Err):
        return number
    if number < 0:
        return NUM
    return math.sqrt(number)


def _fn_large(args: list[Any]) -> Any:
    numbers = _collect_numbers(args[:1])
    if isinstance(numbers, Err):
        return numbers
    index = _to_number(args[1] if len(args) > 1 else 1)
    if isinstance(index, Err):
        return index
    position = int(index)
    if not numbers or position < 1 or position > len(numbers):
        return NUM
    return sorted(numbers, reverse=True)[position - 1]


def _fn_small(args: list[Any]) -> Any:
    numbers = _collect_numbers(args[:1])
    if isinstance(numbers, Err):
        return numbers
    index = _to_number(args[1] if len(args) > 1 else 1)
    if isinstance(index, Err):
        return index
    position = int(index)
    if not numbers or position < 1 or position > len(numbers):
        return NUM
    return sorted(numbers)[position - 1]


def _fn_and(args: list[Any]) -> Any:
    values = [value for arg in args for value in (arg.flat() if isinstance(arg, Range) else [arg])]
    seen = False
    for value in values:
        if value is None:
            continue
        flag = _to_bool(value)
        if isinstance(flag, Err):
            return flag
        seen = True
        if not flag:
            return False
    return True if seen else VALUE


def _fn_or(args: list[Any]) -> Any:
    values = [value for arg in args for value in (arg.flat() if isinstance(arg, Range) else [arg])]
    seen = False
    for value in values:
        if value is None:
            continue
        flag = _to_bool(value)
        if isinstance(flag, Err):
            return flag
        seen = True
        if flag:
            return True
    return False if seen else VALUE


def _fn_not(args: list[Any]) -> Any:
    flag = _to_bool(args[0] if args else None)
    return flag if isinstance(flag, Err) else not flag


def _fn_isblank(args: list[Any]) -> Any:
    value = args[0] if args else None
    if isinstance(value, Range):
        value = value.flat()[0] if value.flat() else None
    return value is None or value == ""


def _fn_isnumber(args: list[Any]) -> Any:
    value = args[0] if args else None
    if isinstance(value, Range):
        value = value.flat()[0] if value.flat() else None
    return _is_number(value) or isinstance(value, _dt.datetime)


def _fn_istext(args: list[Any]) -> Any:
    value = args[0] if args else None
    if isinstance(value, Range):
        value = value.flat()[0] if value.flat() else None
    return isinstance(value, str)


def _fn_iserror(args: list[Any]) -> Any:
    value = args[0] if args else None
    if isinstance(value, Range):
        value = value.flat()[0] if value.flat() else None
    return isinstance(value, Err)


def _fn_isna(args: list[Any]) -> Any:
    value = args[0] if args else None
    if isinstance(value, Range):
        value = value.flat()[0] if value.flat() else None
    return isinstance(value, Err) and value.code == "#N/A"


def _fn_len(args: list[Any]) -> Any:
    text = _to_text(args[0] if args else None)
    return text if isinstance(text, Err) else float(len(text))


def _fn_left(args: list[Any]) -> Any:
    text = _to_text(args[0] if args else None)
    count = _to_number(args[1] if len(args) > 1 else 1)
    if isinstance(text, Err) or isinstance(count, Err):
        return text if isinstance(text, Err) else count
    return text[: max(0, int(count))]


def _fn_right(args: list[Any]) -> Any:
    text = _to_text(args[0] if args else None)
    count = _to_number(args[1] if len(args) > 1 else 1)
    if isinstance(text, Err) or isinstance(count, Err):
        return text if isinstance(text, Err) else count
    size = max(0, int(count))
    return text[-size:] if size else ""


def _fn_mid(args: list[Any]) -> Any:
    text = _to_text(args[0] if args else None)
    start = _to_number(args[1] if len(args) > 1 else 1)
    count = _to_number(args[2] if len(args) > 2 else 0)
    if isinstance(text, Err) or isinstance(start, Err) or isinstance(count, Err):
        return text if isinstance(text, Err) else (start if isinstance(start, Err) else count)
    begin = max(1, int(start))
    return text[begin - 1 : begin - 1 + max(0, int(count))]


def _fn_trim(args: list[Any]) -> Any:
    text = _to_text(args[0] if args else None)
    return text if isinstance(text, Err) else " ".join(text.split())


def _fn_upper(args: list[Any]) -> Any:
    text = _to_text(args[0] if args else None)
    return text if isinstance(text, Err) else text.upper()


def _fn_lower(args: list[Any]) -> Any:
    text = _to_text(args[0] if args else None)
    return text if isinstance(text, Err) else text.lower()


def _fn_concat(args: list[Any]) -> Any:
    parts: list[str] = []
    for arg in args:
        values = arg.flat() if isinstance(arg, Range) else [arg]
        for value in values:
            text = _to_text(value)
            if isinstance(text, Err):
                return text
            parts.append(text)
    return "".join(parts)


def _fn_substitute(args: list[Any]) -> Any:
    text = _to_text(args[0] if args else None)
    old = _to_text(args[1] if len(args) > 1 else "")
    new = _to_text(args[2] if len(args) > 2 else "")
    if isinstance(text, Err) or isinstance(old, Err) or isinstance(new, Err):
        return text if isinstance(text, Err) else (old if isinstance(old, Err) else new)
    return text.replace(old, new)


def _fn_rept(args: list[Any]) -> Any:
    text = _to_text(args[0] if args else None)
    count = _to_number(args[1] if len(args) > 1 else 0)
    if isinstance(text, Err) or isinstance(count, Err):
        return text if isinstance(text, Err) else count
    return text * max(0, min(32767, int(count)))


def _fn_value(args: list[Any]) -> Any:
    return _to_number(args[0] if args else None)


def _fn_vlookup(args: list[Any]) -> Any:
    if len(args) < 3:
        return VALUE
    lookup = args[0]
    table = args[1]
    column = _to_number(args[2])
    approximate = _to_bool(args[3]) if len(args) > 3 else True
    if isinstance(column, Err):
        return column
    if isinstance(approximate, Err):
        approximate = True
    if not isinstance(table, Range):
        return VALUE
    index = int(column)
    if index < 1 or index > table.width:
        return REF
    rows = table.rows
    if approximate:
        best: Any = None
        for row in rows:
            comparison = _compare(row[0], lookup)
            if isinstance(comparison, Err):
                continue
            if comparison <= 0:
                best = row
            else:
                break
        if best is None:
            return NA
        return best[index - 1]
    for row in rows:
        if _matches_criterion(row[0], lookup) or _compare(row[0], lookup) == 0:
            return row[index - 1]
    return NA


def _fn_hlookup(args: list[Any]) -> Any:
    if len(args) < 3:
        return VALUE
    lookup = args[0]
    table = args[1]
    row_index = _to_number(args[2])
    if isinstance(row_index, Err):
        return row_index
    if not isinstance(table, Range):
        return VALUE
    index = int(row_index)
    if index < 1 or index > table.height:
        return REF
    header = table.rows[0]
    for column, value in enumerate(header):
        if _matches_criterion(value, lookup) or _compare(value, lookup) == 0:
            return table.rows[index - 1][column]
    return NA


def _fn_index(args: list[Any]) -> Any:
    if len(args) < 2:
        return VALUE
    source = args[0]
    row = _to_number(args[1])
    column = _to_number(args[2]) if len(args) > 2 else 1
    if isinstance(row, Err) or isinstance(column, Err):
        return row if isinstance(row, Err) else column
    if isinstance(source, Range):
        row_index, column_index = int(row), int(column)
        if row_index < 1 or row_index > source.height:
            return REF
        if column_index < 1 or column_index > source.width:
            return REF
        return source.rows[row_index - 1][column_index - 1]
    values = [value for value in (source if isinstance(source, list) else [source])]
    position = int(row)
    if position < 1 or position > len(values):
        return REF
    return values[position - 1]


def _fn_match(args: list[Any]) -> Any:
    if len(args) < 2:
        return VALUE
    lookup = args[0]
    source = args[1]
    values = source.flat() if isinstance(source, Range) else [source]
    for position, value in enumerate(values, start=1):
        if _matches_criterion(value, lookup) or _compare(value, lookup) == 0:
            return float(position)
    return NA


def _fn_date(args: list[Any]) -> Any:
    year = _to_number(args[0] if args else None)
    month = _to_number(args[1] if len(args) > 1 else 1)
    day = _to_number(args[2] if len(args) > 2 else 1)
    for value in (year, month, day):
        if isinstance(value, Err):
            return value
    try:
        base = _dt.datetime(int(year), 1, 1)
    except ValueError:
        return NUM
    moment = base + _dt.timedelta(days=int(month) * 31 - 31 + int(day) - 1)
    return moment


def _fn_year(args: list[Any]) -> Any:
    value = args[0] if args else None
    if isinstance(value, _dt.datetime):
        return float(value.year)
    number = _to_number(value)
    if isinstance(number, Err):
        return number
    return float((_EXCEL_EPOCH + _dt.timedelta(days=number)).year)


def _fn_month(args: list[Any]) -> Any:
    value = args[0] if args else None
    if isinstance(value, _dt.datetime):
        return float(value.month)
    number = _to_number(value)
    if isinstance(number, Err):
        return number
    return float((_EXCEL_EPOCH + _dt.timedelta(days=number)).month)


def _fn_day(args: list[Any]) -> Any:
    value = args[0] if args else None
    if isinstance(value, _dt.datetime):
        return float(value.day)
    number = _to_number(value)
    if isinstance(number, Err):
        return number
    return float((_EXCEL_EPOCH + _dt.timedelta(days=number)).day)


def _fn_today(args: list[Any]) -> Any:
    today = _dt.date.today()
    return _dt.datetime(today.year, today.month, today.day)


def _fn_now(args: list[Any]) -> Any:
    return _dt.datetime.now().replace(microsecond=0)


_FUNCTIONS: dict[str, Callable[[list[Any]], Any]] = {
    "SUM": _fn_sum,
    "AVERAGE": _fn_average,
    "AVG": _fn_average,
    "MAX": _fn_max,
    "MIN": _fn_min,
    "MEDIAN": _fn_median,
    "COUNT": _fn_count,
    "COUNTA": _fn_counta,
    "COUNTBLANK": _fn_countblank,
    "COUNTIF": _fn_countif,
    "SUMIF": _fn_sumif,
    "AVERAGEIF": _fn_averageif,
    "SUMPRODUCT": _fn_sumproduct,
    "PRODUCT": _fn_product,
    "ABS": _fn_abs,
    "ROUND": _fn_round,
    "ROUNDUP": _fn_roundup,
    "ROUNDDOWN": _fn_rounddown,
    "INT": _fn_int,
    "TRUNC": _fn_trunc,
    "MOD": _fn_mod,
    "POWER": _fn_power,
    "SQRT": _fn_sqrt,
    "LARGE": _fn_large,
    "SMALL": _fn_small,
    "AND": _fn_and,
    "OR": _fn_or,
    "NOT": _fn_not,
    "ISBLANK": _fn_isblank,
    "ISNUMBER": _fn_isnumber,
    "ISTEXT": _fn_istext,
    "ISERROR": _fn_iserror,
    "ISNA": _fn_isna,
    "LEN": _fn_len,
    "LEFT": _fn_left,
    "RIGHT": _fn_right,
    "MID": _fn_mid,
    "TRIM": _fn_trim,
    "UPPER": _fn_upper,
    "LOWER": _fn_lower,
    "CONCAT": _fn_concat,
    "CONCATENATE": _fn_concat,
    "SUBSTITUTE": _fn_substitute,
    "REPT": _fn_rept,
    "VALUE": _fn_value,
    "VLOOKUP": _fn_vlookup,
    "HLOOKUP": _fn_hlookup,
    "INDEX": _fn_index,
    "MATCH": _fn_match,
    "DATE": _fn_date,
    "YEAR": _fn_year,
    "MONTH": _fn_month,
    "DAY": _fn_day,
    "TODAY": _fn_today,
    "NOW": _fn_now,
}

# Functions whose arguments must not be evaluated eagerly.
_LAZY_FUNCTIONS = {"IF", "IFS", "IFERROR", "IFNA", "CHOOSE"}


# ---------------------------------------------------------------------------
# Evaluator
# ---------------------------------------------------------------------------


class WorkbookEvaluator:
    """Evaluate formulas against a workbook's cached values and formulas."""

    def __init__(
        self,
        value_getter: Callable[[str, int, int], Any],
        formula_getter: Callable[[str, int, int], str | None],
        sheet_names: Iterable[str],
    ):
        self._value_getter = value_getter
        self._formula_getter = formula_getter
        self._sheets = list(sheet_names)
        self._sheet_lookup = {name.lower(): name for name in self._sheets}
        self._cache: dict[tuple[str, int, int], Any] = {}
        self._in_progress: set[tuple[str, int, int]] = set()

    # -- sheet / cell access -------------------------------------------------

    def _resolve_sheet(self, sheet: str | None, current: str) -> Any:
        if sheet is None:
            return current
        if sheet in self._sheets:
            return sheet
        lowered = sheet.lower()
        if lowered in self._sheet_lookup:
            return self._sheet_lookup[lowered]
        return REF

    def cell(self, sheet: str, row: int, column: int) -> Any:
        key = (sheet, row, column)
        if key in self._cache:
            return self._cache[key]
        if key in self._in_progress:
            return Err("#CYCLE!")
        formula = self._formula_getter(sheet, row, column)
        cached = self._value_getter(sheet, row, column)
        if not (isinstance(formula, str) and formula.startswith("=")):
            self._cache[key] = cached
            return cached
        if cached is not None:
            self._cache[key] = cached
            return cached
        self._in_progress.add(key)
        try:
            result = self.eval_formula(sheet, formula)
        except Exception:  # pragma: no cover - defensive
            result = NAME
        finally:
            self._in_progress.discard(key)
        self._cache[key] = result
        return result

    def range_values(
        self,
        sheet: str,
        start_row: int,
        start_col: int,
        end_row: int,
        end_col: int,
    ) -> Any:
        top, bottom = sorted((start_row, end_row))
        left, right = sorted((start_col, end_col))
        if (bottom - top + 1) * (right - left + 1) > _MAX_RANGE_CELLS:
            return NUM
        rows: list[list[Any]] = []
        for row in range(top, bottom + 1):
            values: list[Any] = []
            for column in range(left, right + 1):
                value = self.cell(sheet, row, column)
                if isinstance(value, Err) and value.code == "#CYCLE!":
                    values.append(Err("#CYCLE!"))
                else:
                    values.append(value)
            rows.append(values)
        return Range(rows)

    # -- expression evaluation ----------------------------------------------

    def eval_formula(self, sheet: str, formula: str) -> Any:
        text = formula.strip()
        if text.startswith("="):
            text = text[1:]
        if not text:
            return VALUE
        node = _Parser(_tokenize(text)).parse()
        return self._eval(node, sheet)

    def _eval(self, node: Any, sheet: str) -> Any:
        kind = node[0]
        if kind == "num":
            return node[1]
        if kind == "str":
            return node[1]
        if kind == "bool":
            return node[1]
        if kind == "err":
            return Err(node[1])
        if kind == "ref":
            return self._eval_ref(node[1], sheet)
        if kind == "range":
            return self._eval_range(node[1], node[2], sheet)
        if kind == "un":
            value = _to_number(self._eval(node[2], sheet))
            if isinstance(value, Err):
                return value
            return -value if node[1] == "-" else value
        if kind == "pct":
            value = _to_number(self._eval(node[1], sheet))
            return value if isinstance(value, Err) else value / 100.0
        if kind == "bin":
            return self._eval_binary(node[1], node[2], node[3], sheet)
        if kind == "func":
            return self._eval_function(node[1], node[2], sheet)
        return VALUE

    def _eval_ref(self, token: str, sheet: str) -> Any:
        try:
            ref_sheet, row, column = _split_ref(token)
        except ValueError:
            return REF
        resolved = self._resolve_sheet(ref_sheet, sheet)
        if isinstance(resolved, Err):
            return resolved
        return self.cell(resolved, row, column)

    def _eval_range(self, start: str, end: str, sheet: str) -> Any:
        try:
            start_sheet, start_row, start_col = _split_ref(start)
            end_sheet, end_row, end_col = _split_ref(end)
        except ValueError:
            return REF
        resolved = self._resolve_sheet(start_sheet or end_sheet, sheet)
        if isinstance(resolved, Err):
            return resolved
        return self.range_values(resolved, start_row, start_col, end_row, end_col)

    def _eval_binary(self, operator: str, left_node: Any, right_node: Any, sheet: str) -> Any:
        left = self._eval(left_node, sheet)
        right = self._eval(right_node, sheet)
        if isinstance(left, Err):
            return left
        if isinstance(right, Err):
            return right
        if operator == "&":
            left_text = _to_text(left)
            right_text = _to_text(right)
            if isinstance(left_text, Err) or isinstance(right_text, Err):
                return VALUE
            return f"{left_text}{right_text}"
        if operator in {"=", "<>", "<", ">", "<=", ">="}:
            comparison = _compare(left, right)
            if isinstance(comparison, Err):
                return comparison
            return {
                "=": comparison == 0,
                "<>": comparison != 0,
                "<": comparison < 0,
                ">": comparison > 0,
                "<=": comparison <= 0,
                ">=": comparison >= 0,
            }[operator]
        left_number = _to_number(left)
        right_number = _to_number(right)
        if isinstance(left_number, Err):
            return left_number
        if isinstance(right_number, Err):
            return right_number
        if operator == "+":
            return left_number + right_number
        if operator == "-":
            return left_number - right_number
        if operator == "*":
            return left_number * right_number
        if operator == "/":
            if right_number == 0:
                return DIV0
            return left_number / right_number
        if operator == "^":
            try:
                return left_number**right_number
            except (OverflowError, ValueError, ZeroDivisionError):
                return NUM
        return VALUE

    def _eval_function(self, name: str, arg_nodes: list[Any], sheet: str) -> Any:
        if name in _LAZY_FUNCTIONS:
            return self._eval_lazy(name, arg_nodes, sheet)
        implementation = _FUNCTIONS.get(name)
        if implementation is None:
            return NAME
        args: list[Any] = []
        for node in arg_nodes:
            value = self._eval(node, sheet)
            if isinstance(value, Err) and name not in {"IFERROR", "IFNA", "ISERROR", "ISNA"}:
                return value
            args.append(value)
        try:
            return implementation(args)
        except (IndexError, TypeError, ValueError, ZeroDivisionError, OverflowError):
            return VALUE

    def _eval_lazy(self, name: str, arg_nodes: list[Any], sheet: str) -> Any:
        if name == "IF":
            if not arg_nodes:
                return VALUE
            condition = _to_bool(self._eval(arg_nodes[0], sheet))
            if isinstance(condition, Err):
                return condition
            if condition:
                return self._eval(arg_nodes[1], sheet) if len(arg_nodes) > 1 else True
            if len(arg_nodes) > 2:
                return self._eval(arg_nodes[2], sheet)
            return False
        if name == "IFS":
            index = 0
            while index + 1 < len(arg_nodes):
                condition = _to_bool(self._eval(arg_nodes[index], sheet))
                if isinstance(condition, Err):
                    return condition
                if condition:
                    return self._eval(arg_nodes[index + 1], sheet)
                index += 2
            return NA
        if name in {"IFERROR", "IFNA"}:
            value = self._eval(arg_nodes[0], sheet) if arg_nodes else VALUE
            fallback = self._eval(arg_nodes[1], sheet) if len(arg_nodes) > 1 else ""
            if isinstance(value, Err):
                if name == "IFNA" and value.code != "#N/A":
                    return value
                return fallback
            return value
        if name == "CHOOSE":
            index = _to_number(self._eval(arg_nodes[0], sheet)) if arg_nodes else VALUE
            if isinstance(index, Err):
                return index
            position = int(index)
            if position < 1 or position >= len(arg_nodes):
                return VALUE
            return self._eval(arg_nodes[position], sheet)
        return NAME


def evaluate_formula(formula: str, values: dict[str, Any] | None = None) -> Any:
    """Convenience helper for tests: evaluate *formula* against ``A1`` values."""

    cells = values or {}

    def value_getter(sheet: str, row: int, column: int) -> Any:
        return cells.get(f"{_index_to_col(column)}{row}")

    def formula_getter(sheet: str, row: int, column: int) -> str | None:
        return None

    evaluator = WorkbookEvaluator(value_getter, formula_getter, ["Sheet1"])
    return evaluator.eval_formula("Sheet1", formula)
