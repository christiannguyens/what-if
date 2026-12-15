"""CSV parsing, type inference, profiling and issue detection.

Everything here is pure (bytes/DataFrames in, data out) so it can be unit tested
without the API. The raw frame keeps every cell as a stripped string (or NaN for
missing) so the original values are never silently altered; typed views for
modelling are derived from it with the inferred column types.
"""

from __future__ import annotations

import csv
import io
import math
import re
from dataclasses import dataclass, field
from typing import Any, Optional

import numpy as np
import pandas as pd

from .. import config
from ..errors import APIError

NA_TOKENS = {"", "na", "n/a", "nan", "null", "none", "#n/a", "nil"}
TRUE_TOKENS = {"true", "yes", "y", "t"}
FALSE_TOKENS = {"false", "no", "n", "f"}
CANDIDATE_DELIMITERS = [",", ";", "\t", "|"]
ALLOWED_EXTENSIONS = (".csv", ".txt", ".tsv")

DATE_RE = re.compile(
    r"^(\d{4}[-/.]\d{1,2}([-/.]\d{1,2})?([ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?"
    r"|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}([ T]\d{1,2}:\d{2}(:\d{2})?)?)$"
)

# A column is treated as numeric / datetime if at least this share of its
# non-missing values parse; the rest are reported as mixed-type / parse failures.
TYPE_MAJORITY = 0.8


@dataclass
class ParsedCSV:
    frame: pd.DataFrame  # object dtype, stripped strings, NaN for missing
    encoding: str
    delimiter: str
    malformed_count: int = 0
    malformed_lines: list[int] = field(default_factory=list)
    expected_fields: int = 0
    renamed_columns: list[tuple[int, str, str]] = field(default_factory=list)


# --------------------------------------------------------------------------- parsing


def _reject(code: str, message: str, status: int = 400, details: Any = None) -> APIError:
    return APIError(status, code, message, details)


def decode_bytes(raw: bytes) -> tuple[str, str]:
    if b"\x00" in raw[:65536]:
        raise _reject("not_csv", "File contains binary data (NUL bytes); expected a plain-text CSV file.")
    try:
        return raw.decode("utf-8-sig"), "utf-8"
    except UnicodeDecodeError:
        return raw.decode("latin-1"), "latin-1"


def _pick_delimiter(first_line: str) -> str:
    counts = {d: first_line.count(d) for d in CANDIDATE_DELIMITERS}
    best = max(CANDIDATE_DELIMITERS, key=lambda d: counts[d])
    return best if counts[best] > 0 else ","


def _looks_numeric(value: str) -> bool:
    try:
        float(value)
        return True
    except ValueError:
        return False


