#!/usr/bin/env bash
# Fonctions communes à planificateur.sh et lancer-tache.sh (fichier SOURCÉ, jamais exécuté seul).

# entier_positif VALEUR DEFAUT : écrit VALEUR en décimal si c'est un entier >= 1 (jusqu'à 6 chiffres), sinon DEFAUT.
# Les zéros de tête ne font pas passer en octal (« 08 » vaut 8).
entier_positif() {
  local v="${1:-}"
  case "$v" in ''|*[!0-9]*) printf '%s' "$2"; return 0 ;; esac
  v="${v#"${v%%[!0]*}"}"
  if [ -z "$v" ] || [ "${#v}" -gt 6 ]; then printf '%s' "$2"; return 0; fi
  printf '%s' "$v"
}

# max_parallel : nombre de relais Claude en parallèle = MC_CLAUDE_MAX_PARALLEL normalisé, même règle que deploy/run-job.sh
# et scripts/relay/slots.mjs : entier 1..8 ; vide, invalide ou < 1 => 2 ; plus de 8 => 8.
max_parallel() {
  local raw="${MC_CLAUDE_MAX_PARALLEL:-}"
  case "$raw" in ''|*[!0-9]*) printf '2'; return 0 ;; esac
  raw="${raw#"${raw%%[!0]*}"}"          # zéros de tête retirés (jamais d'octal)
  if [ -z "$raw" ]; then printf '2'; return 0; fi        # 0, 00… : < 1
  if [ "${#raw}" -gt 3 ]; then printf '8'; return 0; fi  # plus de 999 : > 8
  if [ "$raw" -gt 8 ]; then printf '8'; else printf '%s' "$raw"; fi
}

# integration_active : vrai sauf si MC_INTEGRATION_ENABLED vaut 0/false/no/non/off (absent = actif, comme le relais d'intégration).
integration_active() {
  case "$(printf '%s' "${MC_INTEGRATION_ENABLED:-1}" | tr '[:upper:]' '[:lower:]')" in
    0|false|no|non|off) return 1 ;;
    *) return 0 ;;
  esac
}
