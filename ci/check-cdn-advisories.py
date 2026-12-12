# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Check exact npm pins in example HTML against OSV. Run with uv run ci/check-cdn-advisories.py."""

import argparse
import json
import re
import urllib.request
from collections import defaultdict
from http.client import HTTPException
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

REPO = Path(__file__).resolve().parent.parent
SKIP = {".git", ".claude", "node_modules", "assets", "diagnostics"}
CDN = re.compile(r"""https://(unpkg\.com|cdn\.jsdelivr\.net/npm|esm\.sh)/([^\s"'<>`]+)""")
PIN = re.compile(r"((?:@[\w.-]+/)?[\w.-]+)@(\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)", re.ASCII)


def pins(html: str) -> set[tuple[str, str]]:
    """Find literal URLs in tags, import maps and inline imports, including esm.sh dependency overrides."""
    found = set()
    for host, path in CDN.findall(html):
        url = urlsplit(path)
        parts = unquote(url.path).split("/")
        candidates = ["/".join(parts[:2]) if parts[0].startswith("@") else parts[0]]
        if host == "esm.sh":
            for deps in parse_qs(url.query.replace("&amp;", "&")).get("deps", []):
                candidates.extend(deps.split(","))
        for candidate in candidates:
            match = PIN.fullmatch(candidate)
            if not match:
                raise ValueError(f"expected an exact npm pin on {host}, got {candidate!r}")
            found.add(match.groups())
    return found


def query(packages):
    queries = [
        {"package": {"ecosystem": "npm", "name": name}, "version": version}
        for name, version in packages
    ]
    request = urllib.request.Request(
        "https://api.osv.dev/v1/querybatch",
        data=json.dumps({"queries": queries}).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.load(response)


def advisories(packages, response):
    """OSV returns one result per input, in order. An empty object means no advisories."""
    results = response.get("results") if isinstance(response, dict) else None
    if not isinstance(results, list) or len(results) != len(packages):
        raise ValueError("wrong number of OSV results")
    for package, result in zip(packages, results):
        if not isinstance(result, dict) or result.keys() - {"vulns", "next_page_token"}:
            raise ValueError(f"unexpected OSV result for {package}")
        vulns = result.get("vulns", [])
        if not isinstance(vulns, list):
            raise ValueError(f"invalid OSV advisory list for {package}")
        for vuln in vulns:
            identifier = vuln.get("id") if isinstance(vuln, dict) else None
            if not isinstance(identifier, str) or not re.fullmatch(r"[A-Za-z0-9._-]+", identifier):
                raise ValueError(f"invalid OSV advisory ID for {package}")
            yield package, identifier
        if result.get("next_page_token"):
            raise ValueError(f"OSV returned only the first page for {package}")


def self_test() -> None:
    html = """
    <script src="https://unpkg.com/map@1.2.3/map.js"></script>
    <link href="https://unpkg.com/map@1.2.3/map.css">
    {"imports":{"map":"https://cdn.jsdelivr.net/npm/@org/map@2.3.4/lib.js"}}
    import "https://esm.sh/@org/sdk@1.0.0?external=map&deps=@org/sub@3.4.5,lib@1.2.0";
    <script src="https://js.arcgis.com/5.1/"></script>
    """
    packages = sorted(pins(html))
    assert packages == [
        ("@org/map", "2.3.4"), ("@org/sdk", "1.0.0"), ("@org/sub", "3.4.5"),
        ("lib", "1.2.0"), ("map", "1.2.3"),
    ]
    for url in ["https://unpkg.com/map@latest/lib.js", "https://esm.sh/lib@1.0.0?deps=map@^1.2.0"]:
        try:
            pins(url)
        except ValueError:
            continue
        raise AssertionError(f"accepted floating CDN version: {url}")
    packages = packages[:2]
    response = {"results": [{}, {"vulns": [{"id": "TEST-1"}, {"id": "TEST-2"}]}]}
    assert list(advisories(packages, response)) == [(packages[1], "TEST-1"), (packages[1], "TEST-2")]
    for bad in [[], [{}], [{}, {"vulns": [{}]}], [{}, {"next_page_token": "more"}], [{}, {"error": "bad"}]]:
        try:
            list(advisories(packages, {"results": bad}))
        except ValueError:
            continue
        raise AssertionError(f"accepted incomplete OSV results: {bad}")
    print("CDN advisory self-test passed")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--warn-only", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return 0

    pages = defaultdict(list)
    for page in sorted(REPO.rglob("*.html")):
        relative = page.relative_to(REPO)
        if SKIP.intersection(relative.parts):
            continue
        try:
            for package in pins(page.read_text(encoding="utf-8")):
                pages[package].append(str(relative))
        except ValueError as err:
            raise SystemExit(f"{relative}: {err}") from err
    if not pages:
        raise SystemExit("no CDN pins found")

    packages = sorted(pages)
    level = "warning" if args.warn_only else "error"
    failed = False
    try:
        for package, identifier in advisories(packages, query(packages)):
            name, version = package
            print(f"::{level}::{name}@{version} {identifier} in {', '.join(pages[package])}")
            failed = True
    except (OSError, HTTPException, ValueError) as err:
        print(f"::{level}::OSV check incomplete: {err}")
        failed = True
    if not failed:
        print(f"OSV found no advisories for {len(packages)} CDN pins")
    return int(failed and not args.warn_only)


if __name__ == "__main__":
    raise SystemExit(main())
