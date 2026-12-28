#!/usr/bin/env bash
set -euo pipefail

# Run "install" once from the trusted BaoTa terminal. The SSH key can only run "receive".
account=realmdeploy
home=/home/realmdeploy
site=/www/webs/.realmdeploy
receiver="$home/prototype-deploy.sh"

fail() { echo "$*" >&2; exit 1; }

setup() {
  [[ $EUID == 0 ]] || fail "请在宝塔的 root 终端执行首次安装。"
  [[ -d /www/webs/dist && ! -L /www/webs/dist && -s /www/webs/dist/index.html ]] ||
    fail "请先确认原型目录 /www/webs/dist。"
  [[ -r /etc/ssh/ssh_host_ed25519_key.pub ]] || fail "服务器没有可读取的 Ed25519 主机公钥。"
  for cmd in useradd getent install ssh-keygen tar gzip flock mktemp readlink find mv python3; do
    command -v "$cmd" >/dev/null || fail "缺少命令 $cmd"
  done
  if getent passwd "$account" >/dev/null || getent group "$account" >/dev/null; then
    fail "用户或组 $account 已存在，未覆盖。"
  fi
  for path in "$home" "$site"; do
    [[ ! -e "$path" && ! -L "$path" ]] || fail "$path 已存在，未覆盖。"
  done

  read -r -p "请粘贴 Windows 生成的 .pub 公钥并回车：" kind data _
  [[ "$kind" == ssh-ed25519 && "$data" =~ ^[A-Za-z0-9+/]+=*$ ]] ||
    fail "需要一行 ssh-ed25519 公钥。"
  printf '%s %s\n' "$kind" "$data" | ssh-keygen -lf - >/dev/null || fail "公钥格式错误。"

  useradd --user-group --no-create-home --home-dir "$home" --shell /bin/bash "$account"
  install -d -m 755 -o root -g root "$home" "$home/.ssh"
  install -m 755 -o root -g root "$0" "$receiver"
  printf 'restrict,command="/bin/bash %s receive" %s %s\n' "$receiver" "$kind" "$data" > "$home/.ssh/authorized_keys"
  chmod 644 "$home/.ssh/authorized_keys"
  install -d -m 755 -o "$account" -g "$account" "$site"
  awk '{print "DEPLOY_HOST_KEY=" $1 " " $2}' /etc/ssh/ssh_host_ed25519_key.pub
  echo "首次部署成功后，执行 bash $receiver activate"
}

# One-time switch. Keep Nginx on /www/webs/dist and retain the original directory.
activate() {
  [[ $EUID == 0 ]] || fail "首次切换必须由管理员执行。"
  cd /www/webs
  [[ -d dist && ! -L dist && -s dist/index.html ]] || fail "原站目录已变化，未切换。"
  [[ -L "$site/current" && -s "$site/current/index.html" ]] || fail "没有可用的新版本。"
  python3 - <<'PY'
import ctypes
import os

swap = ctypes.CDLL(None, use_errno=True).renameat2
swap.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
backup = b"dist.before-realmdeploy"
os.symlink(".realmdeploy/current", backup)
# AT_FDCWD, RENAME_EXCHANGE. The two names must be on the same filesystem.
if swap(-100, b"dist", -100, backup, 2):
    err = ctypes.get_errno()
    os.unlink(backup)
    raise OSError(err, os.strerror(err))
PY
  echo "原站保存在 /www/webs/dist.before-realmdeploy"
}

receive() {
  [[ $(id -un) == "$account" && ${SSH_ORIGINAL_COMMAND:-} == receive ]] ||
    fail "只允许专用 SSH 账号接收部署包。"
  cd "$site"
  umask 022
  exec 9>.deploy.lock
  flock -n 9 || fail "已有部署正在进行。"
  local old='' unexpected dir
  if [[ -L current ]]; then
    old=$(readlink current)
    [[ $old =~ ^release\.[a-zA-Z0-9]{10}$ ]] || fail "current 指向非部署目录。"
  elif [[ -e current ]]; then
    fail "current 必须由部署脚本创建，请勿预建目录。"
  fi

  # EXIT runs after the function's local variables have gone out of scope.
  release=$(mktemp -d release.XXXXXXXXXX)
  # Only discard this attempt on failure. Never remove the active directory.
  trap 'if [[ $(readlink current || true) != "$release" ]]; then rm -rf -- "$release" "$release.link"; fi' EXIT
  tar --no-same-owner --no-same-permissions -xzf - -C "$release"
  unexpected=$(find "$release" ! -type f ! -type d -print -quit)
  [[ -z "$unexpected" ]] || fail "部署包包含非普通文件。"
  [[ -f "$release/index.html" && -s "$release/index.html" ]] || fail "部署包缺少 index.html。"
  chmod 755 "$release"
  ln -s "$release" "$release.link"
  mv -Tf -- "$release.link" current
  trap - EXIT
  echo "已发布 $release"

  # Keep the new release and its immediate predecessor in this dedicated directory.
  for dir in release.??????????; do
    [[ -d "$dir" && ! -L "$dir" && $dir =~ ^release\.[a-zA-Z0-9]{10}$ ]] || continue
    [[ "$dir" == "$release" || "$dir" == "$old" ]] || rm -rf -- "$dir"
  done
}

case "${1:-}" in
  install) setup ;;
  activate) activate ;;
  receive) receive ;;
  *) fail "首次安装请执行 bash $0 install" ;;
esac
