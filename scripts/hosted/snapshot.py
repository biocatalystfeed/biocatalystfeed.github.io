"""Daily snapshots of two public regulatory data sets for the hosted BioCatalystFeed MCP endpoint (bcf-mcp worker).

The worker runs on Cloudflare's free plan (10 ms CPU per request), too little to parse FDA's ~0.8 MB of REMS CSV files or
Health Canada's ~0.3 MB SUR workbook on demand, so this job parses them with the published biocatalystfeed package
(remswatch / hcsurwatch, the same code the self-hosted CLI and MCP use) and commits compact JSON under data/hosted/.
A file is rewritten only when its records change, so most days make no commit.

Sources (both free to republish with attribution):
  * FDA REMS@FDA data files, U.S. government work, public domain.
  * Health Canada Drug and Health Product Submissions Under Review lists; contains information licensed under the
    Open Government Licence - Canada.
Informational only; not medical or investment advice."""
from __future__ import annotations
import json, os, sys, tempfile
from datetime import datetime, timezone

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "hosted")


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


if __name__ == "__main__":
    failed = []
    for job in (rems, hcsur):
        try: job()
        except Exception as e:  # keep the other data set fresh if one source is down
            print(f"{job.__name__}: FAILED {type(e).__name__}: {e}", file=sys.stderr); failed.append(job.__name__)
    if failed: sys.exit(1)
