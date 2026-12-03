#!/usr/bin/env bash
# pnpm services:reset — stop local services and DELETE their volumes (local dev data only).
set -euo pipefail
cd "$(dirname "$0")/../.."
echo "This deletes all LOCAL PostgreSQL, Redis and Meilisearch data (Docker volumes of project 'technova')."
read -r -p "Type 'reset' to continue: " answer
if [ "$answer" != "reset" ]; then
  echo "Cancelled."
  exit 1
fi
docker compose down --volumes
echo "Volumes removed. Run 'pnpm services:up' to start fresh."
