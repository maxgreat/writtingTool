#!/bin/sh
# Makes the .flatpak file from the .deb that CI builds:
#   packaging/linux/build-flatpak.sh <app.deb> <out.flatpak>
# It needs flatpak, and either flatpak-builder or the org.flatpak.Builder
# Flatpak, with the GNOME runtime and SDK named in the manifest installed.
# CI runs it in Flathub's container image, which has all of them.
set -eu

[ $# -eq 2 ] || { echo "usage: $0 <app.deb> <out.flatpak>" >&2; exit 2; }
deb=$1
out=$2
[ -f "$deb" ] || { echo "build-flatpak: no file $deb" >&2; exit 1; }

here=$(cd "$(dirname "$0")" && pwd)
icons="$here/../../src-tauri/icons"
app=io.github.maxgreat.writingtool

if command -v flatpak-builder >/dev/null 2>&1; then
  builder=flatpak-builder
elif flatpak info org.flatpak.Builder >/dev/null 2>&1; then
  builder="flatpak run org.flatpak.Builder"
else
  echo "build-flatpak: install flatpak-builder or the org.flatpak.Builder Flatpak" >&2
  exit 1
fi

# Not in /tmp: the org.flatpak.Builder Flatpak has its own /tmp and can't
# see the host's.
cache=${XDG_CACHE_HOME:-$HOME/.cache}
mkdir -p "$cache"
work=$(mktemp -d "$cache/build-flatpak.XXXXXX")
trap 'rm -rf "$work"' EXIT

# Everything the manifest names goes next to a copy of it.
mkdir "$work/src"
cp "$here/$app.yml" "$here/$app.desktop" "$here/$app.metainfo.xml" "$work/src/"
cp "$deb" "$work/src/writing-tool.deb"
cp "$icons/32x32.png" "$work/src/icon-32.png"
cp "$icons/128x128.png" "$work/src/icon-128.png"
cp "$icons/128x128@2x.png" "$work/src/icon-256.png"
cp "$icons/icon.png" "$work/src/icon-512.png"

# rofiles-fuse needs FUSE, which containers often lack; the module only
# copies files, so going without it costs nothing.
$builder --force-clean --disable-rofiles-fuse --default-branch=stable \
  --state-dir="$work/state" --repo="$work/repo" \
  "$work/build" "$work/src/$app.yml"

# Whoever installs the file gets the GNOME runtime from Flathub if they lack it.
mkdir -p "$(dirname "$out")"
flatpak build-bundle --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo \
  "$work/repo" "$out" "$app" stable
echo "build-flatpak: made $out"
