#!/usr/bin/env bash
# Contrôle de la protection de la branche par défaut d'un dépôt. SOURCÉ (". protection-branche.sh"), jamais exécuté seul :
# par controle-interne.sh (dans le conteneur) et par controle-statique.sh (avec un FAUX gh). Fournit :
#   controler_protection <dépôt> <branche>
# Le script appelant définit ok(), avert() et echec() (une ligne chacune) ; ici on n'utilise que « gh api » et node (lecture du JSON).
# La barrière que respecte la fusion automatique du dashboard : PR obligatoire + contrôles requis, administrateurs inclus,
# aucun contournement, poussées forcées interdites.

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  echo "protection-branche.sh est une bibliothèque : elle se source, elle ne s'exécute pas." >&2
  exit 2
fi

# _pb_extraire <mode> : lit un JSON sur l'entrée standard et écrit des lignes « clé=valeur ». Code 3 si le JSON est illisible.
_pb_extraire() {
  node -e '
    let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
      let j; try { j = JSON.parse(s); } catch { process.exit(3); }
      if (!j || typeof j !== "object") process.exit(3);
      const n = a => Array.isArray(a) ? a.length : 0;
      if (process.argv[1] === "branche") {
        const rc = j.protection && j.protection.required_status_checks;
        console.log("protegee=" + (j.protected === true));
        console.log("controles=" + (rc ? Math.max(n(rc.contexts), n(rc.checks)) : 0));
      } else {
        const rv = j.required_pull_request_reviews;
        const b = (rv && rv.bypass_pull_request_allowances) || {};
        console.log("pr=" + (!!rv));
        console.log("admins=" + (!!(j.enforce_admins && j.enforce_admins.enabled === true)));
        console.log("contournements=" + (n(b.users) + n(b.teams) + n(b.apps)));
        console.log("forcees=" + (!!(j.allow_force_pushes && j.allow_force_pushes.enabled === true)));
      }
    });' "$1"
}

# _pb_valeur <sortie> <clé> : valeur d'une ligne « clé=valeur ».
_pb_valeur() { printf '%s\n' "$1" | sed -n "s/^$2=//p" | head -n 1 | tr -d '\r'; }

controler_protection() {
  local depot="$1" branche="$2" json lu detail protegee controles pr admins contourn forcees
  if ! command -v node >/dev/null 2>&1; then
    avert "$depot : node introuvable, protection de « $branche » non contrôlée"; return 0
  fi
  if ! json="$(gh api "repos/$depot/branches/$branche" </dev/null 2>/dev/null)" || ! lu="$(printf '%s' "$json" | _pb_extraire branche 2>/dev/null)"; then
    avert "$depot : protection de « $branche » illisible"; return 0
  fi
  protegee="$(_pb_valeur "$lu" protegee)"; controles="$(_pb_valeur "$lu" controles)"
  if [ "$protegee" != "true" ]; then
    echec "$depot : branche par défaut « $branche » non protégée (la PR et les contrôles requis sont la barrière que respecte la fusion automatique du dashboard : activer la protection)"
    return 0
  fi
  ok "$depot : branche par défaut « $branche » protégée"
  if [ "${controles:-0}" -ge 1 ] 2>/dev/null; then
    ok "$depot : $controles contrôle(s) requis avant fusion"
  else
    echec "$depot : aucun contrôle requis sur « $branche » (exiger au moins le contrôle de la CI avant fusion)"
  fi
  # Lecture détaillée : exige le droit Administration, que le jeton du conteneur n'a volontairement pas.
  if ! detail="$(gh api "repos/$depot/branches/$branche/protection" </dev/null 2>/dev/null)" || ! lu="$(printf '%s' "$detail" | _pb_extraire detail 2>/dev/null)"; then
    avert "$depot : détail de la protection illisible avec ce jeton (normal : droits minimaux) : contrôlez à la main sur GitHub — contrôles requis, administrateurs inclus, aucun contournement"
    return 0
  fi
  pr="$(_pb_valeur "$lu" pr)"; admins="$(_pb_valeur "$lu" admins)"; contourn="$(_pb_valeur "$lu" contournements)"; forcees="$(_pb_valeur "$lu" forcees)"
  if [ "$pr" = "true" ]; then ok "$depot : pull request obligatoire"; else echec "$depot : pull request non obligatoire sur « $branche »"; fi
  if [ "$admins" = "true" ]; then ok "$depot : administrateurs inclus dans la protection"; else echec "$depot : administrateurs non inclus dans la protection de « $branche » (activer « Do not allow bypassing the above settings »)"; fi
  if [ "${contourn:-0}" -eq 0 ] 2>/dev/null; then ok "$depot : aucun contournement de la PR"; else echec "$depot : $contourn contournement(s) de la pull request autorisé(s) sur « $branche » (à retirer)"; fi
  if [ "$forcees" = "true" ]; then echec "$depot : poussées forcées autorisées sur « $branche » (à interdire)"; else ok "$depot : poussées forcées interdites"; fi
  return 0
}
