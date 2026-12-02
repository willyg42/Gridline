#!/usr/bin/env bash
# Builds release archives locally into dist/ when CI is not available.
# Usage: scripts/package-release.sh v0.1.0
#
# Produces browser-based binaries for Windows and Linux (no C compiler needed)
# and the Windows desktop build. macOS binaries need cgo for the system
# keychain, so they are built by the release workflow on a macOS runner.
set -euo pipefail

version="${1:?usage: package-release.sh vX.Y.Z}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
rm -rf dist && mkdir -p dist

build() { # name goos goarch tags extra-ldflags binary
  local name="$1" goos="$2" goarch="$3" tags="$4" extra="$5" binary="$6"
  local dir="dist/$name"
  mkdir -p "$dir"
  GOOS="$goos" GOARCH="$goarch" CGO_ENABLED=0 go build -trimpath ${tags:+-tags "$tags"} \
    -ldflags "-s -w $extra -X main.version=$version" -o "$dir/$binary" .
  cp LICENSE NOTICE README.md "$dir/"
  if [ "$goos" = "windows" ]; then
    (cd dist && python -c "import shutil,sys; shutil.make_archive(sys.argv[1], 'zip', '.', sys.argv[1])" "$name")
  else
    (cd dist && tar -czf "$name.tar.gz" "$name")
  fi
  rm -rf "$dir"
}

build "gridline_${version}_windows_amd64" windows amd64 "" "" gridline.exe
build "gridline_${version}_windows_arm64" windows arm64 "" "" gridline.exe
build "gridline_${version}_linux_amd64" linux amd64 "" "" gridline
build "gridline_${version}_linux_arm64" linux arm64 "" "" gridline
build "gridline-desktop_${version}_windows_amd64" windows amd64 "desktop,production" "-H=windowsgui" gridline-desktop.exe

(cd dist && sha256sum *.zip *.tar.gz > checksums.txt)
ls -la dist
