"""Daily snapshots of public regulatory data sets for the hosted BioCatalystFeed MCP endpoint (bcf-mcp worker).

The worker runs on Cloudflare's free plan (10 ms CPU per request), too little to parse FDA's ~0.8 MB of REMS CSV files,
Health Canada's ~0.3 MB SUR workbook, or the ~49 MB Notice of Compliance tables on demand, so this job parses them with
the published biocatalystfeed package (remswatch / hcsurwatch / hcwatch, the same code the self-hosted CLI and MCP use)
and commits compact JSON under data/hosted/. A file is rewritten only when its records change, so most days make no commit.

Sources (free to republish with attribution):
  * FDA REMS@FDA data files, U.S. government work, public domain.
  * Health Canada Drug and Health Product Submissions Under Review lists; contains information licensed under the
    Open Government Licence - Canada.
  * Health Canada Notice of Compliance Database; contains information licensed under the Open Government Licence - Canada.
Informational only; not medical or investment advice."""
from __future__ import annotations
import json, os, sys, tempfile
from datetime import date, datetime, timedelta, timezone

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "hosted")
HC_NOC_YEARS = 5
HC_NOC_CODES = ("NDS", "SNDS", "ANDS", "SANDS")
HC_NOC_FIELDS = (
    "date", "submission", "administrative", "product_type", "new_active_substance", "with_conditions", "priority",
    "manufacturer", "ingredients", "brand_names", "reason", "url", "source",
)
# Health Canada currently publishes full submission labels; older API responses truncated them to 20 characters.
HC_NOC_SUBMISSIONS = {
    "New Drug Submission": "NDS",
    "New Drug Submission (NDS)": "NDS",
    "Supplement to a New": "SNDS",
    "Supplement to a New Drug Submission (SNDS)": "SNDS",
    "Abbreviated New Drug": "ANDS",
    "Abbreviated New Drug Submission (ANDS)": "ANDS",
    "Supplement to an Abb": "SANDS",
    "Supplement to an Abbreviated New Drug Submission (SANDS)": "SANDS",
    "NDS": "NDS", "SNDS": "SNDS", "ANDS": "ANDS", "SANDS": "SANDS",
}
HC_NOC_SUBMISSIONS_UPPER = {k.upper(): v for k, v in HC_NOC_SUBMISSIONS.items()}
HC_NOC_CAVEAT = "Hosted snapshot of recent Notices of Compliance. Full history is in the local package."


def write_if_changed(name: str, meta: dict, records: list[dict]) -> bool:
    path = os.path.join(OUT, name)
    try:
        with open(path) as f: old = json.load(f).get("records")
    except (OSError, ValueError): old = None
    if old == records:
        print(f"{name}: unchanged ({len(records)} records)"); return False
    doc = {**meta, "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "count": len(records), "records": records}
    os.makedirs(OUT, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=OUT)
    with os.fdopen(fd, "w") as f: json.dump(doc, f, separators=(",", ":"), ensure_ascii=False)
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)
    print(f"{name}: wrote {len(records)} records"); return True


def rems() -> None:
    from remswatch.core import CAVEAT, SOURCE, RemsClient, records
    rows = records(RemsClient(cache_dir=tempfile.mkdtemp()).tables())
    if len(rows) < 100: raise RuntimeError(f"REMS: only {len(rows)} programs parsed; refusing to overwrite the snapshot")
    for r in rows: r.pop("source", None)
    write_if_changed("rems.json", {"dataset": "fda-rems", "source": SOURCE, "caveat": CAVEAT}, rows)


def hcsur() -> None:
    from hcsurwatch.core import CAVEAT, SOURCE, SURClient, records
    rows = records(SURClient(cache_dir=tempfile.mkdtemp()).sheets())
    if len(rows) < 500: raise RuntimeError(f"HC SUR: only {len(rows)} rows parsed; refusing to overwrite the snapshot")
    for r in rows:  # url, source and title are rebuilt by the worker
        for k in ("source", "url", "title"): r.pop(k, None)
    write_if_changed("hc-sur.json", {"dataset": "health-canada-sur", "source": SOURCE, "caveat": CAVEAT}, rows)


def normalize_hc_submission(value):
    """Map Health Canada submission labels to the NDS / SNDS / ANDS / SANDS codes the hosted Worker filters on."""
    if value is None: return None
    s = str(value).strip()
    if not s: return None
    mapped = HC_NOC_SUBMISSIONS.get(s) or HC_NOC_SUBMISSIONS_UPPER.get(s.upper())
    if mapped: return mapped
    upper = s.upper()
    for code in ("SANDS", "SNDS", "ANDS", "NDS"):
        if upper.endswith(f"({code})"): return code
    return s


def _hc_noc_title(rec: dict) -> str:
    label = "; ".join((rec.get("brand_names") or [])[:3]) or "; ".join((rec.get("ingredients") or [])[:3]) or f"NOC {rec.get('noc_number')}"
    tags = [rec.get("submission") or "NOC"] + (["NAS"] if rec.get("new_active_substance") else []) + (["NOC/c"] if rec.get("with_conditions") else [])
    return f"{label} ({rec.get('manufacturer')}) Health Canada {' '.join(tags)} {rec.get('date')}"


def hcnoc() -> None:
    from hcwatch.core import NOCClient, SOURCE, records
    cut = (date.today() - timedelta(days=365 * HC_NOC_YEARS)).isoformat()
    rows = [r for r in records(NOCClient(cache_dir=tempfile.mkdtemp()).tables()) if (r.get("date") or "") >= cut]
    if not rows: raise RuntimeError("HC NOC: 0 records in the 5-year window; refusing to overwrite the snapshot")
    if len(rows) < 1000: raise RuntimeError(f"HC NOC: only {len(rows)} records parsed; refusing to overwrite the snapshot")
    unknown = []
    for r in rows:
        r["submission"] = normalize_hc_submission(r.get("submission"))
        if r["submission"] not in HC_NOC_CODES: unknown.append(r.get("submission"))
        missing = [k for k in HC_NOC_FIELDS if k not in r]
        if missing: raise RuntimeError(f"HC NOC: record {r.get('key')} missing fields {missing}; refusing to overwrite the snapshot")
        r["title"] = _hc_noc_title(r)
        r.setdefault("source", SOURCE)
    if unknown:
        sample = ", ".join(repr(v) for v in sorted({str(v) for v in unknown})[:5])
        raise RuntimeError(f"HC NOC: {len(unknown)} records have un-normalized submission values ({sample}); refusing to overwrite the snapshot")
    write_if_changed("hc-noc.json", {"dataset": "health_canada_notices", "window_from": cut, "caveat": HC_NOC_CAVEAT}, rows)


if __name__ == "__main__":
    failed = []
    for job in (rems, hcsur, hcnoc):
        try: job()
        except Exception as e:  # keep the other data sets fresh if one source is down
            print(f"{job.__name__}: FAILED {type(e).__name__}: {e}", file=sys.stderr); failed.append(job.__name__)
    if failed: sys.exit(1)