def parse_csv_bytes(raw: bytes, filename: str = "data.csv") -> ParsedCSV:
    """Parse CSV bytes robustly; raise APIError for files that cannot be accepted."""
    lower = (filename or "").lower()
    if not lower.endswith(ALLOWED_EXTENSIONS):
        raise _reject(
            "unsupported_file_type",
            f"Only CSV files are accepted (.csv, .tsv or .txt); got '{filename}'.",
            status=415,
        )
    if not raw or not raw.strip():
        raise _reject("empty_file", "The uploaded file is empty.")

    text, encoding = decode_bytes(raw)
    first_line = next((ln for ln in text.splitlines() if ln.strip()), "")
    delimiter = _pick_delimiter(first_line)

    reader = csv.reader(io.StringIO(text, newline=""), delimiter=delimiter)
    header: Optional[list[str]] = None
    good_rows: list[list[str]] = []
    malformed_lines: list[int] = []
    malformed_count = 0
    try:
        for row in reader:
            if not row or all(cell.strip() == "" for cell in row) and len(row) <= 1:
                continue  # blank line
            if header is None:
                header = row
                continue
            if len(row) != len(header):
                # Tolerate trailing empty fields produced by spreadsheet exports.
                if len(row) > len(header) and all(c.strip() == "" for c in row[len(header):]):
                    row = row[: len(header)]
                else:
                    malformed_count += 1
                    if len(malformed_lines) < 10:
                        malformed_lines.append(reader.line_num)
                    continue
            good_rows.append(row)
            if len(good_rows) > config.MAX_ROWS:
                raise _reject(
                    "too_many_rows",
                    f"The file has more than {config.MAX_ROWS:,} data rows; please upload a smaller extract.",
                    status=413,
                )
    except csv.Error as exc:
        raise _reject("not_csv", f"The file could not be parsed as CSV: {exc}") from exc

    if header is None:
        raise _reject("empty_file", "The file contains no header row.")
    header = [h.strip() for h in header]
    if len(header) < 2:
        raise _reject(
            "single_column",
            "The file has only one column. A dataset needs at least two columns "
            "(check the delimiter: comma, semicolon, tab and pipe are supported).",
        )
    if len(header) > config.MAX_COLUMNS:
        raise _reject(
            "too_many_columns",
            f"The file has {len(header)} columns; at most {config.MAX_COLUMNS} are supported.",
            status=413,
        )
    non_empty_header = [h for h in header if h]
    if non_empty_header and all(_looks_numeric(h) for h in non_empty_header):
        raise _reject(
            "missing_header",
            "The first row looks like data (all numeric). Add a header row with column names.",
        )
    if not good_rows:
        raise _reject("no_data_rows", "The file has a header but no well-formed data rows.")

    # Fill blank names and de-duplicate names deterministically.
    renamed: list[tuple[int, str, str]] = []
    seen: dict[str, int] = {}
    final_names: list[str] = []
    for i, name in enumerate(header):
        new = name or f"column_{i + 1}"
        if new in seen:
            seen[new] += 1
            candidate = f"{new}_{seen[new]}"
            while candidate in seen:
                seen[new] += 1
                candidate = f"{new}_{seen[new]}"
            new = candidate
        seen.setdefault(new, 1)
        if new != name:
            renamed.append((i + 1, name, new))
        final_names.append(new)

    frame = pd.DataFrame(good_rows, columns=final_names, dtype=object)
    for col in frame.columns:
        stripped = frame[col].map(str.strip, na_action="ignore")
        is_na = stripped.isna() | stripped.str.lower().isin(NA_TOKENS)
        frame[col] = stripped.where(~is_na, np.nan).astype(object)
    return ParsedCSV(
        frame=frame,
        encoding=encoding,
        delimiter=delimiter,
        malformed_count=malformed_count,
        malformed_lines=malformed_lines,
        expected_fields=len(header),
        renamed_columns=renamed,
    )


def _clean_cell(value: Any) -> Any:
    if value is None:
        return np.nan
    if isinstance(value, float) and math.isnan(value):
        return np.nan
    s = str(value).strip()
    if s.lower() in NA_TOKENS:
        return np.nan
    return s


# --------------------------------------------------------------------------- type inference


def to_numeric(series: pd.Series) -> pd.Series:
    """Parse a raw (object) series as float; unparseable values become NaN."""
    out = pd.to_numeric(series.astype(object), errors="coerce")
    out = out.astype("float64")
    return out.where(np.isfinite(out), np.nan)


def to_boolean(series: pd.Series) -> pd.Series:
    def conv(v: Any) -> float:
        if not isinstance(v, str):
            if v is None or (isinstance(v, float) and math.isnan(v)):
                return np.nan
            v = str(v)
        s = v.strip().lower()
        if s in TRUE_TOKENS:
            return 1.0
        if s in FALSE_TOKENS:
            return 0.0
        try:
            f = float(s)
        except ValueError:
            return np.nan
        return f if f in (0.0, 1.0) else np.nan

    return series.astype(object).map(conv).astype("float64")


_NUMERIC_DATE = re.compile(r"^\s*(\d{1,2})([/.\-])(\d{1,2})\2(\d{2}|\d{4})(?:[ T].*)?\s*$")


def numeric_date_order(series: pd.Series) -> Optional[str]:
    """For dates written like 01/02/2024: "dmy", "mdy", "ambiguous" (no value
    has a part above 12) or "conflict" (both orders occur). None when the
    column does not use this style. One order is chosen per column, never per row."""
    values = series.dropna().astype(str)
    if len(values) == 0:
        return None
    parts = values.str.extract(_NUMERIC_DATE)
    hit = parts[0].notna()
    if hit.mean() < TYPE_MAJORITY:
        return None
    first = parts.loc[hit, 0].astype(int)
    second = parts.loc[hit, 2].astype(int)
    day_first = bool((first > 12).any())
    month_first = bool((second > 12).any())
    if day_first and month_first:
        return "conflict"
    if day_first:
        return "dmy"
    if month_first:
        return "mdy"
    return "ambiguous"


