#!/usr/bin/env bash
# Recette sans secrets, sans reseau et sans volume de production.
# Usage : bash deploy/superviseur/recette-image.sh IMAGE
set -euo pipefail
image="${1:?Usage : recette-image.sh IMAGE}"
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  --tmpfs /tmp:rw,nosuid,nodev,size=128m --tmpfs /work:rw,nosuid,nodev,uid=1000,gid=1000,size=128m \
  --entrypoint bash "$image" -euo pipefail -c '
    test "$(id -u)" = 1000
    export HOME=/tmp/recette-home CLAUDE_CONFIG_DIR=/tmp/recette-claude
    mkdir -p "$HOME" "$CLAUDE_CONFIG_DIR"
    node --version
    npm --version
    test "$(pnpm --version)" = "9.12.0"
    node --input-type=module <<"NODE"
import { execFileSync } from "node:child_process";
import { previewEnv } from "/opt/superviseur/scripts/integration/preview.mjs";
const env = previewEnv({ home: process.env.HOME, packageManager: "pnpm" });
const store = execFileSync("pnpm", ["store", "path"], { env, encoding: "utf8" }).trim();
if (!store.startsWith("/work/npm-cache/pnpm-store/")) throw new Error(`Store pnpm hors du volume persistant : ${store}`);
console.log(`Store pnpm : ${store}`);
NODE
    claude --version
    mkdir -p /tmp/npm-site /tmp/pnpm-site /tmp/static-site
    cd /tmp/npm-site
    printf "{\"name\":\"npm-fixture\",\"version\":\"1.0.0\",\"private\":true}\n" > package.json
    npm install --package-lock-only --ignore-scripts --offline --no-audit --no-fund
    sha256sum package-lock.json > /tmp/npm-lock.sha
    npm ci --offline --no-audit --no-fund
    sha256sum -c /tmp/npm-lock.sha
    cd /tmp/pnpm-site
    printf "{\"name\":\"pnpm-fixture\",\"version\":\"1.0.0\",\"private\":true,\"packageManager\":\"pnpm@9.12.0\"}\n" > package.json
    pnpm install --lockfile-only --offline
    sha256sum pnpm-lock.yaml > /tmp/pnpm-lock.sha
    pnpm install --frozen-lockfile --offline
    sha256sum -c /tmp/pnpm-lock.sha
    cd /tmp/static-site
    printf "%s\n" "<html lang=\"fr\"><head><title>Cabinet Exemple — conseil en gestion</title><meta name=\"description\" content=\"Le cabinet Exemple accompagne les entreprises dans leur gestion, leur organisation et leur croissance au quotidien.\"><link rel=\"canonical\" href=\"https://exemple.test/\"></head><body><h1>Bienvenue</h1></body></html>" > index.html
    printf "User-agent: *\nAllow: /\nSitemap: /sitemap.xml\n" > robots.txt
    printf "%s\n" "<urlset><url><loc>https://exemple.test/</loc></url></urlset>" > sitemap.xml
    node /opt/superviseur/scripts/integration/check-site.mjs --dir /tmp/static-site --out /tmp/site-result.json
    cat /tmp/site-result.json
  '
