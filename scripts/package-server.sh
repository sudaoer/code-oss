#!/usr/bin/env bash
set -euo pipefail

name=code-oss-reh-linux-riscv64
mkdir -p dist
mkdir ".work/$name"
cp -a .work/server/. .work/native/{node,node_modules} ".work/$name/"
cp .work/native/LICENSE.node ".work/$name/LICENSE.node.txt"
printf '\n' >> ".work/$name/ThirdPartyNotices.txt"
cat .work/native/ThirdPartyNotices.native.txt >> ".work/$name/ThirdPartyNotices.txt"
node scripts/server/runtime.mjs ".work/$name" .work/native/node-version.txt
node scripts/server/verify.mjs ".work/$name" "${BUILD_SOURCEVERSION:?}"
node scripts/verify-distribution.mjs reh ".work/$name"
tar --sort=name --owner=0 --group=0 --numeric-owner -C .work -cf - "$name" |
  gzip -n > "dist/$name.tar.gz"
