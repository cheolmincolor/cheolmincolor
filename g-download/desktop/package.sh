#!/usr/bin/env bash
# Builds the G-Download desktop app for each target: the Electron app with its
# own yt-dlp and ffmpeg inside, zipped and ready to hand out.
#
#   bash package.sh                         # macOS: Apple Silicon and Intel
#   TARGETS="linux-x64" bash package.sh     # one target
#   OUT=/some/folder bash package.sh        # where the results go (default: dist)
#
# Works on Linux and macOS. Needs Node.js, curl, gzip and zip.
set -euo pipefail
cd "$(dirname "$0")"

VERSION=$(node -p "require('./package.json').version")
OUT=${OUT:-dist}
TARGETS=${TARGETS:-"darwin-arm64 darwin-x64"}
FFMPEG_RELEASE=b6.1.1   # github.com/eugeneware/ffmpeg-static: one-file ffmpeg builds
CACHE=${CACHE:-.tools-cache}
mkdir -p "$OUT" "$CACHE"
OUT=$(cd "$OUT" && pwd)

[ -d node_modules/electron ] || npm ci

fetch() { # url file: download once, keep in the cache
  [ -s "$2" ] && return 0
  curl -fsSL --retry 3 -o "$2.tmp" "$1"
  mv -f "$2.tmp" "$2"
}

# yt-dlp: always the newest, because YouTube changes often
fetch https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos "$CACHE/yt-dlp-darwin"
fetch https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux "$CACHE/yt-dlp-linux"

for target in $TARGETS; do
  os=${target%-*}; arch=${target#*-}
  echo "── $target"

  # 1. the tools for this platform
  rm -rf tools && mkdir tools
  cp "$CACHE/yt-dlp-$os" tools/yt-dlp
  fetch "https://github.com/eugeneware/ffmpeg-static/releases/download/$FFMPEG_RELEASE/ffmpeg-$os-$arch.gz" "$CACHE/ffmpeg-$os-$arch.gz"
  gzip -dc "$CACHE/ffmpeg-$os-$arch.gz" > tools/ffmpeg
  chmod 755 tools/yt-dlp tools/ffmpeg

  # 2. the app: code in app.asar, tools next to it in the resources folder
  npx electron-packager . G-Download --platform="$os" --arch="$arch" --out="$OUT" --overwrite \
    --asar --extra-resource=tools --icon=build/icon \
    --app-bundle-id=app.gdownload.desktop --app-version="$VERSION" \
    --app-category-type=public.app-category.utilities --extend-info=build/mac-info.plist \
    --ignore='^/(dist|tools|test|\.tools-cache|package\.sh|make-release\.mjs|RELEASE_NOTES\.md|README\.md)($|/)' --ignore='^/build/(?!icon\.png$).+' --quiet
  rm -rf tools

  # 3. zip it
  dir="$OUT/G-Download-$os-$arch"
  if [ "$os" = darwin ]; then
    # Apple Silicon refuses to run code without a signature. An "ad-hoc"
    # signature needs no Apple account and is enough to run the app.
    if [ "$(uname)" = Darwin ]; then
      codesign --force --deep --sign - "$dir/G-Download.app"
    elif command -v rcodesign >/dev/null; then
      rcodesign sign "$dir/G-Download.app" >/dev/null 2>&1 || { echo "   signing failed" >&2; exit 1; }
    else
      echo "   warning: rcodesign not found, app left unsigned. It may not run on Apple Silicon." >&2
    fi
    zip="$OUT/G-Download-$VERSION-mac-$arch.zip"
    rm -f "$zip"; (cd "$dir" && zip -qry "$zip" G-Download.app)   # -y keeps the symlinks inside the app
  else
    name="G-Download-$VERSION-$os-$arch"
    rm -rf "${OUT:?}/$name" "$OUT/$name.zip"; mv "$dir" "$OUT/$name"
    (cd "$OUT" && zip -qry "$name.zip" "$name")
    zip="$OUT/$name.zip"
  fi
  echo "   $(du -h "$zip" | cut -f1)  $zip"
done