def to_datetime(series: pd.Series) -> pd.Series:
    s = series.astype(object)
    order = numeric_date_order(s)
    if order in ("dmy", "mdy", "ambiguous"):
        # Same order for every row. Ambiguous columns use month-first (pandas'
        # default) and are flagged when the dataset is profiled.
        out = pd.to_datetime(s, errors="coerce", format="mixed", dayfirst=order == "dmy")
        # format="mixed" may still swap day and month on a row where the chosen
        # order is impossible; reject those instead of guessing.
        parts = s.astype(str).str.extract(_NUMERIC_DATE)
        ok = parts[0].notna()
        if ok.any():
            a = pd.to_numeric(parts[0], errors="coerce")
            b = pd.to_numeric(parts[2], errors="coerce")
            month = b if order == "dmy" else a
            out = out.where(~ok | (month <= 12))
    else:
        out = pd.to_datetime(s, errors="coerce", format="mixed")
    try:
        if getattr(out.dt, "tz", None) is not None:
            out = out.dt.tz_convert("UTC").dt.tz_localize(None)
    except (AttributeError, TypeError):
        pass
    return out


_FORMATTED_NUMBER = re.compile(
    r"^[-+(]?\s*[$€£¥]?\s*-?\d{1,3}(?:[,.\u00a0' ]\d{3})*(?:[.,]\d+)?\s*[$€£¥%]?\)?$|^[-+]?\d+,\d+$"
)


def infer_column_type(raw: pd.Series) -> tuple[str, dict[str, int]]:
    """Return (dtype, counters) where counters hold mixed-type / parse-failure counts."""
    values = raw.dropna()
    n = len(values)
    counters = {"non_numeric": 0, "datetime_failures": 0}
    if n == 0:
        return "text", counters

    lowered = values.astype(str).str.lower()
    if lowered.isin(TRUE_TOKENS | FALSE_TOKENS).all():
        return "boolean", counters

    numeric = to_numeric(values)
    n_num = int(numeric.notna().sum())
    if n_num == n or (n_num / n >= TYPE_MAJORITY and n_num >= 2):
        counters["non_numeric"] = n - n_num
        nums = numeric.dropna()
        uniq = set(np.unique(nums.to_numpy()))
        if uniq <= {0.0, 1.0} and len(uniq) == 2 and counters["non_numeric"] == 0:
            return "boolean", counters
        if np.all(np.equal(np.mod(nums.to_numpy(), 1), 0)):
            return "integer", counters
        return "numeric", counters

    pattern_hits = int(values.astype(str).str.match(DATE_RE).sum())
    if pattern_hits / n >= TYPE_MAJORITY:
        parsed = to_datetime(values)
        n_ok = int(parsed.notna().sum())
        if n_ok / n >= TYPE_MAJORITY:
            counters["datetime_failures"] = n - n_ok
            return "datetime", counters

    n_unique = values.nunique()
    if n_unique <= 50 and (n_unique / n <= 0.5 or n_unique <= 10 and n < 20):
        return "categorical", counters
    return "text", counters


def typed_frame(raw: pd.DataFrame, dtypes: dict[str, str]) -> pd.DataFrame:
    """Convert raw string columns to modelling types.

    numeric/integer/boolean -> float64, datetime -> datetime64, others -> object str.
    """
    out = {}
    for col in raw.columns:
        kind = dtypes.get(col, "text")
        if kind in ("numeric", "integer"):
            out[col] = to_numeric(raw[col])
        elif kind == "boolean":
            out[col] = to_boolean(raw[col])
        elif kind == "datetime":
            out[col] = to_datetime(raw[col])
        else:
            out[col] = raw[col].astype(object)
    return pd.DataFrame(out, index=raw.index)


