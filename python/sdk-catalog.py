# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "geolens==1.37.0",
#     "geopandas==1.1.4",
# ]
# ///
"""Find a GeoLens dataset by describing it, then take only the rows you want.

Run it with no setup at all:

    uv run sdk-catalog.py

uv reads the PEP 723 block above, builds a throwaway environment, and runs the
script. `geolens` is the generated Python SDK, published on PyPI.

What it does: asks the catalog a plain-language question, reads the column
schema GeoLens inferred for the dataset that comes back, counts a CQL2-filtered
slice of it through the OGC items route, and pulls the same slice into
GeoPandas through the export route.

analyze.py next door does the same job over raw OGC API - Features HTTP. Use
that when the client has to be a standards client. Use this when it is Python:
search, schema, items and export are four typed calls, and a bad filter comes
back as a ProblemDetail instead of a 400 you have to decode yourself.
"""

from __future__ import annotations

import io
import os
import sys
from urllib.parse import urlsplit
from uuid import UUID

import geopandas as gpd
from geolens import GeolensClient
from geolens.api.datasets import (
    export_dataset_endpoint_datasets_dataset_id_export_get as export_dataset,
)
from geolens.api.datasets_metadata import (
    list_attributes_endpoint_datasets_dataset_id_attributes_get as list_attributes,
)
from geolens.api.ogc_features import (
    get_collection_items_collections_dataset_id_items_get as collection_items,
)
from geolens.api.search import search_datasets_endpoint_search_datasets_get as search

# --------------------------------------------------------------------------
# GeoLens connection
# --------------------------------------------------------------------------

# The variable used to be GEOLENS_URL. A stale export would otherwise fall
# through to the demo and report the wrong catalog without a word, so refuse.
if os.environ.get("GEOLENS_URL") and not os.environ.get("GEOLENS_INSTANCE"):
    sys.exit("GEOLENS_URL was renamed to GEOLENS_INSTANCE; export that instead.")

# GEOLENS_INSTANCE is the site root; API_BASE below adds /api. An empty value
# (an unset CI secret, usually) falls back to the demo like an unset one.
BASE_URL = (os.environ.get("GEOLENS_INSTANCE") or "https://demo.getgeolens.com").rstrip("/")

# The SDK wants the /api prefix the deployed API is served under, not the site
# root. Everything else in the library is relative to it.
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

# This phrase finds meteorites on the demo without using the word "meteorite".
QUERY = "every space rock ever recovered on this planet"

# The filter runs in PostGIS, not here. It is one filter condition on the
# dataset's own columns, not SQL; the language is described at
# https://docs.getgeolens.com/guides/user/exports/#bbox--attribute-filters-at-export-time
# The schema step above it is not decoration: mass_kg is
# a column this catalog inferred and named, and you have to read it to write
# this line. One tonne and up. The same text also parses as CQL2, the grammar
# the OGC items route takes in its filter= parameter, so both server-side
# lanes below can be asked for exactly the same rows.
WHERE = "mass_kg > 1000"


def ok(response, what: str):
    """Return the response, or exit with the API's own explanation.

    Every generated endpoint hands back a Response with .status_code, .content
    and .parsed. On an error the parsed body is a typed ProblemDetail (RFC
    9457), so the reason a filter was rejected is an attribute, not a blob.
    """
    if response.status_code != 200:
        detail = getattr(response.parsed, "detail", None) or response.content[:200]
        sys.exit(f"\n  {what} failed: HTTP {response.status_code}, {detail}")
    return response


def check_count(response, exported: int) -> str:
    """Format numberMatched and reject a mismatch only for an exact count."""
    matched = response.parsed.number_matched
    if response.headers.get("X-GeoLens-Number-Matched") == "estimated":
        return f"{matched:>10,} (estimated)"
    if matched != exported:
        sys.exit(f"filter= matched {matched} rows but where= exported {exported}")
    return f"{matched:>10,}"


def main() -> int:
    print(f"Reading {BASE_URL} ...")
    client = GeolensClient(base_url=API_BASE, api_key=API_KEY).client

    # 1. Ask the catalog a question. `parsed` is an OGC API - Records
    #    FeatureCollection: number_matched, plus a typed record per hit.
    results = ok(search.sync_detailed(client=client, q=QUERY, limit=5), "search").parsed
    hits = [f for f in results.features if f.properties.record_type == "vector_dataset"]
    if not hits:
        sys.exit(f"\n  nothing matched {QUERY!r} on {BASE_URL}")
    hit = hits[0]
    dataset_id = UUID(hit.id)

    # 2. Read the schema. GeoLens profiles every column at ingest, so this is
    #    more than names and types: semantic_role is its guess at what the
    #    column is for, and units is what it found the numbers to be in.
    schema = ok(
        list_attributes.sync_detailed(client=client, dataset_id=dataset_id),
        "attributes",
    ).parsed

    # 3. Request one feature and keep the response headers alongside the count.
    filtered = ok(
        collection_items.sync_detailed(dataset_id, client=client, filter_=WHERE, limit=1),
        "filtered items",
    )

    # 4. Export the slice. format_ also takes gpkg, parquet, shp, csv, fgb,
    #    pmtiles, kml and kmz; geojson keeps this script to two dependencies.
    export = ok(
        export_dataset.sync_detailed(
            client=client, dataset_id=dataset_id, format_="geojson", where=WHERE
        ),
        "export",
    )
    gdf = gpd.read_file(io.BytesIO(export.content))

    count = check_count(filtered, len(gdf))
    total = hit.properties.feature_count
    heaviest = gdf.sort_values("mass_kg", ascending=False).head(8)

    w = 62
    print()
    print("GEOLENS CATALOG".center(w))
    print("-" * w)
    print(f"  asked for           {QUERY!r}")
    noun = "record" if results.number_matched == 1 else "records"
    print(f"  matched             {results.number_matched:>10,}   {noun}")
    print()
    print(f"  {hit.properties.title}")
    print(f"    id                {hit.id}")
    print(f"    features          {total:>10,}   {hit.properties.geometry_type}")
    print(f"    license           {hit.properties.license_}")
    print()
    print("  columns as GeoLens read them")
    for attr in schema.attributes:
        units = f"  in {attr.units}" if attr.units else ""
        role = attr.semantic_role or ""
        print(
            f"    {attr.field_name:<12} {str(attr.data_type):<18} {role:<12}{units}".rstrip()
        )
    print()
    print(f"  filter              {WHERE}   (evaluated in PostGIS, both lanes)")
    print(f"  numberMatched       {count}   items route, filter= as CQL2")
    print(
        f"  downloaded          {len(gdf):>10,}   of {total:,} features"
        f", {len(export.content) / 1024:.1f} KB   export route, where= condition"
    )
    print()
    print("  heaviest recoveries")
    print(f"    {'tonnes':>8}  {'year':>4}  {'name':<24}  class")
    for _, row in heaviest.iterrows():
        print(
            f"    {row['mass_kg'] / 1000:>8.1f}  {row['year']:>4}  "
            f"{row['name'][:24]:<24}  {row['recclass']}"
        )
    print()
    seen = int((gdf["fall"] == "Fell").sum())
    print(
        f"  {gdf['mass_kg'].sum() / 1000:,.0f} tonnes across {len(gdf)} recoveries, "
        f"of which {seen} were"
    )
    print("  watched coming down. The rest were found later, which is why the")
    print("  map of meteorite finds is really a map of where people look.")
    print("-" * w)
    print()
    return 0


if __name__ == "__main__":
    sys.exit(main())
