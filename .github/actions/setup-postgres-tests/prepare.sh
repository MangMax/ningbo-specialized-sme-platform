#!/usr/bin/env bash
set -euo pipefail
sudo install -d /usr/share/postgresql-common/pgdg
sudo curl -fsSL --retry 3 https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
echo 'deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt noble-pgdg main' | sudo tee /etc/apt/sources.list.d/ci-pgdg.list
sudo apt-get update
packages=$(mktemp -d)
sudo apt-get -o "Dir::Cache::archives=$packages" --download-only --reinstall --no-install-recommends -y install postgresql-19 postgresql-client-19 libpq5 liburing2
(cd "$packages" && tar -cf "$RUNNER_TEMP/pg19.tar" ./*.deb)
echo "sha256=$(sha256sum "$RUNNER_TEMP/pg19.tar" | cut -d' ' -f1)" >> "$GITHUB_OUTPUT"
