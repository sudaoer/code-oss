#!/usr/bin/env bash
set -euo pipefail

source_dir=$(realpath "${VSCODE_DIR:?请指定 VS Code 源码目录}")
work="$PWD/.work"
cache="$work/native-cache"
output="$work/native"
mkdir -p "$cache"
build=$(mktemp -d "$work/native-build.XXXXXXXX")
trap 'rm -rf -- "$build"' EXIT

if ! command -v riscv64-linux-gnu-g++ >/dev/null || ! command -v qemu-riscv64 >/dev/null ||
    ! command -v cmake >/dev/null || ! command -v rsync >/dev/null || [[ ! -f /usr/include/gssapi/gssapi.h ]]; then
    sudo apt-get update
    sudo apt-get install -y --no-install-recommends g++-riscv64-linux-gnu qemu-user libkrb5-dev cmake rsync
fi

version=$(node -p 'require(process.argv[1]).nativeBuild.target' "$source_dir/remote/package.json")
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
# RISC-V 上的 Sparkplug 启动崩溃由 24.23.0 修复，见 nodejs/node#67940。
if [[ $version == 24.22.3 ]]; then
    version=24.23.0
fi
filename="node-v$version-linux-riscv64.tar.xz"
base_url="https://unofficial-builds.nodejs.org/download/release/v$version"
download=(curl --fail --silent --show-error --location --proto '=https' --retry 4)
digest=$("${download[@]}" "$base_url/SHASUMS256.txt" | awk -v file="$filename" '$2 == file {print $1}')
[[ $digest =~ ^[0-9a-f]{64}$ ]] || { echo "找不到 $filename 的 SHA-256" >&2; exit 1; }
echo "$digest  $filename"
if [[ ! -f "$cache/$filename" ]] || ! echo "$digest  $cache/$filename" | sha256sum --check --status; then
    "${download[@]}" "$base_url/$filename" -o "$build/$filename"
    echo "$digest  $build/$filename" | sha256sum --check
    mv "$build/$filename" "$cache/$filename"
fi
export nodedir="$build/runtime"
mkdir "$nodedir"
tar -xJf "$cache/$filename" -C "$nodedir" --strip-components=1

mkdir -p "$build/build/npm"
cp -r "$source_dir/build/npm/pnpm" "$build/build/npm/"
cp "$source_dir/package.json" "$build/"
rsync -a --exclude=node_modules "$source_dir/remote/" "$build/remote/"
cd "$build/remote"
pnpm install --prod --frozen-lockfile --ignore-scripts --config.node-linker=hoisted \
    --os=linux --cpu=riscv64 --libc=glibc
cd node_modules

export CC=riscv64-linux-gnu-gcc CXX=riscv64-linux-gnu-g++ AR=riscv64-linux-gnu-ar
export CFLAGS='-march=rv64gc -mabi=lp64d' CXXFLAGS='-march=rv64gc -mabi=lp64d'
export GYP_CROSSCOMPILE=1
gyp="$(npm root -g)/npm/node_modules/node-gyp/bin/node-gyp.js"
export gyp
modules=(@vscode/sqlite3 @vscode/spdlog @parcel/watcher node-pty @vscode/native-watchdog kerberos)

build_module() {
    cd "$1"
    if [[ $1 == koffi ]]; then
        # 预编译的 koffi-linux-riscv64 使用 RVV，按发布基线从锁定源码编译。
        export CXXFLAGS="$CXXFLAGS -ffile-prefix-map=$PWD=."
        node cnoke.cjs -P . -D src/koffi -t linux_riscv64d --release \
            -d CMAKE_SYSTEM_NAME=Linux -d CMAKE_SYSTEM_PROCESSOR=riscv64 \
            -d CMAKE_ASM_COMPILER="$CC"
    else
        if [[ $1 == kerberos ]]; then
            export CXXFLAGS="$CXXFLAGS -idirafter /usr/include"
        fi
        node "$gyp" rebuild --arch=riscv64 --nodedir="$nodedir" --jobs=1
    fi
}
export -f build_module
export CMAKE_BUILD_PARALLEL_LEVEL=1
# 模块名由各子进程从位置参数中读取。
# shellcheck disable=SC2016
printf '%s\n' "${modules[@]}" koffi | xargs -n1 -P "$(nproc)" bash -ec 'build_module "$1"' _

package="$build/package"
dest="$package/node_modules"
mkdir -p "$dest"
install -m 755 "$nodedir/bin/node" "$package/node"
install -m 644 "$nodedir/LICENSE" "$package/LICENSE.node"
printf '%s\n' "$version" > "$package/node-version.txt"

# 只拷贝本次构建的本地模块和目标架构对应的 rg。
filters=(--exclude='/.bin' --exclude='/.pnpm*' --exclude='/.modules.yaml' --exclude='/vscode-web'
    --exclude='/@koromix' --exclude='/@vscode/windows-*' --exclude='/@vscode/sandbox-runtime/vendor/seccomp/*/'
    --exclude='/node-pty/third_party' --exclude='/node-pty/prebuilds' --exclude='/node-pty/deps' --exclude='/node-pty/node-addon-api'
    --exclude='/@vscode/sqlite3/deps' --exclude='/@vscode/spdlog/deps'
    --exclude='/@vscode/ripgrep-universal/bin' --exclude='/koffi/build')
for name in "${modules[@]}"; do
    filters+=(--exclude="/$name/build")
    install -Dm755 "$name"/build/Release/*.node -t "$dest/$name/build/Release"
done
koffi=koffi/build/koffi/linux_riscv64d/koffi.node
install -Dm755 "$koffi" "$dest/$koffi"
rg=@vscode/ripgrep-universal/bin/linux-riscv64/rg
install -Dm755 "$rg" "$dest/$rg"
rsync -a "${filters[@]}" ./ "$dest/"

cd "$package"
find node_modules -name '*.node' -print0 | xargs -0 riscv64-linux-gnu-strip --strip-unneeded
riscv64-linux-gnu-strip --strip-unneeded node
emulator=(qemu-riscv64 -L /usr/riscv64-linux-gnu -cpu 'rv64,v=false')
"${emulator[@]}" "./node_modules/$rg" --version
"${emulator[@]}" ./node -e '
    const assert = require("node:assert/strict")
    assert.equal(process.arch, "riscv64")
    assert.equal(process.versions.node, process.argv[1])
    for (const name of ["@vscode/sqlite3", "@vscode/spdlog", "@parcel/watcher",
                        "node-pty", "@vscode/native-watchdog", "koffi"]) {
        require(name)
        console.log("已加载", name)
    }
' "$version"
mkdir -p "$output"
rsync -a --delete "$package/" "$output/"