def normalize_label(value: Any) -> Optional[str]:
    """Canonical string form of a class label ("1.0" -> "1", " yes " -> "yes")."""
    if value is None:
        return None
    if isinstance(value, float):
        if math.isnan(value):
            return None
        return str(int(value)) if value.is_integer() else repr(value)
    if isinstance(value, (bool, np.bool_)):
        return "1" if value else "0"
    if isinstance(value, (int, np.integer)):
        return str(int(value))
    s = str(value).strip()
    if s.lower() in NA_TOKENS:
        return None
    try:
        f = float(s)
    except ValueError:
        return s
    if math.isfinite(f) and f.is_integer():
        return str(int(f))
    return s


# --------------------------------------------------------------------------- profiling


def _num_or_none(x: Any) -> Optional[float]:
    try:
        f = float(x)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def _is_possible_id(name: str, raw: pd.Series, dtype: str, typed: pd.Series, n_rows: int) -> bool:
    if n_rows < 10 or raw.isna().any() or raw.nunique() != n_rows:
        return False
    lname = name.lower()
    named_like_id = lname == "id" or lname.endswith("_id") or lname.endswith(" id") or lname.endswith("uuid")
    if dtype in ("text", "categorical"):
        return True
    if dtype == "integer":
        if named_like_id:
            return True
        arr = typed.to_numpy()
        diffs = np.diff(arr)
        return bool(len(diffs) and (np.all(diffs == 1) or np.all(diffs == -1)))
    return False


