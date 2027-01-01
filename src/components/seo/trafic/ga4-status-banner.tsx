import { AlertTriangle, CheckCircle2, Info, OctagonAlert } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { formatDayFr } from "@/lib/seo/period";
import type { Ga4Status } from "@/lib/seo/traffic-types";
import { cn } from "@/lib/utils";
import { googleMessage } from "@/components/seo/search-console/google-message";

type Level = "info" | "warning" | "error";

const LEVEL_CLASS: Record<Level, string> = {
  info: "border-info/30 bg-info/5",
  warning: "border-high/40 bg-high/10",
  error: "border-urgent/40 bg-urgent/10",
};
const ICON_CLASS: Record<Level, string> = {
  info: "text-info",
  warning: "text-high",
  error: "text-urgent",
};

const MAX_ATTEMPTS = 3;

function formatInstant(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Europe/Paris",
  }).format(date);
}

function coverage(status: Ga4Status): string | null {
  if (!status.coveredFrom || !status.coveredTo) return null;
  return `couverture du ${formatDayFr(status.coveredFrom)} au ${formatDayFr(status.coveredTo)}`;
}

/** Bandeau d'état de la collecte GA4 : trois niveaux (info, attention, erreur), toujours icône + texte. */
export function Ga4StatusBanner({
  siteId,
  status,
}: {
  siteId: string;
  status: Ga4Status;
}) {
  const settings = (
    <Link
      href={`/seo/${siteId}/parametres`}
      className="font-medium underline underline-offset-2 hover:no-underline"
    >
      Ouvrir les Paramètres
    </Link>
  );
  const run = status.lastRun;
  let level: Level = "info";
  let title: string;
  let body: ReactNode = null;

  switch (status.state) {
    case "NOT_CONFIGURED":
      title = "GA4 n'est pas relié à ce site";
      body = (
        <>
          Renseignez l&apos;identifiant de propriété GA4 dans les Paramètres pour
          voir les sessions organiques (tous moteurs de recherche) et les
          conversions. Le reste de l&apos;écran (Search Console et Umami)
          fonctionne sans. {settings}
        </>
      );
      break;
    case "NO_CREDENTIALS":
      level = "warning";
      title = "La connexion au compte Google n'est pas encore installée";
      body =
        "Les chiffres GA4 (Google Analytics) ne peuvent pas être collectés : demandez à la personne qui administre le tableau de bord de relier le compte Google. Les autres données restent disponibles.";
      break;
    case "PENDING":
      title = "Première collecte en attente";
      body =
        "La propriété GA4 est renseignée ; les sessions organiques et conversions apparaîtront après la première collecte (toutes les heures).";
      break;
    case "BACKFILLING":
      title = "Reprise de l'historique GA4 en cours";
      body = run?.rangeTo
        ? `Données importées jusqu'au ${formatDayFr(run.rangeTo)} : les chiffres se complètent au fil des collectes.`
        : "Les chiffres se complètent au fil des collectes.";
      break;
    case "OK": {
      const last = formatInstant(status.lastSuccessAt);
      const cover = coverage(status);
      title = "Données GA4 à jour";
      body =
        [last ? `dernière collecte le ${last}` : null, cover]
          .filter(Boolean)
          .join(" · ") || null;
      break;
    }
    case "RETRYING":
      level = "warning";
      title = `La dernière collecte GA4 a échoué (tentative ${Math.min(run?.attempts ?? 1, MAX_ATTEMPTS)} sur ${MAX_ATTEMPTS})`;
      body = (
        <>
          {run?.error ? `${googleMessage(run.error)} ` : ""}Une nouvelle tentative est prévue
          automatiquement. Les chiffres affichés sont ceux de la dernière
          collecte réussie.
        </>
      );
      break;
    case "FAILED":
      level = "error";
      title = "La collecte GA4 est en échec";
      body = (
        <>
          {run?.error ? `${googleMessage(run.error)} ` : ""}Les {run?.attempts ?? MAX_ATTEMPTS} tentatives ont
          échoué : vérifiez l&apos;identifiant de propriété et l&apos;accès du
          compte Google dans les Paramètres, puis la collecte reprendra à la
          prochaine heure. {settings}
        </>
      );
      break;
  }

  const Icon =
    status.state === "OK"
      ? CheckCircle2
      : level === "error"
        ? OctagonAlert
        : level === "warning"
          ? AlertTriangle
          : Info;
  const compact = status.state === "OK";
  return (
    <div
      role={level === "info" ? "status" : "alert"}
      className={cn(
        "flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm",
        compact ? "border-border bg-transparent" : LEVEL_CLASS[level],
      )}
    >
      <Icon
        className={cn(
          "mt-0.5 size-4 shrink-0",
          compact ? "text-ok" : ICON_CLASS[level],
        )}
        aria-hidden
      />
      <p className="min-w-0 text-pretty">
        <span className="font-medium">{title}</span>
        {body && (
          <span className="text-muted-foreground">
            {compact ? " — " : ". "}
            {body}
          </span>
        )}
      </p>
    </div>
  );
}
