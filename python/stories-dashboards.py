# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "geolens==1.37.0",
# ]
# ///
"""List published stories, read a dashboard, and recompute its numbers.

Run it with no setup at all:

    uv run stories-dashboards.py

Recompute a count indicator and a categorical chart on the same unfiltered layer.
Widgets that depend on a filter or the current map extent need more than a
dataset ID, so this example skips them. A separate query shows how blank_text_as_null
groups empty strings with nulls across an entire dataset.

See the dashboard guide and the aggregate request bodies:
https://docs.getgeolens.com/guides/user/dashboards/
https://docs.getgeolens.com/guides/api/reference/operations/aggregate_endpoint_datasets__dataset_id__aggregate__post/
"""

from __future__ import annotations

import os
import sys
import time
from urllib.parse import urlsplit
from uuid import UUID

from geolens import GeolensClient
from geolens.api.datasets_analysis import (
    aggregate_endpoint_datasets_dataset_id_aggregate_post as aggregate,
)
from geolens.api.maps import get_map_endpoint_maps_map_id_get as get_map
from geolens.api.maps import list_maps_endpoint_maps_get as list_maps
from geolens.api.stories import list_stories_endpoint_stories_get as list_stories
from geolens.models.count_request import CountRequest
from geolens.models.stats_request import StatsRequest
from geolens.models.value_counts_request import ValueCountsRequest

if os.environ.get("GEOLENS_URL") and not os.environ.get("GEOLENS_INSTANCE"):
    sys.exit("GEOLENS_URL was renamed to GEOLENS_INSTANCE; export that instead.")

BASE_URL = (os.environ.get("GEOLENS_INSTANCE") or "https://demo.getgeolens.com").rstrip("/")
API_BASE = f"{BASE_URL}/api"

# A key inherited from the shell must never go to the public demo.
instance = urlsplit(BASE_URL)
if instance.scheme not in ("http", "https") or not instance.hostname or instance.username is not None:
    raise ValueError("Use an HTTP(S) instance URL without credentials")
if "%" in instance.netloc or "\\" in instance.netloc or not instance.netloc.isascii():
    raise ValueError("Use a plain ASCII hostname for GEOLENS_INSTANCE (Punycode for international names)")
API_KEY = None
if instance.hostname.rstrip(".") != "demo.getgeolens.com":
    API_KEY = os.environ.get("GEOLENS_API_KEY") or None

# Date buckets and sums use group_by instead of value_counts.
COUNT_CHARTS = ("pie_chart", "bar_chart")


def ok(response, what: str):
    # Anonymous callers get 10 requests a second, and the dashboard scan below
    # makes more than that in a burst.
    time.sleep(0.15)
    if response.status_code != 200:
        detail = getattr(response.parsed, "detail", None) or response.content[:200]
        sys.exit(f"\n  {what} failed: HTTP {response.status_code}, {detail}")
    return response.parsed


def pages(endpoint, field, client, **options):
    """Walk the SDK's skip/limit lists, even when the server caps a page."""
    skip = 0
    while True:
        page = ok(endpoint.sync_detailed(client=client, skip=skip, limit=50, **options), field)
        rows = getattr(page, field)
        yield from rows
        skip += len(rows)
        if skip >= page.total:
            return
        if not rows:
            sys.exit(f"Empty {field} page at {skip} of {page.total}")


def whole_layer_widgets(config, layers):
    """Select widgets whose requests need neither a saved filter nor a map view."""
    available = {str(layer.id) for layer in layers if layer.dataset_id and not layer.filter_}
    return [
        w for w in config["widgets"]
        if w.get("layer_id") in available and not w.get("filter") and w.get("scope", "layer") == "layer"
    ]


def count_charts(widgets):
    for widget in widgets:
        config = widget.get("config", {})
        if (
            widget["type"] in COUNT_CHARTS
            and config.get("mode", "category") == "category"
            and config.get("column")
            and config.get("stat") == "count"
        ):
            yield widget


def count_pair(widgets):
    """A dashboard can show counts for several unrelated layers."""
    indicators = {
        w["layer_id"]: w for w in widgets
        if w["type"] == "indicator" and w.get("config", {}).get("stat") == "count"
    }
    for chart in count_charts(widgets):
        if chart["layer_id"] in indicators:
            return indicators[chart["layer_id"]], chart
    return None


