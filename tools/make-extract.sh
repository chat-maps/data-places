#!/usr/bin/env bash
# The planet extract the places build reads (pbfs/chatmaps-areas.osm.pbf):
#
#   tools/make-extract.sh PLANET.osm.pbf OUT.osm.pbf
#
# The planet's objects that tools/osm-filters.mjs's filter matches, and what
# they refer to (relations' members, those relations' members in turn, ways'
# nodes), with tag-filter (https://github.com/cldellow/tag-filter; TAG_FILTER
# names it, default tag-filter on the PATH). Stock osmium makes the same file,
# more slowly:
#
#   osmium tags-filter -O PLANET.osm.pbf $(node tools/osm-filters.mjs) -o OUT.osm.pbf
set -euo pipefail
usage="usage: tools/make-extract.sh PLANET.osm.pbf OUT.osm.pbf"
planet=${1:?$usage}
out=${2:?$usage}
here=$(cd "$(dirname "$0")" && pwd)
mapfile -t filter < <(node "$here/osm-filters.mjs")
[ "${#filter[@]}" -gt 0 ] || { echo "no filter from tools/osm-filters.mjs" >&2; exit 1; }
"${TAG_FILTER:-tag-filter}" "$planet" "${filter[@]}" -o "$out.part"
mv "$out.part" "$out"
