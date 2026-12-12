#!/usr/bin/env bash
set -euo pipefail
archive="$RUNNER_TEMP/pg19.tar"
[[ "$CHECKSUM" =~ ^[0-9a-f]{64}$ ]]
echo "$CHECKSUM  $archive" | sha256sum --check
packages=$(mktemp -d)
prefix=$(mktemp -d)
trap 'rm -rf "$packages"' EXIT
tar -xf "$archive" -C "$packages"

# Extract the signed package payloads without running system-wide package hooks
# or creating a default cluster. PostgreSQL locates share and lib from its prefix.
for deb in "$packages"/*.deb; do
  dpkg-deb --extract "$deb" "$prefix"
done
bin="$prefix/usr/lib/postgresql/19/bin"
export LD_LIBRARY_PATH="$prefix/usr/lib/$(uname -m)-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
"$bin/postgres" --version
"$bin/psql" --version
{
  echo "LD_LIBRARY_PATH=$LD_LIBRARY_PATH"
  echo "ROSTER_TEST_POSTGRES_BIN=$bin"
  echo "TEST_ROSTER_COMPARISON_PG_BIN=$bin"
} >> "$GITHUB_ENV"
