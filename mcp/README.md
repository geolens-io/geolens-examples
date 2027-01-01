# Ask an MCP client about your geospatial catalog

See the [MCP server guide](https://docs.getgeolens.com/guides/sdk/mcp/) for the tool
reference; this page covers setup, client configs, and real transcripts.

`geolens-mcp` is an [MCP](https://modelcontextprotocol.io) server that puts a GeoLens
catalog inside any MCP client's session: Claude Code, Claude Desktop, Cursor, Codex, or one you
wrote yourself. Once it is registered, you stop context-switching to a GIS client to answer "what
data do we even have for this?" You ask the assistant, and it goes and looks. It gets nine read tools:
`search_datasets` (free-text catalog search), `get_dataset_schema` (columns, geometry type,
SRID, feature count, extent, and source-trust metadata), `get_features` (bounded GeoJSON, with an
optional bbox filter), `list_maps` and `get_map` (saved maps, their layers and view state), `list_stories` and
`get_story` (published stories and their chapters), `aggregate` (counts, statistics and breakdowns
without writing SQL), and `query` (one SQL `SELECT` through the backend's read-only sandbox). The
first eight can read public data anonymously. [Using query](https://docs.getgeolens.com/guides/sdk/mcp/#using-query)
requires an API key or bearer token for a user with the `use_ai_chat` permission.

From v1.32.0 the server also lists five map authoring tools: `create_map`, `add_layer`,
`update_layer_style`, `set_camera` and `set_basemap`. They write only when the server runs with a
`map_author` API key, and then only to maps that key created. With any other credential, or none, they
return a message explaining the required scope. The [map authoring section of the guide](https://docs.getgeolens.com/guides/sdk/mcp/#map-authoring)
covers them; the setup and transcripts here stay on the read tools.

## Setup

The server is on PyPI, so `uvx` fetches and runs it on demand; there is nothing to clone. It needs
Python 3.11 or newer. Every example below points at the public demo instance, which serves its
catalog anonymously, so you can paste any of them as-is and have working tools in about a minute.

Every example pins `geolens-mcp@1.37.0`.
The package ships with each GeoLens release, so the version to run is the one matching your
instance. See [Things that will bite you](#things-that-will-bite-you) for how to move off the pin.

### Clients

Config for each client lives in [`clients/`](./clients):

| Client | File | Use |
|---|---|---|
| Claude Code | [`clients/claude-code.md`](./clients/claude-code.md) | a `claude mcp add` one-liner |
| Claude Desktop | [`clients/claude-desktop.json`](./clients/claude-desktop.json) | merge into `claude_desktop_config.json` |
| Cursor | [`clients/cursor.json`](./clients/cursor.json) | drop in as `.cursor/mcp.json` |
| Codex CLI | [`clients/codex.md`](./clients/codex.md) | an `[mcp_servers.geolens]` table for `config.toml` |
| Anything else that speaks stdio MCP | [`clients/generic.json`](./clients/generic.json) | the plain `{command, args, env}` shape |

The demo configurations clear both credential variables so a key or token
from your shell cannot reach the demo. For private data, first change
`GEOLENS_INSTANCE` to your site root, then set one credential in your client's
local configuration. Keep secrets out of committed files.
See [API keys](https://docs.getgeolens.com/guides/api/auth/#api-keys).

### The three environment variables

| Variable | Required | What it does |
|---|---|---|
| `GEOLENS_INSTANCE` | yes | The client accepts HTTP or HTTPS URLs with a host and an optional valid port. Always use HTTPS when sending credentials to a remote instance. Keep credentials out of the URL. The client adds `/api` if missing, so `https://demo.getgeolens.com` and `https://demo.getgeolens.com/api` both work. |
| `GEOLENS_API_KEY` | no | Sent as the `X-Api-Key` header. Omit it for public-only access. |
| `GEOLENS_TOKEN` | no | JWT bearer token, used only when `GEOLENS_API_KEY` is unset. |

That is the entire configuration surface. There are no other knobs.

## Five things to ask it

Each prompt names the tools it drives. The catalog references are from the demo instance, so these
run as written.

**1. Find data by describing it.** Exercises `search_datasets`.

> What datasets do we have about hurricanes or major storms? Give me the titles and how many
> features each one has.

Search matches title, description, and keywords. Instances with semantic search configured also rank
by meaning, so a question phrased as a question rather than as keywords still lands.

**2. Ask what is actually in a dataset.** Exercises `search_datasets`, then `get_dataset_schema`.

> Find the major hurricane tracks dataset and tell me its columns, geometry type, and SRID. Which
> column would I use to filter to Category 5 storms?

`get_dataset_schema` is the tool worth prompting the assistant toward before any analysis question. It
returns the column list along with the source-trust fields: `origin`, `source_health`, and a
`source_freshness` of fresh, due, overdue, or unknown. That lets the assistant warn you the data may be
stale instead of quietly answering from it.

**3. Ask a spatial question.** Exercises `search_datasets`, then `get_features` with a bbox.

> How many Manhattan buildings fall inside the bounding box -74.02,40.70,-74.00,40.72? Show me
> two of them with their roof height and the year they were built.

The bbox is `minx,miny,maxx,maxy` in WGS84 regardless of the dataset's own SRID. Responses are
capped by `limit` and paged with `offset`, so the assistant reads a bounded sample rather than dragging
22,000 building footprints through the context window. Raster datasets have no features and will
error here.

**4. Inventory the saved maps.** Exercises `list_maps`.

> List the public maps on this instance with their layer counts, and tell me which ones are about
> weather.

**5. Chain it together.** Exercises `list_maps` → `get_map` → `get_dataset_schema` → `get_features`.

> Open the "Hurricane Exposure" map, figure out which datasets its layers are built from, and tell
> me which coastal region has been hit by the most distinct major storms.

This is where the server earns its keep. The assistant walks the whole chain on its own and only reads rows
once it knows which dataset and column it needs.

If your instance has AI chat enabled and you supply a key or bearer token for a user who holds that permission,
add a sixth: **"Use the query tool to count rows per category in that dataset."** (This one cannot
run against the demo anonymously; see the transcript below for what happens if you try.)
The function allowlist, the mandatory `restrict_tables` scope, and the row and self-join
limits are in [Using query](https://docs.getgeolens.com/guides/sdk/mcp/#using-query).

## How it actually behaves

Tool discovery below was captured on 2026-11-16 by driving the wheel `geolens-mcp` published as version 1.32.0 over stdio
with a minimal MCP client, anonymously, against `https://demo.getgeolens.com` (which reported itself
healthy at 1.32.0). The tool calls after it were captured on 2026-11-10 with 1.31.0; a 1.32.0 spot check of
`search_datasets` returned the same shape. Output is real and trimmed for width. The ids and counts below are whatever the demo held at capture time;
read the transcript for shape, not for literal values.

Tool discovery, straight after `initialize`:

```
=== TOOLS ===
- search_datasets: Search the GeoLens catalog for datasets by free text.
- get_dataset_schema: Get a dataset's schema and source trust metadata.
- get_features: Get GeoJSON features for a dataset (bounded).
- list_maps: List saved maps (read-only metadata: id, name, visibility, layer count).
- get_map: Get a summary of one saved map: name, description, visibility, view state, …
- list_stories: List published stories you can read (read-only metadata: id, title, …
- get_story: Get one story's published version: title, summary, visibility and the …
- aggregate: Compute an exact aggregate over a dataset's rows: counts, summaries and …
- query: Run one read-only SQL SELECT against accessible datasets.
- create_map: Create a private map and return its `id`, view, `basemap_style` and …
- add_layer: Add a dataset to a map as a new layer, optionally styled. Each new …
- update_layer_style: Restyle a layer or change its popup fields. Give `style`, …
- set_camera: Set the view a map opens at. Only the arguments given change.
- set_basemap: Change a map's basemap.
```

The last five are the map authoring tools. Called with no `map_author` key they write nothing and
return an error that says so: "Map authoring needs the MCP server to run with a map_author API key in
GEOLENS_API_KEY, and that key can change only the maps it created."


`search_datasets(query="new york city buildings", limit=3)` returns a compact FeatureCollection
where each feature is a trimmed dataset record: an `id`, a `bbox` and a fixed set of `properties`,
with no geometry. The feature `id` is the dataset id you pass to every other tool. The query also
matched a 3D Tiles dataset, which has no geometry type or feature count:

```json
{ "numberMatched": 10, "numberReturned": 3 }

{ "id": "a0fce5fd-3ab1-496a-a8c6-97bbb53e48f9", "bbox": [-74.019, 40.700, -73.965, 40.770],
  "properties": { "title": "Manhattan Building Heights", "record_type": "vector_dataset",
    "geometry_type": "MULTIPOLYGON", "feature_count": 22325, "crs": "EPSG:4326",
    "keywords": ["heights", "3d", "nyc", "buildings", "manhattan"],
    "description": "NYC building footprints (Lower + Midtown Manhattan) with …",
    "source_origin": "upload", "source_freshness": "unknown", … } }
{ "id": "268d9dc8-d4a1-42fa-a435-63f8acb8988d",
  "properties": { "title": "Amsterdam Canal Buildings (3DBAG 3D Tiles)",
    "record_type": "tiles3d_dataset", "geometry_type": null, "feature_count": null, … } }
{ "id": "4e7cba4c-4caa-4609-b5c4-3c6cd252697c",
  "properties": { "title": "NYC Subway Stations (MTA)", "record_type": "vector_dataset",
    "geometry_type": "MULTIPOINT", "feature_count": 496, … } }
```

`search_datasets` returns the source status recorded in the catalog without running a fresh check.
In this search, `source_health` was `unknown` and `last_checked_at` was null. Other results can
include a previous check's status and timestamp. Use `get_dataset_schema` for more detail, including
`source_health_detail` and `last_refreshed_at` when available.

For NYC Subway Lines, `get_dataset_schema` returned `srid` 4326 and the `table_name`
`nyc_subway_lines_mta`. In this sample, both `column_info` entries have null values for the optional
fields `semantic_role`, `domain_type`, `sample_values`, `stats` and `source_name`.

```json
{ "title": "NYC Subway Lines (MTA)", "geometry_type": "MULTILINESTRING",
  "srid": 4326, "original_srid": 4326, "feature_count": 29,
  "table_name": "nyc_subway_lines_mta",
  "summary": "New York City subway service geometries, one feature per service.
              Source: MTA via data.ny.gov (open data, attribute MTA).",
  "extent_bbox": [-74.2527, 40.5122, -73.7545, 40.9037],
  "origin": "upload", "source_format": "geojson", "visibility": "public",
  "license": "MTA open data (data.ny.gov)",
  "source_organization": "MTA via NY State Open Data",
  "source_health": "unknown", "source_freshness": "unknown", … }

"column_info": [
  { "name": "service", "type": "character varying", "semantic_role": null,
    "domain_type": null, "sample_values": null, "stats": null, "source_name": null },
  { "name": "service_name", "type": "character varying", "semantic_role": null,
    "domain_type": null, "sample_values": null, "stats": null, "source_name": null }
]
```

`get_features` on the buildings dataset with `bbox="-74.02,40.70,-74.00,40.72"` and `limit=2`. This
one is not trimmed: it returns the OGC items FeatureCollection, geometry included, with a `next`
link for paging. The `numberMatched` count is what makes this answerable. 1,422 of the 22,325
buildings fall in that box, and the assistant learns that without reading them:

```json
{ "type": "FeatureCollection", "numberMatched": 1422, "numberReturned": 2, "links": […] }

{ "id": 47, "geometry": { "type": "MultiPolygon", … },
  "properties": { "height_roof": 147, "construction_year": 1920, "era": "1900-1929", … } }
{ "id": 48, "geometry": { "type": "MultiPolygon", … },
  "properties": { "height_roof": 56.83, "construction_year": 1839, "era": "Pre-1900", … } }
```

Each building carries nine property keys. A wider dataset makes a stronger case for keeping `limit`
small, since every key of every feature lands in the context window, and so does every coordinate.

The full chain from prompt 5, four calls end to end. `list_maps` returns `{ "maps": [...], "total": 1 }`
with one metadata row per map, and `get_map` returns the map's view state, basemap and layer list
(`dataset_id`, `dataset_name`, `dataset_table_name`, `visible` and so on) without styling or column info:

```
1. list_maps(search="hurricane exposure")
   → "Hurricane Exposure: Which Coasts the Major Storms Reach"  6a33241c-…
2. get_map("6a33241c-…")
   → 3 layers → dataset ids 45f93e29-…, 65f399d2-…, a3cc6ee2-…
     dashboard_widget_count: 0
3. get_dataset_schema("45f93e29-…")
   → "Hurricane Exposure by Coastal Region", MULTIPOLYGON, 289 features,
     columns: region, source_count
   get_dataset_schema("65f399d2-…")
   → "Major Hurricane Tracks (Cat 3+ legs, one per storm)", MULTILINESTRING,
     202 features, columns: name, season, peak_wind_kt, peak_category,
     major_legs, landfall
   get_dataset_schema("a3cc6ee2-…")
   → "Atlantic Basin Regions (Natural Earth admin-1)", MULTIPOLYGON,
     480 features, columns: region, country
4. get_features("45f93e29-…", limit=3)
   → numberMatched: 289
     { "region": "Acklins",  "source_count": 7 }
     { "region": "Alabama",  "source_count": 8 }
     { "region": "Alajuela", "source_count": 2 }
```

And the honest failure. Anonymous `query` is refused, exactly as documented:

```
query(sql="SELECT 1 AS n", restrict_tables=["nonexistent"], row_limit=1)
→ isError: True
  Error executing tool query: GeoLens API 401 for /query/: Could not validate credentials
```

Bad ids are rejected client-side before any request goes out, which is worth knowing because it is a
different error than a 404:

```
get_features(dataset_id="not-a-uuid")
→ isError: True
  Error executing tool get_features: Invalid id (expected a UUID): 'not-a-uuid'
```

## Things that will bite you

Anonymous access sees published public data only. If the assistant comes back saying your own instance has
no datasets, check `GEOLENS_API_KEY` before you go looking at the catalog.

For `query`, a 401 means credentials are missing or invalid. A 403 means the
credential lacks access. Check the key scope and the user's `use_ai_chat`
permission in [Using query](https://docs.getgeolens.com/guides/sdk/mcp/#using-query).

On 1.37, `get_features` can return an estimated `numberMatched` for a large
bounding box without passing on the HTTP estimate marker. Use `aggregate`
with `"op": "count"` and the same bounds to request an exact count. A partial
bounding box covering more than 500,000 rows can return `422 too_wide`.
Narrow the bounds or omit them to count the whole dataset. See
[aggregate limits](https://docs.getgeolens.com/guides/sdk/mcp/#using-aggregate).

The unreleased 1.38 [MCP server](https://docs.getgeolens.com/guides/sdk/mcp/)
reports an older GeoLens server's marked estimate as `numberMatchedEstimate`.
The 1.38 GeoLens items route returns an exact `numberMatched`.

The version pin will go stale, and that is the trade. Without it, `uvx geolens-mcp` resolves the
latest release on every run, so the server can change under a session you have not touched. With
it, you stay put until you bump. `geolens-mcp` is released alongside GeoLens itself, so track your
instance: `https://your-instance/api/health` reports the version to match. A pin uv cannot resolve
fails loudly rather than quietly falling back.

Raster datasets have no features. `get_features` against one errors rather than returning an empty
collection; use `get_dataset_schema` to check `record_type` first.

## Source

The server is hand-maintained in the GeoLens repo at
[`mcp/geolens_mcp`](https://github.com/geolens-io/geolens/tree/main/mcp), published to PyPI as
[`geolens-mcp`](https://pypi.org/project/geolens-mcp/) under Apache-2.0. It wraps the `geolens`
Python SDK for auth and transport, and its tools call the same REST endpoints the web UI does.
