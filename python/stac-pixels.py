# /// script
# requires-python = ">=3.12"
# dependencies = [
#     "pystac-client==0.9.1",
#     "rasterio==1.5.2",
# ]
# ///
"""Search the GeoLens demo and read a Sentinel-2 window. Run: uv run stac-pixels.py"""

import re
import sys

import rasterio
from pystac_client import Client
from pystac_client.exceptions import APIError
from pystac_client.stac_api_io import StacApiIO
from rasterio.enums import ColorInterp
from rasterio.errors import RasterioError
from rasterio.warp import transform
from rasterio.windows import Window

GEOLENS = "https://demo.getgeolens.com"
COLLECTION_TITLE = "Human World"
HARBOR_BBOX = (-74.09, 40.64, -73.99, 40.71)
LONGITUDE, LATITUDE = -74.045, 40.687  # Just south of Liberty Island.
SIZE = 64
RGB = (ColorInterp.red, ColorInterp.green, ColorInterp.blue)

# The demo links both public imagery and COGs whose downloads require a key.
# Open only Element 84's public Sentinel-2 true-color objects, with unsigned URLs.
PUBLIC_TCI = re.compile(
    r"https://e84-earth-search-sentinel-data\.s3\.us-west-2\.amazonaws\.com"
    r"/sentinel-2-c1-l2a/(?:[A-Za-z0-9_-]+/)+TCI\.tif"
)


def find_scene():
    stac_io = StacApiIO(timeout=20, max_retries=2)
    # Requests can pick up credentials from .netrc even with no auth argument.
    stac_io.session.trust_env = False
    catalog = Client.open(f"{GEOLENS}/api/stac/", stac_io=stac_io)
    collection = next((c for c in catalog.get_collections() if c.title == COLLECTION_TITLE), None)
    if collection is None:
        raise ValueError(f"STAC collection {COLLECTION_TITLE!r} is missing")

    search = catalog.search(method="GET", collections=[collection.id], bbox=HARBOR_BBOX)
    for item in search.items():
        asset = item.assets.get("data")
        if not asset or not PUBLIC_TCI.fullmatch(asset.href) or not item.bbox:
            continue
        # A bbox search also returns scenes that only touch the harbor's edge.
        west, south, east, north = item.bbox
        if west < LONGITUDE < east and south < LATITUDE < north:
            return item, asset.href
    raise ValueError(f"No public Sentinel-2 data asset covers the sample point in {COLLECTION_TITLE!r}")


def main():
    item, href = find_scene()
    print(f"STAC item {item.id} ({item.properties.get('title', COLLECTION_TITLE)})")
    print(f"Source {href}")

    # GDAL reads GeoTIFF blocks over HTTP ranges and skips sibling-file probes.
    with rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
        GDAL_HTTP_NETRC="NO",
        GDAL_HTTP_HEADERS="",
        GDAL_HTTP_CONNECTTIMEOUT="10",
        GDAL_HTTP_TIMEOUT="20",
    ):
        with rasterio.open(href, driver="GTiff") as source:
            if not source.crs or source.colorinterp[:3] != RGB or source.dtypes[:3] != ("uint8",) * 3:
                raise ValueError("Expected a georeferenced 8-bit RGB GeoTIFF")

            x, y = transform("EPSG:4326", source.crs, [LONGITUDE], [LATITUDE])
            row, col = source.index(x[0], y[0])
            window = Window(col - SIZE // 2, row - SIZE // 2, SIZE, SIZE)
            if not (0 <= window.col_off <= source.width - SIZE
                    and 0 <= window.row_off <= source.height - SIZE):
                raise ValueError("The harbor window falls outside the raster")
            pixels = source.read((1, 2, 3), window=window, masked=True)
            print(f"{SIZE}×{SIZE} pixels at ({LONGITUDE}, {LATITUDE}) in {source.crs}")

    print(f"{'band':<6} {'valid':>5} {'min':>5} {'max':>5} {'mean':>7}")
    has_variation = False
    for color, band in zip(RGB, pixels):
        values = band.compressed()
        if not values.size:
            raise ValueError(f"The harbor window has no valid {color.name} pixels")
        low, high = values.min(), values.max()
        has_variation = has_variation or low < high
        print(f"{color.name:<6} {values.size:>5} {low:>5} {high:>5} {values.mean():>7.2f}")
    if not has_variation:
        raise ValueError("Every band in the harbor window is constant")


if __name__ == "__main__":
    try:
        main()
    except (APIError, RasterioError, ValueError) as error:
        sys.exit(f"STAC pixel read failed: {error}")
