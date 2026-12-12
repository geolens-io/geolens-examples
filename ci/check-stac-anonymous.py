# /// script
# requires-python = ">=3.12"
# dependencies = [
#     "pystac-client==0.9.1",
#     "rasterio==1.5.2",
# ]
# ///
"""Check the headers Rasterio actually sends when the shell supplies credentials."""

import os
import runpy
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

seen = []


class Asset(BaseHTTPRequestHandler):
    def do_HEAD(self):
        seen.append({name.lower() for name in self.headers})
        self.send_response(404)
        self.end_headers()

    do_GET = do_HEAD

    def log_message(self, *args):
        pass


with TemporaryDirectory() as directory, HTTPServer(("127.0.0.1", 0), Asset) as server:
    headers = Path(directory) / "headers"
    headers.write_text("X-Private: dummy\n")
    os.environ.update(
        GDAL_HTTP_HEADER_FILE=str(headers),
        GDAL_HTTP_HEADERS="X-Inline: dummy",
        GDAL_HTTP_COOKIE="test=dummy",
        GDAL_HTTP_USERPWD="user:dummy",
        GDAL_HTTP_AUTH="BASIC",
        NO_PROXY="127.0.0.1",
        no_proxy="127.0.0.1",
    )
    url = f"http://127.0.0.1:{server.server_port}/TCI.tif"
    script = Path(__file__).resolve().parents[1] / "python/stac-pixels.py"
    read_pixels = runpy.run_path(str(script))["read_pixels"]
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        read_pixels(url)
    except ValueError as error:
        if "404" not in str(error):
            raise
    finally:
        server.shutdown()
        thread.join()

if os.environ.get("GDAL_HTTP_HEADER_FILE") != str(headers):
    raise SystemExit("The example did not restore the caller's GDAL settings")
if not seen:
    raise SystemExit("Rasterio never contacted the test server")
for names in seen:
    if leaked := names & {"authorization", "cookie", "x-private", "x-inline"}:
        raise SystemExit(f"Unexpected HTTP headers on an anonymous asset read: {sorted(leaked)}")
print("Anonymous STAC asset read passed")
