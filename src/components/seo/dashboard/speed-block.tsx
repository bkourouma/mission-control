import Link from "next/link";
import { RatingBadge } from "@/components/seo/audit/speed/rating-badge";
import { formatVital, plainSpeedMessage } from "@/components/seo/audit/speed/speed-logic";
import { DASH, formatShortDate } from "@/components/seo/ui/format";
import type { SpeedBlock as SpeedBlockData } from "@/lib/seo/dashboard-types";

/** Lien d'un bloc : posé AU-DESSUS du lien étiré d'une carte (z-10), cible tactile de 44 px au doigt. */
const SPEED_LINK =
  "relative z-10 inline-flex min-h-10 pointer-coarse:min-h-11 items-center rounded-md text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";

type OkSpeed = Extract<SpeedBlockData, { state: "OK" }>;

/** D'où vient la note résumée, en clair. */
export function speedSourceLabel(source: OkSpeed["ratingSource"]): string | null {
  if (source === "crux") return "visiteurs réels";
  if (source === "lab") return "laboratoire";
  return null;
}

/** Grande valeur du bloc : « LCP 2,4 s » ; à défaut de LCP, la note labo ; sinon un tiret. */
export function speedHeadline(block: OkSpeed): string {
  if (block.lcpMs !== null) return `LCP ${formatVital("lcp", block.lcpMs)}`;
  if (block.labScore !== null) return `Note labo ${formatVital("labScore", block.labScore)}`;
  return DASH;
}

/** Sous-ligne : « INP 180 ms · CLS 0,08 · Note labo 87 ». */
export function speedDetailLine(block: OkSpeed): string {
  return [`INP ${formatVital("inp", block.inpMs)}`, `CLS ${formatVital("cls", block.cls)}`, `Note labo ${formatVital("labScore", block.labScore)}`].join(" · ");
}

/** Mentions de source : « visiteurs réels · données du site entier · mesuré le 12 oct. ». */
export function speedNotes(block: OkSpeed): string {
  const parts: string[] = [];
  const source = speedSourceLabel(block.ratingSource);
  if (source) parts.push(source);
  if (block.scope === "ORIGINE") parts.push("données du site entier");
  parts.push(`mesuré le ${formatShortDate(block.date)}`);
  return parts.join(" · ");
}

/**
 * Bloc « Vitesse » compact (carte de la page Projets, panneau de la vue d'ensemble quand il n'y a pas de chiffres).
 * `href` mène à l'onglet Vitesse ; sans lui, aucun lien n'est rendu. Lisible à 320 px : tout passe à la ligne.
 */
export function SpeedBlock({ block, href }: { block: SpeedBlockData; href?: string }) {
  switch (block.state) {
    case "NO_KEY":
      return (
        <div className="space-y-0.5">
          <p className="text-sm text-muted-foreground">Pas encore mesuré. La première mesure a lieu après le prochain audit.</p>
          <p className="text-xs text-muted-foreground">Clé PageSpeed non configurée : Google limite le nombre de mesures. Votre prestataire technique peut l&apos;ajouter.</p>
          {href && (
            <Link href={href} className={SPEED_LINK}>
              Voir la vitesse
            </Link>
          )}
        </div>
      );
    case "NO_DATA":
      return (
        <div className="space-y-0.5">
          <p className="text-sm text-muted-foreground">Pas encore mesuré. La première mesure a lieu après le prochain audit.</p>
          {href && (
            <Link href={href} className={SPEED_LINK}>
              Voir la vitesse
            </Link>
          )}
        </div>
      );
    case "FAILED":
      return (
        <div className="space-y-0.5">
          <p className="text-sm font-medium">La dernière mesure a échoué</p>
          <p className="break-words text-xs text-muted-foreground">{plainSpeedMessage(block.message)}</p>
          {href && (
            <Link href={href} className={SPEED_LINK}>
              Voir la vitesse
            </Link>
          )}
        </div>
      );
    case "OK":
      return (
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-2xl font-semibold leading-none tracking-tight tabular-nums">{speedHeadline(block)}</span>
            {block.rating && <RatingBadge rating={block.rating} />}
          </p>
          <p className="text-xs tabular-nums text-muted-foreground" title="Note labo : note sur 100 donnée par le test automatique de Google">
            {speedDetailLine(block)}
          </p>
          <p className="text-xs text-muted-foreground">{speedNotes(block)}</p>
        </div>
      );
  }
}
