#!/usr/bin/env bash
set -euo pipefail

[[ ${BUILD_SOURCEVERSION:?} =~ ^[0-9a-f]{40}$ ]]
archive=dist/code-oss-reh-linux-riscv64.tar.gz
test -s "$archive"
scripts=$(cd "$(dirname "$0")" && pwd)
image_url=https://cloud-images.ubuntu.com/releases/releases/noble/release-20260826/ubuntu-24.04-server-cloudimg-riscv64.img
image_sha=6d0e58dc153585213020b0ec51112ebd70bedd5d2bc563599207f819586e141f
image="$PWD/.work/qemu-image/$image_sha.qcow2"
efi=/usr/share/qemu-efi-riscv64
umask 077
tmp=$(mktemp -d)
cleanup() {
    if [[ -n ${vm:-} ]]; then
        kill "$vm" 2>/dev/null || true
        wait "$vm" || true
    fi
    rm -rf -- "$tmp"
}
trap cleanup EXIT

mkdir -p "$(dirname "$image")"
if ! echo "$image_sha  $image" | sha256sum --check --status 2>/dev/null; then
    echo '下载固定版本的 Ubuntu 24.04 RISC-V 镜像'
    curl -fLsS --retry 3 --max-time 600 -o "$tmp/base.img" "$image_url"
    echo "$image_sha  $tmp/base.img" | sha256sum --check
    mv "$tmp/base.img" "$image"
fi

# 每次从只读基镜像启动，临时磁盘、固件变量和密钥随虚拟机销毁。
qemu-img create -f qcow2 -F qcow2 -b "$image" "$tmp/root.qcow2" 16G
cp "$efi/RISCV_VIRT_VARS.fd" "$tmp/vars.fd"
ssh-keygen -q -t ed25519 -N '' -f "$tmp/client"
ssh-keygen -q -t ed25519 -N '' -f "$tmp/host"
port=$(shuf -i 20000-32000 -n 1)
echo "[127.0.0.1]:$port $(cat "$tmp/host.pub")" > "$tmp/known_hosts"
echo '#cloud-config' > "$tmp/user-data"
jq -n --rawfile client "$tmp/client.pub" --rawfile host "$tmp/host" --rawfile pub "$tmp/host.pub" --arg epoch "@$(date +%s)" '{
    users: [{name: "build", shell: "/bin/bash", lock_passwd: true, ssh_authorized_keys: [$client]}],
    ssh_pwauth: false, disable_root: true,
    ssh_keys: {ed25519_private: $host, ed25519_public: $pub},
    package_update: false, package_upgrade: false,
    runcmd: [["date", "-s", $epoch]]
}' >> "$tmp/user-data"
echo 'instance-id: code-oss' > "$tmp/meta-data"
echo 'version: 2
ethernets:
  eth0:
    match: {macaddress: "52:54:00:12:34:56"}
    set-name: eth0
    dhcp4: true
    dhcp6: false' > "$tmp/network-config"
cloud-localds --network-config "$tmp/network-config" "$tmp/seed.img" "$tmp/user-data" "$tmp/meta-data"

qemu-system-riscv64 --version
qemu-system-riscv64 -machine virt,pflash0=code,pflash1=vars -accel tcg,thread=multi \
    -cpu rv64,v=false -m 4096 -smp 4 -display none -monitor none -no-reboot \
    -serial "file:$tmp/serial.log" \
    -blockdev "driver=file,node-name=code,read-only=on,filename=$efi/RISCV_VIRT_CODE.fd" \
    -blockdev "driver=file,node-name=vars,filename=$tmp/vars.fd" \
    -drive "file=$tmp/root.qcow2,format=qcow2,if=none,id=root" -device virtio-blk-device,drive=root \
    -drive "file=$tmp/seed.img,format=raw,if=none,id=seed,readonly=on" -device virtio-blk-device,drive=seed \
    -netdev "user,id=net0,restrict=on,hostfwd=tcp:127.0.0.1:$port-:22" \
    -device virtio-net-device,netdev=net0,mac=52:54:00:12:34:56 -device virtio-rng-device &
vm=$!

remote=(ssh -F /dev/null -i "$tmp/client" -p "$port" -o IdentitiesOnly=yes -o BatchMode=yes
    -o ConnectTimeout=5 -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$tmp/known_hosts" build@127.0.0.1)
echo '等待 RISC-V 虚拟机启动'
until "${remote[@]}" true 2>"$tmp/ssh.log"; do
    if ! kill -0 "$vm" || (( SECONDS > 1200 )); then
        cat "$tmp/ssh.log"
        tail -100 "$tmp/serial.log"
        exit 1
    fi
    sleep 5
done
"${remote[@]}" 'cloud-init status --wait'
echo '向虚拟机传输候选包并运行验收'
tar -cf - "$archive" -C "$scripts" qemu | "${remote[@]}" 'tar -mxf -'
"${remote[@]}" "QEMU_NO_RVV=1 bash qemu/guest.sh $archive $BUILD_SOURCEVERSION"
