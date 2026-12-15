#!/bin/sh
# Export the framed Wise Owl for the toolbar, page menu and offline pages.
# Development output only; approved runtime exports are never overwritten by default.
set -eu
artwork_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
export_dir=${1:-"$artwork_dir/exports"}
mkdir -p "$export_dir"
master="$artwork_dir/masters/wise-owl-tab.svg"
# Fit the 128-unit drawing into the store's central 96px square before rasterizing.
store_master=$(mktemp -d)
trap 'rm -f "$store_master/icon.svg"; rmdir "$store_master"' EXIT
sed -e '/<title>/a\
  <g transform="translate(16 16) scale(0.75)">
' -e 's|</svg>|</g></svg>|' "$master" > "$store_master/icon.svg"
for size in 16 32 128; do
  case "$size" in
    16) source_svg="$artwork_dir/masters/wise-owl-tab-16.svg" ;;
    32) source_svg="$master" ;;
    128) source_svg="$store_master/icon.svg" ;;
  esac
  sips -s format png -Z "$size" "$source_svg" --out "$export_dir/icon-$size.png"
done
