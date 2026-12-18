#!/usr/bin/env bash
# 将经过校验的快照加密后写入已挂载的异机存储。
set -euo pipefail
umask 077

[[ $# = 1 && "${PARENTING_OFFSITE_MOUNT:-}" = /* &&
  -f "${PARENTING_AGE_RECIPIENTS:-}" ]] || {
  printf '%s\n' '请配置异机挂载点和 age 公钥文件' >&2
  exit 1
}
mountpoint -q -- "$PARENTING_OFFSITE_MOUNT" || {
  printf '%s\n' '异机备份目标未挂载' >&2
  exit 1
}

snapshot="$1"
name="${snapshot##*/}.tar.age"
local_temp="$(mktemp -- "${snapshot%/*}/.encrypted.XXXXXXXX")"
remote_temp=''
trap 'rm -f -- "$local_temp"; if [[ -n "$remote_temp" ]]; then rm -f -- "$remote_temp"; fi' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

(
  cd -- "$snapshot"
  sha256sum parenting.dump manifest library.tar | cmp -s - SHA256SUMS
  tar -cf - parenting.dump manifest library.tar SHA256SUMS
) | age -R "$PARENTING_AGE_RECIPIENTS" > "$local_temp"
test -s "$local_temp"

remote_temp="$(mktemp -- "$PARENTING_OFFSITE_MOUNT/.upload.XXXXXXXX")"
cp -- "$local_temp" "$remote_temp"
sync -f "$remote_temp"
cmp -s -- "$local_temp" "$remote_temp"
test ! -e "$PARENTING_OFFSITE_MOUNT/$name"
mv -- "$remote_temp" "$PARENTING_OFFSITE_MOUNT/$name"
sync -f "$PARENTING_OFFSITE_MOUNT"
remote_temp=''
printf '异机加密副本已校验 %s\n' "$name"
