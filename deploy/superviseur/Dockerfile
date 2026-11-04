# Superviseur SEO : image cloisonnée, séparée de la production (Mission Control, Umami, OpenClaw).
# Elle embarque Node 24 (même version que le dashboard et la CI), git, gh, Claude Code (version épinglée), flock,
# les outils de compilation (modules natifs des sites à tester) et, en option, Chromium pour les tests de fumée.
# AUCUN secret dans l'image : jetons et identifiants arrivent à l'exécution (.env.superviseur, volume d'état).
# Construction : deploy/superviseur/install.sh (il prépare le dossier relais/ avec les scripts du dépôt).
ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE}

# Version de Claude Code ÉPINGLÉE (jamais « latest ») : une mise à jour est un choix, pas un hasard.
# Méthode : paquet npm officiel @anthropic-ai/claude-code, sans mise à jour automatique (DISABLE_AUTOUPDATER).
ARG CLAUDE_CODE_VERSION=2.1.311
# Version du gestionnaire utilise par EcoleDigitale ; controlee avant chaque integration.
ARG PNPM_VERSION=9.12.0
# 1 = ajoute Chromium (paquet Debian) pour les tests de fumée des sites ; 0 (défaut) = image plus légère.
ARG INSTALL_CHROMIUM=0
# Version de gh (paquet du dépôt officiel GitHub). Vide = la plus récente disponible lors de la construction.
ARG GH_VERSION=

ENV TZ=Africa/Abidjan \
    NEXT_TELEMETRY_DISABLED=1 \
    DISABLE_AUTOUPDATER=1 \
    CI=1 \
    GH_PROMPT_DISABLED=1 \
    GH_NO_UPDATE_NOTIFIER=1 \
    HOME=/home/node \
    CLAUDE_CONFIG_DIR=/home/node/.claude \
    WORK_ROOT=/work/worktrees \
    MC_STATE_DIR=/work/state \
    NPM_CONFIG_CACHE=/work/npm-cache \
    CHROMIUM_PATH=/usr/bin/chromium

# tini : arrêt propre · util-linux : flock · git en HTTPS seulement (jeton gh, pas de clé SSH dans le conteneur) ·
# python3/make/g++ : compilation de modules natifs (better-sqlite3, sharp…) des sites testés · procps : ps pour le diagnostic.
RUN apt-get -o Acquire::Retries=3 update \
 && apt-get install -y --no-install-recommends tini bash util-linux git curl ca-certificates tzdata procps python3 make g++ gnupg \
 && mkdir -p -m 755 /etc/apt/keyrings \
 && curl --retry 3 --retry-all-errors --connect-timeout 15 -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli-archive-keyring.gpg \
 && chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
 && apt-get -o Acquire::Retries=3 update \
 && if [ -n "$GH_VERSION" ]; then apt-get install -y --no-install-recommends "gh=$GH_VERSION"; else apt-get install -y --no-install-recommends gh; fi \
 && if [ "$INSTALL_CHROMIUM" = "1" ]; then apt-get install -y --no-install-recommends chromium fonts-liberation; fi \
 && rm -rf /var/lib/apt/lists/*

# Outils epingles, installes a la construction ; aucun telechargement de gestionnaire au demarrage d'un site.
RUN npm install -g --no-audit --no-fund --allow-scripts=@anthropic-ai/claude-code "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" "pnpm@${PNPM_VERSION}" \
 && test "$(pnpm --version)" = "${PNPM_VERSION}" \
 && npm cache clean --force \
 && claude --version | grep -q "^${CLAUDE_CODE_VERSION}"

# Dossiers de travail, tous au nom de l'utilisateur non root « node » (uid 1000). Les volumes nommés montés dessus
# héritent de ce propriétaire à leur première création. Rien n'est écrit ailleurs : le système de fichiers racine est en lecture seule.
RUN mkdir -p /opt/superviseur/bin /opt/superviseur/scripts \
             /home/node/.claude /work/cache /work/worktrees /work/logs /work/npm-cache /work/state \
 && chown -R node:node /home/node /work

COPY --chown=root:root bin/ /opt/superviseur/bin/
# Scripts du relais, copiés depuis scripts/ du dépôt par install.sh (relay-claude.mjs, relay/ : suivi des PR et intégration,
# integration/ : outil d'intégration → /opt/superviseur/scripts/integration/). Lecture seule, propriété de root.
COPY --chown=root:root relais/ /opt/superviseur/scripts/
RUN chmod 0755 /opt/superviseur/bin/*.sh && chmod -R go-w /opt/superviseur

USER node
WORKDIR /work
EXPOSE 4100-4199
HEALTHCHECK --interval=30s --timeout=10s --retries=3 --start-period=20s \
  CMD find /tmp/superviseur-battement -mmin -3 2>/dev/null | grep -q . || exit 1
ENTRYPOINT ["tini", "--", "/opt/superviseur/bin/entrypoint.sh"]
CMD ["planificateur"]
