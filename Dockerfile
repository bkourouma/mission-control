# Mission Control — image de production (site Next.js + worker de synchronisation / alertes dans un même conteneur).
# Node 24 : better-sqlite3 13 exige Node >= 22 (le Node de l'hôte VPS est trop ancien, d'où le conteneur).
FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    TZ=Africa/Abidjan

# tini : arrêt propre des 2 processus · sqlite3 : sauvegardes à chaud · outils de compilation : repli si le binaire précompilé de better-sqlite3 manque.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini sqlite3 ca-certificates tzdata python3 make g++ \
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
RUN npm run build && mkdir -p data

EXPOSE 3000
ENTRYPOINT ["tini", "--"]
# Migrations puis site + worker. Si l'un des deux s'arrête, `concurrently -k` arrête l'autre et Docker redémarre le conteneur.
CMD ["sh", "-c", "npx prisma migrate deploy && exec npm run start:all"]