def profile_frame(parsed: ParsedCSV) -> tuple[dict[str, str], list[dict], list[dict]]:
    """Return (dtypes, column profiles, issues) for a parsed CSV."""
    raw = parsed.frame
    n_rows = len(raw)
    dtypes: dict[str, str] = {}
    columns: list[dict] = []
    issues: list[dict] = []

    if parsed.encoding != "utf-8":
        issues.append(
            {
                "severity": "info",
                "column": None,
                "code": "encoding_fallback",
                "message": f"File is not valid UTF-8; decoded as {parsed.encoding}. Check accented characters.",
                "count": None,
            }
        )
    if parsed.delimiter != ",":
        issues.append(
            {
                "severity": "info",
                "column": None,
                "code": "non_comma_delimiter",
                "message": f"Detected delimiter {parsed.delimiter!r} instead of a comma.",
                "count": None,
            }
        )
    for position, old, new in parsed.renamed_columns:
        issues.append(
            {
                "severity": "warning",
                "column": new,
                "code": "renamed_column",
                "message": f"Column {position} header {old!r} was blank or duplicated; renamed to {new!r}.",
                "count": None,
            }
        )
    if parsed.malformed_count:
        lines = ", ".join(str(x) for x in parsed.malformed_lines)
        issues.append(
            {
                "severity": "warning",
                "column": None,
                "code": "malformed_rows",
                "message": (
                    f"{parsed.malformed_count} row(s) had a different number of fields than the header "
                    f"(expected {parsed.expected_fields}) and were excluded. First affected line(s): {lines}."
                ),
                "count": parsed.malformed_count,
            }
        )

    for col in raw.columns:
        series = raw[col]
        dtype, counters = infer_column_type(series)
        dtypes[col] = dtype
        missing = int(series.isna().sum())
        non_null = series.dropna()
        unique = int(non_null.nunique())
        profile: dict[str, Any] = {
            "name": col,
            "dtype": dtype,
            "missing": missing,
            "missing_pct": round(100.0 * missing / n_rows, 2) if n_rows else 0.0,
            "unique": unique,
            "example": str(non_null.iloc[0]) if len(non_null) else None,
            "min": None,
            "max": None,
            "mean": None,
        }
        typed = None
        if dtype in ("numeric", "integer", "boolean"):
            typed = to_numeric(series) if dtype != "boolean" else to_boolean(series)
            valid = typed.dropna()
            if len(valid):
                profile["min"] = _num_or_none(valid.min())
                profile["max"] = _num_or_none(valid.max())
                profile["mean"] = _num_or_none(round(float(valid.mean()), 6))
        columns.append(profile)

        if dtype == "datetime":
            order = numeric_date_order(series)
            if order == "ambiguous":
                issues.append(
                    {
                        "severity": "warning",
                        "column": col,
                        "code": "ambiguous_date_format",
                        "message": f"Dates in '{col}' could be day/month or month/day (no part is above 12); "
                        "read as month/day. Use YYYY-MM-DD to be unambiguous.",
                        "count": None,
                    }
                )
            elif order == "conflict":
                issues.append(
                    {
                        "severity": "warning",
                        "column": col,
                        "code": "ambiguous_date_format",
                        "message": f"Dates in '{col}' mix day/month and month/day order; values that do not fit "
                        "the majority order were treated as missing.",
                        "count": None,
                    }
                )
        if dtype in ("categorical", "text"):
            formatted = non_null.astype(str).str.strip().str.match(_FORMATTED_NUMBER)
            if len(non_null) and formatted.mean() >= TYPE_MAJORITY:
                issues.append(
                    {
                        "severity": "warning",
                        "column": col,
                        "code": "formatted_numbers",
                        "message": f"'{col}' looks like numbers written with currency symbols, thousands separators "
                        "or decimal commas (e.g. '$1,200' or '1,5'), so it is treated as categories. Remove the "
                        "formatting to use it as a number.",
                        "count": int(formatted.sum()),
                    }
                )

        if missing == n_rows:
            issues.append(
                {
                    "severity": "error",
                    "column": col,
                    "code": "empty_column",
                    "message": f"Column '{col}' is completely empty and cannot be used for modelling.",
                    "count": missing,
                }
            )
            continue
        if missing:
            issues.append(
                {
                    "severity": "warning",
                    "column": col,
                    "code": "missing_values",
                    "message": f"Column '{col}' has {missing} missing value(s) ({profile['missing_pct']}%).",
                    "count": missing,
                }
            )
        if counters["non_numeric"]:
            issues.append(
                {
                    "severity": "warning",
                    "column": col,
                    "code": "mixed_types",
                    "message": (
                        f"Column '{col}' is mostly numeric but has {counters['non_numeric']} non-numeric "
                        "value(s); they are treated as missing during modelling."
                    ),
                    "count": counters["non_numeric"],
                }
            )
        if counters["datetime_failures"]:
            issues.append(
                {
                    "severity": "warning",
                    "column": col,
                    "code": "datetime_parse_failures",
                    "message": (
                        f"Column '{col}' looks like dates but {counters['datetime_failures']} value(s) "
                        "could not be parsed; they are treated as missing."
                    ),
                    "count": counters["datetime_failures"],
                }
            )
        if unique == 1 and n_rows > 1:
            issues.append(
                {
                    "severity": "warning",
                    "column": col,
                    "code": "constant_column",
                    "message": f"Column '{col}' has a single distinct value and carries no information.",
                    "count": None,
                }
            )
        if typed is None and dtype == "integer":
            typed = to_numeric(series)
        if _is_possible_id(col, series, dtype, typed if typed is not None else series, n_rows):
            issues.append(
                {
                    "severity": "info",
                    "column": col,
                    "code": "possible_id_column",
                    "message": (
                        f"Column '{col}' has a unique value in every row and may be an identifier; "
                        "identifiers should usually not be used as model features."
                    ),
                    "count": None,
                }
            )

    dup = int(raw.duplicated().sum())
    if dup:
        issues.append(
            {
                "severity": "warning",
                "column": None,
                "code": "duplicate_rows",
                "message": f"{dup} row(s) are exact duplicates of an earlier row.",
                "count": dup,
            }
        )
    return dtypes, columns, issues


def preview_rows(raw: pd.DataFrame, dtypes: dict[str, str], limit: int) -> list[dict[str, Any]]:
    head = raw.head(limit)
    rows: list[dict[str, Any]] = []
    for _, record in head.iterrows():
        out: dict[str, Any] = {}
        for col, value in record.items():
            if not isinstance(value, str):
                out[col] = None
                continue
            kind = dtypes.get(col)
            if kind in ("numeric", "integer", "boolean"):
                try:
                    f = float(value)
                    if math.isfinite(f):
                        out[col] = int(f) if (kind != "numeric" and f.is_integer()) else f
                        continue
                except ValueError:
                    pass
            out[col] = value
        rows.append(out)
    return rows
