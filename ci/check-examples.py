# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "duckdb==2.0.0",
#     "geolens==1.37.0",
#     "geopandas==1.1.4",
#     "httpx==0.28.1",
#     "leafmap==0.63.1",
#     "matplotlib==3.11.1",
#     "PyYAML==6.0.4",
#     "requests==2.33.1",
# ]
# ///
"""Offline checks for cases the public demo cannot exercise. Run with uv run ci/check-examples.py."""

import contextlib
import io
import json
import os
import runpy
import subprocess
import sys
import unittest
import urllib.request
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch

import httpx
import yaml

ROOT = Path(__file__).resolve().parents[1]
PRIVATE = "https://private.example"
OTHER = "https://other.example"


def example(path, instance=None):
    with patch.dict(os.environ, GEOLENS_API_KEY="dummy"), patch.object(sys, "argv", [path]):
        os.environ.pop("GEOLENS_URL", None)
        if instance is None:
            os.environ.pop("GEOLENS_INSTANCE", None)
        else:
            os.environ["GEOLENS_INSTANCE"] = instance
        if path.endswith(".ipynb"):
            cells = json.loads((ROOT / path).read_text())["cells"]
            setup = next(
                "".join(c["source"]) for c in cells if "def get_with_retry" in "".join(c["source"])
            )
            namespace = {}
            exec(setup, namespace)
            return namespace
        return runpy.run_path(str(ROOT / path))


class Credentials(unittest.TestCase):
    def test_demo_is_anonymous(self):
        for path in [
            "python/analyze.py",
            "python/sdk-catalog.py",
            "python/stories-dashboards.py",
            "python/dcat-harvest.py",
            "duckdb/query.py",
            "leafmap/quickstart.ipynb",
            "leafmap/samgeo.ipynb",
        ]:
            with self.subTest(path=path):
                for url in [
                    None,
                    "",
                    "https://demo.getgeolens.com",
                    "https://DEMO.getgeolens.com.:443/",
                ]:
                    self.assertFalse(example(path, url)["API_KEY"])
                self.assertEqual(example(path, PRIVATE)["API_KEY"], "dummy")
                for host in [
                    "demo%2egetgeolens.com",
                    "demo\u3002getgeolens.com",
                    r"demo.getgeolens.com\.other.example",
                ]:
                    with self.subTest(host=host), self.assertRaisesRegex(ValueError, "hostname"):
                        example(path, f"https://{host}")

    def test_next_link_origin(self):
        fetch = example("python/analyze.py", "https://PRIVATE.example:443")["fetch_collection"]
        for host in [PRIVATE, OTHER, PRIVATE + ":8443", "http://private.example"]:
            first = {"features": [], "links": [{"rel": "next", "href": host + "/items"}]}
            feature = {"geometry": {"type": "Point", "coordinates": [0, 0]}, "properties": {}}
            send = Mock(side_effect=[
                httpx.Response(200, json=first),
                httpx.Response(200, json={"features": [feature]}),
            ])
            with self.subTest(host=host), httpx.Client(transport=httpx.MockTransport(send)) as client:
                if host == PRIVATE:
                    self.assertEqual(len(fetch(client, "stations")), 1)
                else:
                    with self.assertRaisesRegex(ValueError, "origin"):
                        fetch(client, "stations")
                    send.assert_called_once()

    def test_redirects_drop_key(self):
        for path in ["python/dcat-harvest.py", "duckdb/query.py"]:
            main = example(path, PRIVATE)["main"]
            with patch("urllib.request.urlopen", side_effect=StopIteration) as send:
                with self.assertRaises(StopIteration), contextlib.redirect_stdout(io.StringIO()):
                    main()
            request = send.call_args.args[0]
            self.assertEqual(request.get_header("X-api-key"), "dummy")
            redirected = urllib.request.HTTPRedirectHandler().redirect_request(
                request, None, 302, "", {}, OTHER
            )
            self.assertFalse(redirected.has_header("X-api-key"))

    def test_notebook_asset_origin(self):
        for path in ["leafmap/quickstart.ipynb", "leafmap/samgeo.ipynb"]:
            fetch = example(path, "https://PRIVATE.example:443")["get_with_retry"]
            with patch("requests.get") as send:
                send.return_value.is_redirect = False
                fetch(PRIVATE + "/api")
                self.assertEqual(send.call_args.kwargs["headers"]["X-Api-Key"], "dummy")
                self.assertFalse(send.call_args.kwargs["allow_redirects"])
                for host in [OTHER, PRIVATE + ":8443", "http://private.example"]:
                    fetch(host + "/tile")
                    self.assertFalse(send.call_args.kwargs.get("headers"))


