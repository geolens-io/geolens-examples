# GeoLens Examples

[![Verify examples](https://github.com/geolens-io/geolens-examples/actions/workflows/verify.yml/badge.svg)](https://github.com/geolens-io/geolens-examples/actions/workflows/verify.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Connect your tools to a [GeoLens](https://github.com/geolens-io/geolens) spatial data catalog.

**[Open the live gallery](https://geolens-io.github.io/geolens-examples/)** or
[search for meteorites](https://geolens-io.github.io/geolens-examples/search/catalog.html)
on the public demo. No account or install required.

<p align="center">
  <a href="https://geolens-io.github.io/geolens-examples/search/catalog.html"><img src="assets/search-catalog.jpg" width="32%" alt="Search results for space rocks alongside a map of meteorite landings" /></a>
  <a href="qgis/"><img src="assets/qgis-window.jpg" width="32%" alt="NYC subway lines and stations in QGIS" /></a>
  <a href="https://geolens-io.github.io/geolens-examples/embed/iframe.html"><img src="assets/embed-iframe.jpg" width="32%" alt="Restless Earth map embedded in a web page" /></a>
</p>

## Running the browser examples

To edit a map locally, serve the repository over HTTP so the browser can load map workers and tile archives.

```bash
git clone https://github.com/geolens-io/geolens-examples.git
cd geolens-examples
python3 -m http.server 8000
```

Open [the local gallery](http://localhost:8000/) or [the subway map](http://localhost:8000/maplibre/features.html).
Pick **1 Av (L)** from the station list to see its daytime route and source data.
To try a local edit, change `"circle-color"` in [maplibre/features.html](maplibre/features.html)
from `"#ffd166"` to `"#ff66cc"`, save and reload. The station dots turn pink.
The data still comes from the demo. Browser examples need no build step.

If you copy [the COPC viewer](copc/), keep its WebAssembly decoder and license beside the HTML.
The [static PMTiles page](maplibre/pmtiles.html) needs its [tile archive](maplibre/subway-lines.pmtiles) too.

**Python quickstart**

With [uv](https://docs.astral.sh/uv/) installed, run `uv run python/analyze.py`
from the repository root. It joins stations to subway lines and writes `subway.png`.

## Examples

Select a task to see the source code. **Live** opens the working example.

[Maps](#maps) · [Search and embeds](#search-and-embeds) · [Python and SQL](#python-and-sql) ·
[Notebooks](#notebooks) · [QGIS, MCP and CLI](#qgis-mcp-and-cli) · [Use your own instance](#using-your-own-geolens-instance)

### Maps

| Tool | Task and source | Run it |
| --- | --- | --- |
| MapLibre | [Inspect station GeoJSON by keyboard and open the sharing guide](maplibre/features.html) | [Live](https://geolens-io.github.io/geolens-examples/maplibre/features.html) |
| MapLibre | [Load the visible area and zoom out to clusters](maplibre/features-viewport.html) | [Live](https://geolens-io.github.io/geolens-examples/maplibre/features-viewport.html) |
| MapLibre | [Load a saved style and inspect Manhattan building heights](maplibre/saved-style.html) | [Live](https://geolens-io.github.io/geolens-examples/maplibre/saved-style.html) |
| MapLibre | [Draw vector tiles from PostGIS](maplibre/vector-tiles.html) | [Live](https://geolens-io.github.io/geolens-examples/maplibre/vector-tiles.html) |
| MapLibre | [Shade terrain and retry missing elevation tiles](maplibre/imagery.html) | [Live](https://geolens-io.github.io/geolens-examples/maplibre/imagery.html) |
| MapLibre | [Read a local PMTiles archive](maplibre/pmtiles.html) | [Live](https://geolens-io.github.io/geolens-examples/maplibre/pmtiles.html) |
| MapLibre | [Stream a live PMTiles export](maplibre/pmtiles-live.html) | [Live](https://geolens-io.github.io/geolens-examples/maplibre/pmtiles-live.html) |
| Leaflet | [Load GeoJSON with `L.geoJSON`](leaflet/features.html) | [Live](https://geolens-io.github.io/geolens-examples/leaflet/features.html) |
| Leaflet | [Draw cross-origin raster images](leaflet/imagery.html) | [Live](https://geolens-io.github.io/geolens-examples/leaflet/imagery.html) |
| OpenLayers | [Reproject features and zoom in on a station](openlayers/features.html) | [Live](https://geolens-io.github.io/geolens-examples/openlayers/features.html) |
| OpenLayers | [Zoom through cross-origin XYZ imagery](openlayers/imagery.html) | [Live](https://geolens-io.github.io/geolens-examples/openlayers/imagery.html) |
| ArcGIS Maps SDK | [Connect an `OGCFeatureLayer`](arcgis-js/features.html) | [Live](https://geolens-io.github.io/geolens-examples/arcgis-js/features.html) |
| ArcGIS Maps SDK | [Use a `WebTileLayer` URL template](arcgis-js/imagery.html) | [Live](https://geolens-io.github.io/geolens-examples/arcgis-js/imagery.html) |
| deck.gl and MapLibre | [Read a classified LiDAR overview from a COPC file](copc/autzen.html) | [Live](https://geolens-io.github.io/geolens-examples/copc/autzen.html) |
| CesiumJS | [Explore Amsterdam buildings in 3D Tiles](tiles3d/amsterdam.html) | [Live](https://geolens-io.github.io/geolens-examples/tiles3d/amsterdam.html) |

The viewport example follows paging links for meteorite landings until the view is complete
or it reaches 5,000 points. If a vector, elevation or cluster tile fails, choose
**Retry missing tiles** to fill gaps in the current view.

### Search and embeds

| Tool | Task and source | Run it |
| --- | --- | --- |
| MapLibre | [Search by phrase and filter by map extent](search/catalog.html) | [Live](https://geolens-io.github.io/geolens-examples/search/catalog.html) |
| `@geolens/sdk` 1.37.0 | [Inspect fields and download links for a vector dataset](typescript/catalog-map.html) | [Live](https://geolens-io.github.io/geolens-examples/typescript/catalog-map.html) |
| MapLibre | [Pick a STAC image by footprint and time](stac/browse.html) | [Live](https://geolens-io.github.io/geolens-examples/stac/browse.html) |
| HTML | [Embed a responsive map with its legend](embed/iframe.html) | [Live](https://geolens-io.github.io/geolens-examples/embed/iframe.html) |
| HTML | [Embed a published story](embed/story.html) | [Live](https://geolens-io.github.io/geolens-examples/embed/story.html) |

### Python and SQL

[Python walkthroughs](python/) and [DuckDB query notes](duckdb/) include sample output. Run commands from the repository root.

| Tool | Task and source | Run it |
| --- | --- | --- |
| GeoPandas | [Measure routes and plot a spatial join](python/analyze.py) | `uv run python/analyze.py` |
| `geolens` 1.37.0 | [Search, filter with CQL2 and export to GeoPandas](python/sdk-catalog.py) | `uv run python/sdk-catalog.py` |
| Python | [Compare DCAT 3, GeoDCAT-AP and DCAT-US 3.0 feeds](python/dcat-harvest.py) | `uv run python/dcat-harvest.py` |
| Python SDK | [List stories and recompute whole-layer dashboard counts](python/stories-dashboards.py) | `uv run python/stories-dashboards.py` |
| pystac-client and Rasterio | [Sample Sentinel-2 pixels over New York Harbor](python/stac-pixels.py) | `uv run python/stac-pixels.py` |
| DuckDB | [Join GeoParquet and GeoJSON in SQL](duckdb/query.py) | `uv run duckdb/query.py` |

### Notebooks

See the [notebook setup guide](leafmap/) for Jupyter and optional segmentation dependencies.

| Tool | Task and source | Run it |
| --- | --- | --- |
| leafmap | [Map features, CQL2 filters and raster tiles](leafmap/quickstart.ipynb) | `uv run --with jupyterlab --with ipykernel --with pip jupyter lab leafmap/quickstart.ipynb` |
| samgeo | [Find a Sentinel-2 scene and optionally segment its tiles](leafmap/samgeo.ipynb) | `uv run --with jupyterlab --with ipykernel --with pip jupyter lab leafmap/samgeo.ipynb` |

### QGIS, MCP and CLI

The CLI example validates locally. Previewing or applying the manifest requires your own instance and credentials.

| Tool | Task and source | Run it |
| --- | --- | --- |
| QGIS | [Open the project or add this OGC API connection](qgis/) | `https://demo.getgeolens.com/api/` |
| MCP | [Connect Claude Code or choose another client](mcp/) | `claude mcp add geolens -e GEOLENS_INSTANCE=https://demo.getgeolens.com -e GEOLENS_API_KEY= -e GEOLENS_TOKEN= -- uvx geolens-mcp@1.37.0` |
| `geolens-cli` 1.37.0 | [Validate a catalog manifest offline](cli/) | `uvx --from geolens-cli==1.37.0 geolens validate cli/geolens.yaml` |

## OGC API Features or vector tiles

Use [features](maplibre/features.html) when you need individual attributes. For larger collections,
[load the current view](maplibre/features-viewport.html) and follow `rel="next"` until it disappears.
On GeoLens 1.37, a large filtered [OGC API Features](https://docs.getgeolens.com/guides/api/ogc/#ogc-api---features)
query can return an estimated `numberMatched`. The unreleased 1.38 server counts matches
exactly on that route. Native REST feature counts can still be estimates.
For smooth panning across a large dataset, start with [vector tiles](maplibre/vector-tiles.html).

## Using your own GeoLens instance

- In a browser example, change `GEOLENS` or replace the embed URL. In Python, DuckDB and the notebooks,
  set `GEOLENS_INSTANCE` to the site root, such as `https://geolens.example.com`, without `/api`.
  The [Sentinel-2 script](python/stac-pixels.py) uses the public demo and Element 84 imagery only.
- Find your dataset IDs at `/api/collections`. Replace demo IDs, table names and share links.
  Adapt the example's fields, filters and map bounds to your data.
- Check `/api/health` and match your clients to that release. Basic map examples target v1.13.0 or newer,
  live PMTiles v1.16.1 or newer, COPC and 3D Tiles v1.21.0 or newer, and cluster tiles v1.27.0 or newer.

## Authenticating against your own instance

The demo examples run anonymously. Keep credentials out of static HTML, URLs and version control.

- For private reads in [Python](python/), [DuckDB](duckdb/) or [notebooks](leafmap/), set
  `GEOLENS_INSTANCE` and supply a `read_only` key through `GEOLENS_API_KEY`. The examples ignore keys on the public demo.
- For browser apps, scope request headers to your instance. See the [TypeScript example](typescript/)
  and [authentication guide](https://docs.getgeolens.com/guides/api/auth/) for credential order and CORS.
- Follow the client-specific instructions for [QGIS](qgis/), [MCP](mcp/) or [CLI publishing](cli/).

### Signed tile tokens

For private tiles in a client that cannot send headers, have your server mint a
[signed tile token](https://docs.getgeolens.com/guides/api/ogc/#tile-endpoints) and renew it before `expires_in` elapses.

## GeoLens in 10 minutes

1. [Install GeoLens](https://docs.getgeolens.com/guides/quickstart/install/) or explore the [demo maps](https://demo.getgeolens.com/maps).
2. On your own instance, [preview and apply the Natural Earth manifest](cli/) to import countries and cities.
3. [Find a dataset](search/catalog.html), then [build a map](https://docs.getgeolens.com/guides/user/map-builder/) and style its layers.
4. Try [server-side analysis](https://docs.getgeolens.com/guides/user/analysis/) on your instance or [run a spatial join locally](python/analyze.py).
5. Save the map, create a share link and paste it into the [iframe example](embed/iframe.html).

## Verification and license

[CI](.github/workflows/verify.yml) checks that live pages load demo data and paint the map.
[Contributing](CONTRIBUTING.md) describes the checks for scripts, notebooks and workflows.

[MIT](LICENSE) covers the example code. Dataset and imagery rights remain with their sources.
Keep the attribution shown by each example when reusing data, tiles or screenshots.
