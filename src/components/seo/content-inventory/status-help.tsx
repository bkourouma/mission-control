import { INVENTORY_STATUSES, type InventoryStatus } from "@/lib/seo/content-inventory/types";
import { StatusBadge } from "./status-badge";

/** Ce que veut dire chaque statut et quoi faire. Les statuts sont attribués dans l'ordre de cette liste (le premier qui s'applique). */
const HELP: Record<InventoryStatus, string> = {
  "a-rafraichir": "La page perd des visiteurs venus de Google. Mettez son contenu à jour.",
  "a-fusionner": "Elle se dispute une recherche avec une autre page de votre site. Regroupez les deux ou différenciez-les.",
  "a-renforcer": "Elle est proche du haut de Google sur une recherche. Un peu de travail suffit à gagner des places.",
  "sans-trafic": "La page est en bon état mais Google ne l'a jamais montrée. Vérifiez qu'elle répond à une vraie recherche.",
  performant: "Elle attire des visiteurs. Laissez-la tranquille.",
  "a-surveiller": "Rien d'urgent, mais pas de clic ou un détail technique. À regarder de temps en temps.",
  "non-evalue": "Impossible à juger : Search Console (les chiffres de Google) n'est pas reliée ou n'a pas encore de données.",
};

export function StatusHelp() {
  return (
    <details className="rounded-lg border border-border bg-card px-3 text-sm">
      <summary className="flex min-h-11 cursor-pointer items-center rounded-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">Que veut dire chaque statut ?</summary>
      <dl className="grid gap-x-4 gap-y-2 pb-3 sm:grid-cols-[auto_1fr]">
        {INVENTORY_STATUSES.map((s) => (
          <div key={s} className="contents">
            <dt>
              <StatusBadge status={s} />
            </dt>
            <dd className="text-muted-foreground">{HELP[s]}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
