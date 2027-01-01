# Python: read a GeoLens catalog

Run any script with [uv](https://docs.astral.sh/uv/). It reads the inline
dependencies and creates a temporary environment.

| script | route | use it when |
| --- | --- | --- |
| [`analyze.py`](analyze.py) | OGC API - Features over plain HTTP | the client has to be a standards client, or the language is not Python |
| [`sdk-catalog.py`](sdk-catalog.py) | the [`geolens`](https://pypi.org/project/geolens/) package ([Python SDK guide](https://docs.getgeolens.com/guides/sdk/python/)) | the language *is* Python and you want typed models |
| [`dcat-harvest.py`](dcat-harvest.py) | the DCAT 3, GeoDCAT-AP and DCAT-US 3.0 feeds ([catalog feeds](https://docs.getgeolens.com/guides/api/ogc/#dcat-catalog-feeds)) | you are building a harvester, or feeding a portal that reads DCAT |
| [`stories-dashboards.py`](stories-dashboards.py) | the `geolens` package: stories, maps and the aggregate route | you want the numbers behind a [dashboard](https://docs.getgeolens.com/guides/user/dashboards/) |
| [`stac-pixels.py`](stac-pixels.py) | STAC Item Search and a public cloud-optimized GeoTIFF | you want to sample satellite imagery over a study area |

The docs weigh those routes against the CLI and the MCP server under
[CLI vs SDK vs MCP vs raw API](https://docs.getgeolens.com/guides/sdk/#cli-vs-sdk-vs-mcp-vs-raw-api).

```bash
uv run analyze.py
uv run sdk-catalog.py
uv run dcat-harvest.py
uv run stories-dashboards.py
uv run stac-pixels.py
```

The scripts contact the demo anonymously, even if your shell has a key.
For scripts that support private data, set `GEOLENS_INSTANCE` to the final site
root and supply `GEOLENS_API_KEY` through your environment.
See [API keys](https://docs.getgeolens.com/guides/api/auth/#api-keys).

## analyze.py: measure a network with GeoPandas

Reads two collections from the GeoLens demo, measures the NYC subway in a metric
CRS, joins stations to service lines spatially, and renders `subway.png`.

![The NYC subway network rendered by analyze.py](subway-preview.png)

```
Reading https://demo.getgeolens.com ...

                          NYC SUBWAY
--------------------------------------------------------------
  services                    29
  stations                   496
  line geometry            730.9 km   (29 service geometries summed)
  after dissolve           562.1 km   (coincident parts merged)
  measured in         EPSG:32618

  ADA accessible             163   (33% of stations)
  partly accessible            9

  stations by borough
    Brooklyn            169   ############################
    Manhattan           153   ##########################
    Queens               83   ##############
    Bronx                70   ############
    Staten Island        21   ####

  longest services
                 km  parts  stops  stops/km  name
    A          56.5      6     74      1.31  8 Avenue Express
    SIR        54.0    133     21      0.39  Staten Island Railway
    F          44.0      1     59      1.34  6 Avenue Local
    D          41.6      2     58      1.39  6 Avenue Express
    2          41.0      2     73      1.78  7 Avenue Express

  SIR carries 133 parts against a median of 2: it is
  digitized track by track while the lettered services are single
  centerlines. Two conventions in one column, so 'km' is the length
  of the drawn geometry, not the length of the route.
--------------------------------------------------------------
  wrote subway.png
```

That last note matters as much as the map. The numbers are real, so they carry the
quirks of the source data, and the script prints the evidence for its own caveat
instead of asking you to trust a tidy figure.

Point it at your own instance with arguments, or `GEOLENS_INSTANCE` (the site root;
the script adds `/api`, and the CLI and MCP server read the same variable with or
without that suffix):

```bash
uv run analyze.py https://geolens.example.com
uv run analyze.py https://geolens.example.com <lines-id> <stations-id>
```

### What it shows

**The items endpoint returns plain GeoJSON.** `GET /api/collections/{id}/items`
hands back a `FeatureCollection`, so `gpd.GeoDataFrame.from_features()` is the whole
adapter. Collection ids are dataset UUIDs; list them at `GET /api/collections`.

**Follow the next link until it disappears.** Both demo collections fit in
one request at `limit=2000`. For larger collections the script follows the
[OGC API Features](https://docs.getgeolens.com/guides/api/ogc/#ogc-api---features)
`rel="next"` URL as returned. From GeoLens 1.38.0 the server uses `after_gid`
only for unsorted results with unique IDs and offsets otherwise. On 1.37 a
sorted request pages by offset. The script remembers each URL and raises
if it sees the same page twice. With a stub server linking back to the same
page, the unguarded version made 9,436 requests in four seconds. The
guarded one stops after one.

**A response that is not a FeatureCollection says so.** `payload["features"]` on a
body without that key is a bare `KeyError` several frames from the cause. The script
checks first and names the URL and the keys it did get.

**Transient failures are retried, wrong requests are not.** The demo is one shared
machine on the public internet, and it occasionally answers 502 or times out with
nothing wrong at either end. Those, and a 429 rate limit, get three attempts with
a widening gap. Any other 4xx gets none: retrying a bad request only asks the
same wrong question again.

**Pagination stays on your instance.** With a key set for your instance, the
script rejects cross-origin next links and redirects.

**Measurements happen in a projected CRS.** Lengths taken on EPSG:4326 are in
degrees and mean nothing. The script reprojects to UTM 18N once, then everything
downstream is metres.

## sdk-catalog.py: find a dataset, then take a slice of it

Asks the catalog a plain-language question, reads the column schema GeoLens
inferred for whatever comes back, counts a CQL2-filtered slice through the OGC
items route, and pulls the same slice into GeoPandas through the export route.
It takes four SDK calls and never assembles a URL. Each call is the
`sync_detailed` form, so the status code arrives with the parsed body; the
[Python SDK guide](https://docs.getgeolens.com/guides/sdk/python/#first-call)
covers the `sync`, `sync_detailed` and `asyncio` variants.

```
Reading https://demo.getgeolens.com ...

                       GEOLENS CATALOG
--------------------------------------------------------------
  asked for           'every space rock ever recovered on this planet'
  matched                      1   record

  Meteorite Landings (Meteoritical Society)
    id                c17f7df9-936e-4268-96d3-9e199fe04f81
    features              32,186   MULTIPOINT
    license           NASA open data (public domain)

  columns as GeoLens read them
    name         character varying  label
    recclass     character varying  categorical
    mass_kg      double precision   measure       in kilograms
    year         integer            temporal
    fall         character varying  categorical
    geom         MULTIPOINT         geometry

  filter              mass_kg > 1000   (evaluated in PostGIS, both lanes)
  numberMatched               51   items route, filter= as CQL2
  downloaded                  51   of 32,186 features, 11.1 KB   export route, where= condition

  heaviest recoveries
      tonnes  year  name                      class
        60.0  1920  Hoba                      Iron, IVB
        58.2  1818  Cape York                 Iron, IIIAB
        50.0  1575  Campo del Cielo           Iron, IAB-MG
        30.0  1891  Canyon Diablo             Iron, IAB-MG
        28.0  1898  Armanty                   Iron, IIIE
        26.0  1836  Gibeon                    Iron, IVA
        24.3  1852  Chupaderos                Iron, IIIAB
        24.0  1911  Mundrabilla               Iron, IAB-ung

  489 tonnes across 51 recoveries, of which 5 were
  watched coming down. The rest were found later, which is why the
  map of meteorite finds is really a map of where people look.
--------------------------------------------------------------
```

### What it shows

**Search matches meaning, not words.** `every space rock ever recovered on this planet` finds
*Meteorite Landings* even though none of those words is in the title. GeoLens
embeds each record's text at ingest and searches the vectors, so the query is a
description of the data rather than a guess at its filename.

**The catalog knows what its columns are.** `list_attributes` returns more than
names and types. `semantic_role` is the profiler's read on what each column is for
(label, measure, temporal, categorical, geometry), and `units` is what it found the
numbers to be in. Reading that is what tells you the filter should be on `mass_kg`,
and that the values are kilograms rather than grams.

**The filter runs in PostGIS, on two routes.** `where="mass_kg > 1000"` is one
filter condition on the dataset's own columns, evaluated server-side by the export route
(from GeoLens 1.35.0 it takes one condition in a stated filter language, not SQL; see
[Bbox + attribute filters at export time](https://docs.getgeolens.com/guides/user/exports/#bbox--attribute-filters-at-export-time)). The
51 rows that match arrive as 11 KB; the same export without the filter is 6.7 MB
and 32,186 rows. Pulling a whole dataset down to throw most of it away is the
usual way this goes wrong, and one argument avoids it. From GeoLens 1.16.0 the
OGC items route evaluates the same text as CQL2 (`filter=`, with `filter-lang`
defaulting to `cql2-text`), so the script counts the slice there first with
`limit=1`. It checks exact counts against the export. On 1.37 the server
can mark an estimate with `X-GeoLens-Number-Matched: estimated`, which the
script labels and skips in that check. From 1.38.0 the items route returns
an exact `numberMatched`.

`format_` also takes `gpkg`, `parquet`, `shp`, `csv`, `fgb` and `pmtiles`, and
`kml` and `kmz` on a server at v1.33.0 or newer; the
[export formats table](https://docs.getgeolens.com/guides/user/exports/#export-formats)
is the full list.

From GeoLens 1.19.0 (geolens#1878) string comparisons work the same way:
`where="fall = 'Fell'"` exports the 1,096 recoveries somebody saw fall, and the
items route takes the same text as CQL2. Older servers read the quoted value as
a column name and answer `400 Unknown column: Fell`, so filter strings in pandas
there.

**Errors arrive typed.** A rejected filter parses into a `ProblemDetail` (RFC 9457),
so the reason is `response.parsed.detail`, an attribute rather than a blob of JSON
you decode by hand at the call site.

## dcat-harvest.py: read the catalog as DCAT

The script pages through all three [catalog feeds](https://docs.getgeolens.com/guides/api/ogc/#dcat-catalog-feeds)
and compares dataset identifiers. DCAT-US 3.0 uses `dataset` and `identifier`
where the other two feeds use `dcat:dataset` and `dcterms:identifier`.
It tallies licences and download formats from the DCAT 3 feed with the
Python standard library.

```
Reading https://demo.getgeolens.com ...

                         DCAT HARVEST
--------------------------------------------------------------
  catalog             GeoLens Dataset Catalog
  DCAT 3 datasets       42
  GeoDCAT-AP            42   same identifiers
  DCAT-US 3.0           42   same identifiers

  licences            22 distinct, most common
       8  Open Data Commons PDDL 1.0
       6  Natural Earth (public domain)
       4  Copernicus Sentinel data (ESA), free and open

  datasets offering each format
    3dtiles 1  cog 2  copc 1  csv 32  fgb 32  geojson 32  gpkg 32  parquet 32  pbf 32  pmtiles 32  png 8  shp 32

  first 5 by title
    Amsterdam Canal Buildings (3DBAG 3D Tiles)
      3DBAG (CC BY 4.0)
      3dtiles
    Atlantic Basin Regions (Natural Earth admin-1)
      Natural Earth (public domain)
      gpkg, geojson, shp, parquet, csv, fgb, pmtiles, pbf
    Atlantic Hurricane Tracks (HURDAT2, majors since
      NOAA NHC HURDAT2 (US public domain)
      gpkg, geojson, shp, parquet, csv, fgb, pmtiles, pbf
    Autzen Stadium Classified Point Cloud (COPC)
      PDAL/data sample (CC BY 4.0)
      copc
    Cambridge Address Points
      Open Data Commons PDDL 1.0
      gpkg, geojson, shp, parquet, csv, fgb, pmtiles, pbf
--------------------------------------------------------------
```

The demo's CDN answers 403 to urllib's default `User-Agent`, so the script sends
its own.

## stories-dashboards.py: recompute a dashboard

The script pages through published stories and maps. It picks the largest dashboard
with a count indicator and a categorical count chart on the same unfiltered layer.
It groups blank text with nulls, as the chart does, and skips date buckets,
saved filters and widgets tied to the map view. On the demo it checks that the
zoning groups add up to the parcel count and computes land area with `stats`.
Request bodies come from the generated models, which follow the
[aggregate operation](https://docs.getgeolens.com/guides/api/reference/operations/aggregate_endpoint_datasets__dataset_id__aggregate__post/)
in the API reference.

```
Reading https://demo.getgeolens.com ...

                    STORIES AND DASHBOARDS
--------------------------------------------------------------
  published stories      4
     9 chapters  Cambridge's Open Data in GeoLens
     6 chapters  New York, From Orbit to the Street Tree
     5 chapters  A Century of Manhattan's Skyline
     3 chapters  Where the Atlantic's Major Hurricanes Go

  dashboards             4
   *11 widgets  Cambridge Open Data: Land and Zoning in Numbers
     9 widgets  Cambridge Open Data: Street Tree Operations
     7 widgets  Earthquake Dashboard: USGS M2.5+ Snapshot
     5 widgets  Manhattan Skyline Dashboard

  whole-layer widgets only (no filters or map bounds): Cambridge Open Data: Land and Zoning in Numbers
  Parcels                                                12,920   count
  Land area of all parcels (sq ft)                  153,763,515   stats
  Parcels by zoning district: first 6 groups of join_zone_type
      10,202  C-1
         272  OS
         246  CAM-6
         207  BB
         199  BA
         166  BA-1
       1,628  other

  Entire dataset: Cambridge Street Trees, column sitetype
    default             '' 2,482   null 18
    blank_text_as_null  null 2,500
--------------------------------------------------------------
```

The final comparison uses the entire dataset. It takes a column name from a
chart and queries it twice to show how `blank_text_as_null` combines empty
strings and nulls. The chart itself may cover a smaller area.

## stac-pixels.py: sample Sentinel-2 imagery over New York Harbor

`uv run stac-pixels.py` searches the demo's *Human World* collection by
bounding box with `pystac-client`. It opens the matching item's `data` asset,
a public Sentinel-2 true-color GeoTIFF from Element 84. The scene and its pixel
values can change when the demo is reseeded. The script ignores local GDAL
credentials and HTTP settings for the public read.

Rasterio projects the sample point from longitude and latitude into the CRS
recorded in the GeoTIFF. It reads a 64×64-pixel window using HTTP byte ranges
and reports the raw 8-bit values for each color band, excluding masked pixels.

Output from the live demo on 2026-12-12, with the asset URL omitted here.

```text
STAC item bf1a8df1-5e8f-4f75-9547-038343f37a97 (Sentinel-2 TCI S2A_T18TWL_20260829T155705_L2A)
64×64 pixels at (-74.045, 40.687) in EPSG:32618
band   valid   min   max    mean
red     4096    16   255   41.19
green   4096    30   255   54.63
blue    4096    13   255   43.90
```

## ogr2ogr one-liners

Verified against the live demo with GDAL 3.13.0.

Pull a collection straight from the items URL into a GeoPackage. The GeoJSON driver
reads the URL directly, no `/vsicurl/` prefix:

```bash
ogr2ogr -f GPKG stations.gpkg \
  "https://demo.getgeolens.com/api/collections/4e7cba4c-4caa-4609-b5c4-3c6cd252697c/items?limit=2000" \
  -nln stations
```

```
$ ogrinfo -so stations.gpkg stations
Layer name: stations
Geometry: Multi Point
Feature Count: 496
Extent: (-74.251961, 40.512764) - (-73.755405, 40.903125)
ada: Integer (0.0)
borough: String (0.0)
division: String (0.0)
stop_name: String (0.0)
structure: String (0.0)
daytime_routes: String (0.0)
```

The per-dataset export endpoint serves whole datasets in other formats. GeoPackage
needs no conversion at all:

```bash
curl -o stations.gpkg \
  "https://demo.getgeolens.com/api/datasets/4e7cba4c-4caa-4609-b5c4-3c6cd252697c/export?format=gpkg"
```

For the other formats (`geojson`, `parquet`, `shp`, `csv`), convert locally:

```bash
curl -o lines.geojson \
  "https://demo.getgeolens.com/api/datasets/39e1319e-54ad-4431-9efc-f5eef7910fdb/export?format=geojson"
ogr2ogr -f GPKG lines.gpkg lines.geojson -nln subway_lines   # Feature Count: 29
```

You can also read the export endpoint in place, from GeoLens v1.14.0 on. `/vsicurl/`
opens with a HEAD request to negotiate byte ranges; that route used to answer HEAD
with 405 and GDAL sat there waiting. It now answers 200 with `Accept-Ranges: bytes`
and serves ranges as 206, so this opens in about two seconds:

```bash
ogrinfo -so "/vsicurl/https://demo.getgeolens.com/api/datasets/4e7cba4c-4caa-4609-b5c4-3c6cd252697c/export?format=gpkg"
```

GDAL warns that the URL carries no `.gpkg` extension, then opens it anyway. Against
an instance older than v1.14.0, download first. A plain GET of the geojson URL above
returns 10 MB in about 2.5 seconds.

For a private dataset, set `GEOLENS_INSTANCE` to the final URL of your own site
and `DATASET_ID` to your collection ID. Check the host before running this
command. GDAL sends the header to the URL you supply.

```bash
GDAL_HTTP_HEADERS="X-Api-Key: ${GEOLENS_API_KEY:?Set a read-only key}" \
  ogr2ogr -f GPKG stations.gpkg \
  "${GEOLENS_INSTANCE:?Set your private instance}/api/collections/${DATASET_ID:?Set a collection ID}/items?limit=2000"
```

## Pinned versions

`analyze.py` pins `geopandas==1.1.4`, `httpx==0.28.1`, `matplotlib==3.11.1`,
the current releases on 2026-08-28; `sdk-catalog.py` pins `geolens==1.38.0`,
the current release, and `geopandas==1.1.4`. `sdk-catalog.py` was re-run
against the live demo (serving 1.38.0) on 2027-01-01.
`requires-python = ">=3.11"` comes from matplotlib 3.11, the strictest
floor for those two scripts. `stac-pixels.py` pins `pystac-client==0.9.1` and
`rasterio==1.5.2`, which requires Python 3.12 or newer.

Direct pins are not a lockfile. The transitive stack (shapely, pyproj, pandas,
numpy, attrs) floats, so two runs a month apart resolve different builds
underneath. If you need the exact tree back, `uv lock --script analyze.py` writes a
universal `analyze.py.lock` that `uv run` picks up on its own. Neither lock is
committed here: at 216 KB it is twenty times the script it locks, and these examples
are meant to stay one readable file each.

Data: MTA via [data.ny.gov](https://data.ny.gov) and the Meteoritical Society via
NASA Open Data, served by the GeoLens demo.
