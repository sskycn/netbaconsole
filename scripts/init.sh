#!/bin/sh
set -eu
umask 077
target=${CONSOLE_HOME:-.local}
target=${target%/}
case "$target" in
  ''|.|..) printf '请选择一个新目录。\n' >&2; exit 1 ;;
  -*) target=./$target ;;
esac
check_target() {
  if test -e "$target" || test -L "$target"; then
    printf '目标已存在，未覆盖 %s。请直接启动已初始化的服务或选择新目录。\n' "$target" >&2
    exit 1
  fi
}
check_target
home=$(mktemp -d "$target.init.XXXXXXXX")
locked=false
terminal=''
cleanup() {
  if test -n "$terminal"; then stty "$terminal"; fi
  if "$locked"; then rmdir "$target.init-lock"; fi
  if test -d "$home"; then
    rm -rf -- "$home"
    printf '初始化未完成。修正错误后可重新运行 scripts/init.sh。\n' >&2
  fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj '/CN=127.0.0.1' \
  -addext 'subjectAltName=IP:127.0.0.1' -keyout "$home/key.pem" -outform DER -out "$home/cert.der"
openssl pkcs8 -topk8 -nocrypt -in "$home/key.pem" -outform DER -out "$home/key.der"
rm "$home/key.pem"
openssl genrsa 2048 | openssl pkcs8 -topk8 -nocrypt -outform DER -out "$home/signing.der"
if test -t 0; then
  printf '本地 admin 密码（至少 15 个字符） ' >&2
  terminal=$(stty -g)
  stty -echo
fi
CONSOLE_HOME="$home" "${CONSOLE_BIN:-target/debug/netba-console}" init
# Serialize publication by concurrent initializers on the same filesystem.
mkdir "$target.init-lock"
locked=true
check_target
mv "$home" "$target"
