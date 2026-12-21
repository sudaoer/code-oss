#!/usr/bin/env bash
set -euo pipefail

root=$PWD
source_dir=$(realpath "${VSCODE_DIR:?}")
[[ ${BUILD_SOURCEVERSION:?} =~ ^[0-9a-f]{40}$ ]]
export VSCODE_QUALITY=stable VSCODE_ARCH=riscv64

cd "$source_dir"
git apply "$root/scripts/server/reh.patch"
trap 'git apply --reverse "$root/scripts/server/reh.patch"' EXIT
pnpm run gulp vscode-reh-linux-riscv64-min

server="$(dirname "$source_dir")/vscode-reh-linux-riscv64"
cp LICENSE.txt ThirdPartyNotices.txt "$server/"
mkdir -p "$root/.work"
mkdir "$root/.work/server"
tar -C "$server" \
  --exclude='./extensions/ms-vscode.js-debug/src/win32-app-container-tokens.*.node' \
  -cf - . | tar -C "$root/.work/server" -xf -