class Catalog(unittest.TestCase):
    def test_estimate_and_exact_count(self):
        check = example("python/sdk-catalog.py")["check_count"]
        response = SimpleNamespace(parsed=SimpleNamespace(number_matched=21), headers=httpx.Headers())
        with self.assertRaises(SystemExit):
            check(response, 20)
        response.headers["x-geolens-number-matched"] = "estimated"
        self.assertIn("estimated", check(response, 20))

    def test_dashboard_scope(self):
        script = example("python/stories-dashboards.py")
        layers = [
            SimpleNamespace(id=i, dataset_id=i, filter_=["==", "x", 1] if i == 2 else None)
            for i in (1, 2, 3)
        ]
        count = {"type": "indicator", "config": {"stat": "count"}, "layer_id": "1"}
        chart = {"type": "pie_chart", "config": {"stat": "count", "column": "x"}, "layer_id": "1"}
        filtered = {"widgets": [w | {"layer_id": "2"} for w in [count, chart]]}
        self.assertFalse(script["whole_layer_widgets"](filtered, layers))
        for excluded in [{"scope": "view"}, {"filter": ["==", "x", 1]}, {"layer_id": "3"}]:
            config = {"widgets": [count, chart | excluded]}
            self.assertIsNone(script["count_pair"](script["whole_layer_widgets"](config, layers)))
        self.assertEqual(script["count_pair"]([count, chart]), (count, chart))
        bar = chart | {"type": "bar_chart"}
        self.assertEqual(script["count_pair"]([count, bar]), (count, bar))
        dated = bar | {"config": bar["config"] | {"mode": "date", "date_bucket": "month"}}
        self.assertIsNone(script["count_pair"]([count, dated]))

    def test_dashboard_chart_groups_blanks(self):
        script = example("python/stories-dashboards.py")
        widgets = [
            dict(type="indicator", layer_id="1", title="Rows", config={"stat": "count"}),
            dict(
                type="bar_chart",
                layer_id="1",
                title="By name",
                config={"stat": "count", "column": "name", "mode": "category", "limit": 5},
            ),
        ]
        layer = SimpleNamespace(id=1, dataset_id=2, filter_=None)
        dashboard = SimpleNamespace(
            name="Map", layers=[layer], dashboard_config=Mock(to_dict=lambda: {"widgets": widgets})
        )
        maps = [SimpleNamespace(id=1, has_dashboard=True)]
        aggregate = Mock()
        groups = SimpleNamespace(values=[], other_count=0)
        aggregate.sync_detailed.side_effect = [
            SimpleNamespace(result=SimpleNamespace(count=0)),
            SimpleNamespace(result=groups),
            SimpleNamespace(result=groups),
        ]
        with patch.dict(
            script["main"].__globals__,
            pages=lambda endpoint, field, client, **kw: maps if field == "maps" else [],
            get_map=Mock(sync_detailed=lambda *args, **kw: dashboard),
            aggregate=aggregate,
            ok=lambda response, what: response,
        ), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(script["main"](), 0)
        chart, dataset = [call.kwargs["body"] for call in aggregate.sync_detailed.call_args_list[1:]]
        self.assertEqual((chart.column, chart.limit), ("name", 5))
        self.assertTrue(chart.blank_text_as_null)
        self.assertFalse(dataset.blank_text_as_null)

    def test_pagination(self):
        pages = example("python/stories-dashboards.py")["pages"]
        endpoint = Mock()
        endpoint.sync_detailed.side_effect = lambda skip, **kw: SimpleNamespace(
            status_code=200, parsed=SimpleNamespace(stories=[skip], total=2)
        )
        self.assertEqual(list(pages(endpoint, "stories", None)), [0, 1])

    def test_notebook_link(self):
        check = example("ci/check-links.py")["main"]
        with TemporaryDirectory() as directory:
            path = Path(directory) / "example.ipynb"
            target = "https://docs.getgeolens.com/" + "#missing"
            path.write_text(
                json.dumps({"cells": [{"cell_type": "markdown", "source": f"[Guide]({target})"}]})
            )
            output = io.StringIO()
            with (
                patch.dict(
                    check.__globals__,
                    REPO=path.parent,
                    GALLERY=path.parent / "index.html",
                    fetch=lambda url, want_body: (200, "<html></html>"),
                ),
                contextlib.redirect_stdout(output),
            ):
                self.assertEqual(check(), 1)
            self.assertIn("example.ipynb:cell 1", output.getvalue())


class Publishing(unittest.TestCase):
    def test_workflow_reports(self):
        jobs = yaml.safe_load((ROOT / "cli/github-actions.yml").read_text())["jobs"]
        # Run the actual steps with a local stand-in for the remote and CLI.
        stub = """
        git() { printf 'abc\trefs/heads/main\n'; }
        uvx() {
            if [[ " $* " == *" login "* ]]; then cat >/dev/null; return; fi
            printf '%s' "$REPORT"
            return "$STATUS"
        }
        """
        for job in ["preview", "apply"]:
            step = next(s for s in jobs[job]["steps"] if "geolens login" in s.get("run", ""))
            for dry_run, status in [(False, 0), (True, 0), (None, 0), (job == "preview", 6)]:
                with self.subTest(job=job, dry_run=dry_run, status=status):
                    report = dict(
                        ok=True, accepted=True, counts={"create": 1}, maps=[{"embed": "private-link"}]
                    )
                    if dry_run is not None:
                        report["dry_run"] = dry_run
                    result = subprocess.run(
                        ["bash", "-eo", "pipefail", "-c", stub + step["run"]],
                        capture_output=True,
                        text=True,
                        env=dict(
                            PATH=os.environ["PATH"],
                            GITHUB_SHA="abc",
                            GEOLENS_API_KEY="dummy",
                            GEOLENS_INSTANCE=PRIVATE,
                            REPORT=json.dumps(report),
                            STATUS=str(status),
                        ),
                    )
                    self.assertNotIn("private-link", result.stdout + result.stderr)
                    if status:
                        self.assertEqual(result.returncode, status)
                    elif dry_run == (job == "preview"):
                        self.assertEqual(result.returncode, 0, result.stderr)
                        self.assertEqual(json.loads(result.stdout)["counts"], report["counts"])
                    else:
                        self.assertNotEqual(result.returncode, 0)


if __name__ == "__main__":
    unittest.main()
