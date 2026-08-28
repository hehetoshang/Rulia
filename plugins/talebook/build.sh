#!/usr/bin/env bash
set -euo pipefail

plugin_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
version="$(node -p "require('${plugin_dir}/package.json').version")"
dist_dir="${plugin_dir}/dist"
archive="${dist_dir}/talebook.v${version}.zip"

rm -rf "${dist_dir}"
mkdir -p "${dist_dir}"
(
  cd "${plugin_dir}"
  zip -q -9 "${archive}" index.js package.json icon.png README.md
)
printf 'Built %s\n' "${archive}"
