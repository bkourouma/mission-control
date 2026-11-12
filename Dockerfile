# Mission Control — image de production (site Next.js + worker de synchronisation / alertes dans un même conteneur).
# Node 24 : better-sqlite3 13 exige Node >= 22 (le Node de l'hôte VPS est trop ancien, d'où le conteneur).
FROM node:24-bookworm-slim

# Rendu JavaScript de l'audit SEO (facultatif, activé site par site dans l'application).
# INSTALL_CHROMIUM=1 (défaut) : l'image embarque Chromium (paquet Debian + police minimale).
# Image sans navigateur :  docker build --build-arg INSTALL_CHROMIUM=0 -t mission-control:sans-chromium .
# Sans navigateur, l'audit fonctionne ; seul le rendu JavaScript est refusé, avec un message explicite.
ARG INSTALL_CHROMIUM=1

# AUDIT_CHROMIUM_PATH est défini même sans navigateur : le fichier est alors introuvable et le robot refuse le rendu proprement.
# Chromium tourne sous l'utilisateur « node » (non-root, sans capacités) : le robot doit le lancer en headless avec
# --no-sandbox, --disable-dev-shm-usage (/dev/shm de Docker = 64 Mo) et --disable-gpu.
# Détail : docs/ARCHITECTURE.md, « Chromium et rendu JavaScript ».
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    TZ=Africa/Abidjan \
    AUDIT_CHROMIUM_PATH=/usr/bin/chromium

# tini : arrêt propre des 2 processus · sqlite3 : sauvegardes à chaud · outils de compilation : repli si le binaire précompilé de better-sqlite3 manque.
# Chromium (paquet Debian, piloté par puppeteer-core qui ne télécharge aucun navigateur) + fonts-liberation (police minimale) :
# dans la même couche apt, nettoyée dans la foulée.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini sqlite3 ca-certificates tzdata python3 make g++ \
 && if [ "$INSTALL_CHROMIUM" = "1" ]; then apt-get install -y --no-install-recommends chromium fonts-liberation; fi \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /app && chown node:node /app

WORKDIR /app
USER node

# Dépendances d'abord (couche mise en cache tant que package-lock.json ne change pas).
# --include=dev : tsx (worker), prisma (migrations) et concurrently sont des devDependencies utilisées en production.
COPY --chown=node:node package.json package-lock.json prisma.config.ts ./
COPY --chown=node:node prisma ./prisma
RUN npm ci --include=dev --no-audit --no-fund

COPY --chown=node:node . .
# La vérification des types de `next build` dépasse le tas par défaut de Node depuis que le dépôt a grossi (le build plantait "Failed to type check").
RUN NODE_OPTIONS=--max-old-space-size=4096 npm run build && mkdir -p data

# Identité lue par la sonde à l'exécution. Placée après le build pour préserver le cache.
ARG GIT_COMMIT_SHA=unknown
ENV GIT_COMMIT_SHA=${GIT_COMMIT_SHA}
LABEL org.opencontainers.image.revision=${GIT_COMMIT_SHA}

EXPOSE 3000
ENTRYPOINT ["tini", "--"]
# Migrations puis site + worker. Si l'un des deux s'arrête, `concurrently -k` arrête l'autre et Docker redémarre le conteneur.
CMD ["sh", "-c", "npx prisma migrate deploy && exec npm run start:all"]
