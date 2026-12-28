#!/bin/sh
set -eu
umask 077
home=${CONSOLE_HOME:-.local}
mkdir "$home"
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj '/CN=127.0.0.1' \
  -addext 'subjectAltName=IP:127.0.0.1' -keyout "$home/key.pem" -outform DER -out "$home/cert.der"
openssl pkcs8 -topk8 -nocrypt -in "$home/key.pem" -outform DER -out "$home/key.der"
openssl genrsa 2048 | openssl pkcs8 -topk8 -nocrypt -outform DER -out "$home/signing.der"
if test -t 0; then
  printf '本地 admin 密码（至少 15 个字符） ' >&2
  trap 'stty echo' EXIT
  stty -echo
fi
"${CONSOLE_BIN:-target/debug/netba-console}" init
