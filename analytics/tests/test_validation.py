from __future__ import annotations

import pandas as pd
import pytest

from app.datasets import validation
from app.errors import APIError


def _issues(raw: bytes):
    parsed = validation.parse_csv_bytes(raw, "t.csv")
    dtypes, cols, issues = validation.profile_frame(parsed)
    return parsed, dtypes, {c["name"]: c for c in cols}, issues


def test_malformed_rows_detected_and_counted():
    raw = b"a,b,c\n1,2,3\n4,5\n6,7,8\n9,10,11,12\n13,14,15\n"
    parsed, _, _, issues = _issues(raw)
    assert len(parsed.frame) == 3
    assert parsed.malformed_count == 2
    assert parsed.malformed_lines == [3, 5]
    mal = [i for i in issues if i["code"] == "malformed_rows"]
    assert len(mal) == 1 and mal[0]["count"] == 2
    assert "3, 5" in mal[0]["message"]


def test_missing_values_counted_on_tiny_csv():
    raw = b"name,age,score\nann,31,1.5\nbob,,2.5\n,40,\ncid,NA,3.5\n"
    _, dtypes, cols, issues = _issues(raw)
    assert cols["name"]["missing"] == 1
    assert cols["age"]["missing"] == 2
    assert cols["score"]["missing"] == 1
    assert cols["age"]["missing_pct"] == 50.0
    assert dtypes["age"] == "integer" and dtypes["score"] == "numeric"
    miss = {i["column"]: i["count"] for i in issues if i["code"] == "missing_values"}
    assert miss == {"name": 1, "age": 2, "score": 1}
    assert cols["score"]["min"] == 1.5 and cols["score"]["max"] == 3.5 and cols["score"]["mean"] == 2.5


def test_type_inference_and_issue_codes():
    rows = ["id,when,flag,amount,color,const,empty"]
    for i in range(12):
        amount = "oops" if i == 3 else str(i * 1.5)
        when = "not a date" if i == 5 else f"2024-01-{i + 1:02d}"
        rows.append(f"{i + 1},{when},{'yes' if i % 2 else 'no'},{amount},{'red' if i % 3 else 'blue'},k,")
    rows.append(rows[-1])  # duplicate row
    raw = ("\n".join(rows) + "\n").encode()
    _, dtypes, cols, issues = _issues(raw)
    assert dtypes["when"] == "datetime"
    assert dtypes["flag"] == "boolean"
    assert dtypes["amount"] == "numeric"
    assert dtypes["color"] == "categorical"
    codes = {(i["code"], i["column"]): i for i in issues}
    assert codes[("mixed_types", "amount")]["count"] == 1
    assert codes[("datetime_parse_failures", "when")]["count"] == 1
    assert ("constant_column", "const") in codes
    assert codes[("empty_column", "empty")]["severity"] == "error"
    assert codes[("duplicate_rows", None)]["count"] == 1
    assert ("possible_id_column", "id") not in codes  # duplicated last row breaks uniqueness


def test_possible_id_column_flagged():
    rows = ["customer_id,value"] + [f"{i},{i % 3}" for i in range(1, 21)]
    _, _, _, issues = _issues(("\n".join(rows) + "\n").encode())
    assert any(i["code"] == "possible_id_column" and i["column"] == "customer_id" for i in issues)


@pytest.mark.parametrize(
    "raw, filename, code",
    [
        (b"\x89PNG\r\n\x1a\n\x00\x00\x00IHDR", "image.png", "unsupported_file_type"),
        (b"a,b\n1,\x00\x002\n", "data.csv", "not_csv"),
        (b"", "data.csv", "empty_file"),
        (b"just_one_column\n1\n2\n", "data.csv", "single_column"),
        (b"1,2,3\n4,5,6\n", "data.csv", "missing_header"),
        (b"a,b\n", "data.csv", "no_data_rows"),
    ],
)
def test_rejections(raw, filename, code):
    with pytest.raises(APIError) as exc:
        validation.parse_csv_bytes(raw, filename)
    assert exc.value.code == code


def test_too_many_columns_rejected():
    header = ",".join(f"c{i}" for i in range(201))
    with pytest.raises(APIError) as exc:
        validation.parse_csv_bytes((header + "\n" + ",".join("1" * 201) + "\n").encode(), "wide.csv")
    assert exc.value.code == "too_many_columns"


def test_latin1_and_semicolon_fallback():
    raw = "ville;population\nMontréal;1700000\nQuébec;540000\n".encode("latin-1")
    parsed, dtypes, _, issues = _issues(raw)
    assert parsed.encoding == "latin-1" and parsed.delimiter == ";"
    assert parsed.frame.iloc[0, 0] == "Montréal"
    assert {"encoding_fallback", "non_comma_delimiter"} <= {i["code"] for i in issues}


def test_day_month_order_is_chosen_per_column():
    """01/02 and 13/02 in one column are both day-first (audit A13)."""
    s = pd.Series(["01/02/2024", "13/02/2024", "28/02/2024"], dtype=object)
    assert validation.numeric_date_order(s) == "dmy"
    out = validation.to_datetime(s)
    assert [d.month for d in out] == [2, 2, 2]
    assert [d.day for d in out] == [1, 13, 28]


def test_ambiguous_dates_are_flagged():
    parsed = validation.parse_csv_bytes(b"when,y\n01/02/2024,1\n03/04/2024,2\n05/06/2024,3\n", "d.csv")
    _, _, issues = validation.profile_frame(parsed)
    assert any(i["code"] == "ambiguous_date_format" for i in issues)


def test_formatted_numbers_are_flagged():
    """'$1,200' and '1,5' would silently become categories (audit A16)."""
    parsed = validation.parse_csv_bytes(("id,price\n" + "\n".join(f'{i},"${i},{200 + i}"' for i in range(1, 30))).encode(), "p.csv")
    _, _, issues = validation.profile_frame(parsed)
    assert any(i["code"] == "formatted_numbers" and i["column"] == "price" for i in issues)
