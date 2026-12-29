#!/usr/bin/env bash
# The release dispatch polls this probe. Each verification of the pin branch
# checks it again against the version in that checkout.
set -eo pipefail

version=${1:-$(grep -oE 'geolens-cli==[0-9]+\.[0-9]+\.[0-9]+' cli/github-actions.yml | head -n 1)}
version=${version#geolens-cli==}
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Missing or invalid release version" >&2; exit 1; }

get() {
  curl -fsS --max-time 20 -A geolens-examples-release-dispatch "$1"
}

for package in geolens geolens-cli geolens-mcp; do
  get "https://pypi.org/pypi/$package/$version/json" |
    jq -e --arg v "$version" '.info.version == $v and any(.urls[]; .yanked == false)' >/dev/null ||
    { echo "PyPI does not serve $package $version" >&2; exit 1; }
done
get "https://registry.npmjs.org/@geolens/sdk/$version" |
  jq -e --arg v "$version" '.version == $v and (.dist.tarball | strings | length > 0)' >/dev/null ||
  { echo "npm does not serve @geolens/sdk $version" >&2; exit 1; }
get https://demo.getgeolens.com/api/health |
  jq -e --arg v "$version" '.version == $v and .status == "healthy"' >/dev/null ||
  { echo "The demo must report a healthy GeoLens $version" >&2; exit 1; }
