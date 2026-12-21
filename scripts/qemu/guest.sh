#!/usr/bin/env bash
set -euo pipefail

archive=${1:?请提供服务端压缩包}
commit=${2:?请提供构建标识}
[[ $commit =~ ^[0-9a-f]{40}$ ]]
[[ $(uname -m) == riscv64 ]]
uname -srmo
getconf GNU_LIBC_VERSION
if [[ ${QEMU_NO_RVV:-} == 1 ]]; then
    awk '/^isa[[:space:]]*:/ {
        if (!found) print $3
        if ($3 !~ /^rv64/ || $3 ~ /^rv64[^_]*v/) exit 1
        found=1
    } END {if (!found) exit 1}' /proc/cpuinfo
fi

scripts=$(cd "$(dirname "$0")" && pwd)
umask 077
tmp=$(mktemp -d)
cleanup() {
    if [[ -n ${pid:-} ]]; then
        kill -- "-$pid" 2>/dev/null || true
        wait "$pid" || true
    fi
    if [[ $1 != 0 && -f "$tmp/server.log" ]]; then
        tail -100 "$tmp/server.log"
    fi
    rm -rf -- "$tmp"
}
trap 'cleanup "$?"' EXIT
mkdir "$tmp/server"
tar -mxzf "$archive" -C "$tmp/server" --strip-components=1
cd "$tmp"
export HOME="$tmp" XDG_CACHE_HOME="$tmp/cache" XDG_CONFIG_HOME="$tmp/config" XDG_RUNTIME_DIR="$tmp"
cat /proc/sys/kernel/random/uuid > token
setsid server/bin/code-server-oss --start-server --host=127.0.0.1 --port=0 \
    --server-data-dir "$tmp/data" --connection-token-file "$tmp/token" \
    --telemetry-level off --accept-server-license-terms > server.log 2>&1 &
pid=$!
timeout 300 server/node "$scripts/native.mjs" "$commit"
until port=$(sed -n 's/^Extension host agent listening on \([0-9]*\)$/\1/p' server.log) && [[ -n $port ]]; do
    kill -0 "$pid"
    (( SECONDS < 420 ))
    sleep 1
done
timeout 300 server/node "$scripts/remote.mjs" "$port"
