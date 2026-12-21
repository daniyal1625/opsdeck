#!/bin/sh
set -eu
cd /app

node scripts/preflight.mjs
node scripts/migrate.mjs

exec node server.js
