# /// script
# requires-python = ">=3.12"
# dependencies = [
#     "pystac-client==0.9.1",
#     "rasterio==1.5.2",
# ]
# ///
"""Search the GeoLens demo and read a Sentinel-2 window. Run: uv run stac-pixels.py"""

import os
import re
import sys

from pystac_client import Client
from pystac_client.exceptions import APIError
from pystac_client.stac_api_io import StacApiIO

GEOLENS = "https://demo.getgeolens.com"
COLLECTION_TITLE = "Human World"
HARBOR_BBOX = (-74.09, 40.64, -73.99, 40.71)
LONGITUDE, LATITUDE = -74.045, 40.687  # Just south of Liberty Island.
SIZE = 64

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


def read_pixels(href):
    # GDAL loads its config at import. A header file or saved login can
    # authenticate even when the asset URL is public and unsigned.
    keys = [key for key in os.environ if key.startswith("GDAL_HTTP_") or key == "GDAL_CONFIG_FILE"]
    saved = {key: os.environ.pop(key) for key in keys}
    try:
        os.environ["GDAL_CONFIG_FILE"] = os.devnull
        from rasterio.errors import RasterioError

        try:
            sample_window(href)
        except RasterioError as error:
            raise ValueError(f"Could not read the GeoTIFF: {error}") from error
    finally:
        os.environ.pop("GDAL_CONFIG_FILE", None)
        os.environ.update(saved)


def sample_window(href):
    import rasterio
    from rasterio.enums import ColorInterp
    from rasterio.warp import transform
    from rasterio.windows import Window

    rgb = (ColorInterp.red, ColorInterp.green, ColorInterp.blue)

    # GDAL reads GeoTIFF blocks over HTTP ranges and skips sibling-file probes.
    with rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
        GDAL_HTTP_NETRC="NO",
        GDAL_HTTP_CONNECTTIMEOUT="10",
        GDAL_HTTP_TIMEOUT="20",
    ):
        with rasterio.open(href, driver="GTiff") as source:
            if not source.crs or source.colorinterp[:3] != rgb or source.dtypes[:3] != ("uint8",) * 3:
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
    for color, band in zip(rgb, pixels):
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
        item, href = find_scene()
        print(f"STAC item {item.id} ({item.properties.get('title', COLLECTION_TITLE)})")
        print(f"Source {href}")
        read_pixels(href)
    except (APIError, OSError, ValueError) as error:
        sys.exit(f"STAC pixel read failed: {error}")