def main() -> int:
    print(f"Reading {BASE_URL} ...")
    client = GeolensClient(base_url=API_BASE, api_key=API_KEY).client

    stories = list(pages(list_stories, "stories", client, published_only=True))
    dashboards = []
    for summary in pages(list_maps, "maps", client):
        if summary.has_dashboard:
            full = ok(get_map.sync_detailed(summary.id, client=client), "map")
            if full.dashboard_config:
                dashboards.append((full.name, full.dashboard_config.to_dict(), full.layers))
    if not dashboards:
        sys.exit(f"\n  {BASE_URL} has no map with a dashboard")

    def values(dataset_id: UUID, column: str, limit: int = 50, **options):
        body = ValueCountsRequest(op="value_counts", column=column, limit=limit, **options)
        return ok(aggregate.sync_detailed(dataset_id, client=client, body=body), "value_counts").result

    for name, config, layers in sorted(dashboards, key=lambda d: (-len(d[1]["widgets"]), d[0])):
        widgets = whole_layer_widgets(config, layers)
        pair = count_pair(widgets)
        if pair:
            break
    else:
        sys.exit(f"\n  no dashboard on {BASE_URL} has a count and categorical chart on the same unfiltered layer")

    indicator, chart = pair
    by_layer = {str(layer.id): layer.dataset_id for layer in layers}
    chart_dataset = by_layer[chart["layer_id"]]
    chart_column = chart["config"]["column"]
    summed = next(
        (
            w
            for w in widgets
            if w["type"] == "indicator"
            and w.get("config", {}).get("stat") == "sum"
            and w["config"].get("column")
        ),
        None,
    )

    # The dashboard's "count" indicator is the aggregate route's count op.
    total = ok(
        aggregate.sync_detailed(chart_dataset, client=client, body=CountRequest(op="count")),
        "count",
    ).result.count

    stat_line = ""
    if summed:
        stats = ok(
            aggregate.sync_detailed(
                by_layer[summed["layer_id"]],
                client=client,
                body=StatsRequest(op="stats", column=summed["config"]["column"], stats=["sum"]),
            ),
            "stats",
        ).result
        stat_line = f"  {summed['title']:<44} {stats.sum_:>16,.0f}"

    groups = values(
        chart_dataset, chart_column, chart["config"].get("limit", 10), blank_text_as_null=True
    )
    grouped = sum(v.count for v in groups.values) + groups.other_count

    # Here the charts suggest columns to inspect. These are dataset-wide
    # queries, independent of any widget's filters or current map view.
    blank = None
    for _, dash_config, dash_layers in sorted(dashboards, key=lambda d: d[0]):
        sources = {str(layer.id): layer for layer in dash_layers}
        for widget in count_charts(dash_config["widgets"]):
            source = sources.get(widget.get("layer_id"))
            if not source or not source.dataset_id:
                continue
            column = widget["config"]["column"]
            before = values(source.dataset_id, column)
            if not any(v.value == "" for v in before.values):
                continue
            after = values(source.dataset_id, column, blank_text_as_null=True)
            if any(v.value is None for v in after.values):
                blank = (source.dataset_name, column, before, after)
                break
        if blank:
            break

    w = 62
    print()
    print("STORIES AND DASHBOARDS".center(w).rstrip())
    print("-" * w)
    print(f"  published stories   {len(stories):>4}")
    for story in stories:
        print(f"    {story.chapter_count:>2} chapters  {story.title}")
    print()
    print(f"  dashboards          {len(dashboards):>4}")
    for dash_name, dash_config, _ in sorted(dashboards, key=lambda d: d[0]):
        mark = "*" if dash_name == name else " "
        print(f"   {mark}{len(dash_config['widgets']):>2} widgets  {dash_name}")
    print()
    print(f"  whole-layer widgets only (no filters or map bounds): {name}")
    print(f"  {indicator['title']:<44} {total:>16,}   count")
    if stat_line:
        print(f"{stat_line}   stats")
    print(f"  {chart['title']}: first {len(groups.values)} groups of {chart_column}")
    for v in groups.values:
        print(f"    {v.count:>8,}  {v.value}")
    print(f"    {groups.other_count:>8,}  other")
    if grouped != total:
        sys.exit(f"\n  the chart groups {grouped:,} rows but the indicator counts {total:,}")
    print()
    if blank:
        dataset, column, before, after = blank
        empty = next(v.count for v in before.values if v.value == "")
        null = next((v.count for v in before.values if v.value is None), 0)
        merged = next(v.count for v in after.values if v.value is None)
        print(f"  Entire dataset: {dataset}, column {column}")
        print(f"    default             '' {empty:,}   null {null:,}")
        print(f"    blank_text_as_null  null {merged:,}")
    else:
        print("  no example of blank grouping found in the sampled columns")
    print("-" * w)
    print()
    return 0


if __name__ == "__main__":
    sys.exit(main())
