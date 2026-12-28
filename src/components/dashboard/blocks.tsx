import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { AlertTriangle, Bell, CheckCircle2, Clock, FolderKanban, Loader2, MessageCircle, Server, XCircle } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { LongText } from "@/components/dashboard/long-text";
import { Panel } from "@/components/dashboard/panel";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Progress } from "@/components/ui/progress";
import { StatCard } from "@/components/ui/stat-card";
import type { DashboardData, HealthState } from "@/lib/dashboard";
import { ago } from "@/lib/format";
import { STATUS_META } from "@/lib/kanban";
import { cn } from "@/lib/utils";

// ─────────────────────────── Chiffres clés ───────────────────────────

const HEALTH: Record<HealthState, { label: string; dot: string; text: string; pulse?: boolean }> = {
  ONLINE: { label: "En ligne", dot: "bg-success", text: "text-success", pulse: true },
  BUSY: { label: "Occupé", dot: "bg-warning", text: "text-warning", pulse: true },
  ERROR: { label: "Erreur", dot: "bg-urgent", text: "text-urgent" },
  OFFLINE: { label: "Hors ligne", dot: "bg-urgent", text: "text-urgent" },
  UNKNOWN: { label: "Non configuré", dot: "bg-muted-foreground", text: "text-muted-foreground" },
};

export function VpsHealthTile({ health, className }: { health: DashboardData["health"]; className?: string }) {
  const h = HEALTH[health.state];
  const metric = (label: string, v: number | null) => (v === null ? null : `${label}\u00a0${Math.round(v)}\u00a0%`);
  const metrics = [metric("Processeur", health.cpuPercent), metric("Mémoire", health.memPercent), metric("Disque", health.diskPercent)].filter(Boolean);
  const rest = [health.message, health.receivedAt ? `vu ${ago(health.receivedAt.toISOString())}` : null].filter(Boolean);
  return (
    <StatCard
      label="Serveur OpenClaw (VPS)"
      icon={<Server />}
      href="#actions-serveur"
      help="VPS : le serveur loué qui fait tourner OpenClaw, l'assistant qui exécute les tâches automatiques. Processeur : puissance utilisée. Mémoire : mémoire vive occupée. Disque : espace de stockage rempli."
      className={className}
      value={
        <span className={cn("flex items-center gap-2", h.text)}>
          <span className="relative flex size-2.5 shrink-0" aria-hidden>
            {h.pulse && <span className={cn("absolute inline-flex size-full animate-ping rounded-full opacity-60 motion-reduce:animate-none", h.dot)} />}
            <span className={cn("relative inline-flex size-2.5 rounded-full", h.dot)} />
          </span>
          {h.label}
        </span>
      }
      hint={
        health.state === "UNKNOWN" ? (
          "Aucun signe de vie reçu du serveur."
        ) : (
          <span className="block tabular-nums">
            {metrics.length > 0 && <span className="block">{metrics.join(" · ")}</span>}
            <span className="block break-words">{rest.join(" · ")}</span>
          </span>
        )
      }
    />
  );
}

export function WhatsAppAlertsTile({ alerts, className }: { alerts: DashboardData["alerts"]; className?: string }) {
  const [latest] = alerts;
  return (
    <StatCard
      label="Dernières alertes WhatsApp"
      icon={<Bell />}
      href="#whatsapp"
      className={className}
      value={latest ? ago(latest.receivedAt.toISOString()) : "Aucune"}
      hint={
        latest ? (
          <ul className="space-y-1.5">
            {alerts.map((a, i) => (
              <li key={a.id} className="min-w-0">
                <span className="line-clamp-2 break-words">{a.body}</span>
                {i > 0 && <span className="block tabular-nums">{ago(a.receivedAt.toISOString())}</span>}
              </li>
            ))}
          </ul>
        ) : (
          "Les alertes envoyées par l'assistant apparaîtront ici."
        )
      }
    />
  );
}

// ─────────────────────────── Actions automatiques ───────────────────────────

const TASK_ICON = {
  QUEUED: <Clock className="size-4 text-muted-foreground" aria-hidden />,
  RUNNING: <Loader2 className="size-4 animate-spin text-info motion-reduce:animate-none" aria-hidden />,
  SUCCESS: <CheckCircle2 className="size-4 text-success" aria-hidden />,
  ERROR: <XCircle className="size-4 text-urgent" aria-hidden />,
} as const;
const TASK_LABEL = { QUEUED: "En attente", RUNNING: "En cours", SUCCESS: "Terminée", ERROR: "Échec" } as const;
const KIND_LABEL: Record<string, string> = { cron: "Programmée", agent: "Assistant", script: "Script", task: "Tâche" };

const duration = (ms: number | null) => (ms === null ? null : ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);

/** Exemple destiné à la personne qui branche l'outil : replié, pour ne pas encombrer l'écran. */
function TechHelp({ intro, code }: { intro: ReactNode; code: string }) {
  return (
    <details className="w-full max-w-md text-left">
      <summary className="type-caption flex min-h-11 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        Aide pour la personne technique
      </summary>
      <p className="type-caption mb-2 text-muted-foreground">{intro}</p>
      <pre className="rounded-lg bg-surface-sunken p-3 font-mono text-xs break-all whitespace-pre-wrap text-muted-foreground">{code}</pre>
    </details>
  );
}

export function OpenClawPanel({ data }: { data: DashboardData }) {
  return (
    <Panel
      id="actions-serveur"
      title="Actions automatiques du serveur"
      icon={<Server />}
      help={<InfoTip label="Actions automatiques" text="Ce qu'OpenClaw, l'assistant installé sur votre serveur (VPS), a fait ou va faire tout seul : sauvegardes, relances, rapports." />}
      badge={
        <span className="flex flex-wrap items-center gap-1.5">
          {data.runningCount > 0 && <Badge variant="info">{data.runningCount} en cours</Badge>}
          {data.errorCount24h > 0 && (
            <Badge variant="urgent">
              {data.errorCount24h} échec{data.errorCount24h > 1 ? "s" : ""} / 24 h
            </Badge>
          )}
        </span>
      }
    >
      {data.tasks.length === 0 ? (
        <EmptyState icon={<Server />} title="Aucune action reçue d'OpenClaw" description="Les tâches que votre assistant exécute sur le serveur s'afficheront ici, avec leur résultat.">
          <TechHelp
            intro={
              <>
                Envoyer les tâches et signes de vie à ce webhook (jeton <code className="font-mono">INGEST_TOKEN</code> du fichier .env).
              </>
            }
            code={`curl -X POST $APP_URL/api/ingest/openclaw \\\n  -H "Authorization: Bearer $INGEST_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"type":"task","name":"Sauvegarde","status":"SUCCESS"}'`}
          />
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {data.tasks.map((t) => {
            const when = t.finishedAt ?? t.startedAt ?? t.createdAt;
            return (
              <li key={t.id} className="flex items-start gap-3 px-4 py-2.5">
                <span className="mt-0.5 shrink-0" title={TASK_LABEL[t.status]}>
                  {TASK_ICON[t.status]}
                  <span className="sr-only">{TASK_LABEL[t.status]}</span>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="type-body min-w-0 font-medium break-words">{t.name}</p>
                  {t.message && <LongText text={t.message} className={t.status === "ERROR" ? "text-urgent" : "text-muted-foreground"} />}
                  <p className="type-caption mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground tabular-nums">
                    <Badge variant="secondary">{KIND_LABEL[t.kind] ?? t.kind}</Badge>
                    {t.status === "ERROR" && <span className="font-medium text-urgent">Échec</span>}
                    <span>{ago(when.toISOString())}</span>
                    {duration(t.durationMs) && <span>durée {duration(t.durationMs)}</span>}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

// ─────────────────────────── Projets ───────────────────────────

const MILESTONE_DOT = { DONE: "bg-success", DOING: "bg-info", BLOCKED: "bg-urgent", TODO: "bg-muted-foreground/40" } as const;

export function ProjectsPanel({ projects }: { projects: DashboardData["projects"] }) {
  return (
    <Panel title="Projets actifs" icon={<FolderKanban />} href="/projects" hrefLabel="Voir les projets">
      {projects.length === 0 ? (
        <EmptyState
          icon={<FolderKanban />}
          title="Aucun projet suivi"
          description="Chaque projet a son tableau de tâches ; son avancement et ses blocages s'affichent ici."
          action={
            <Link href="/projects" className={buttonVariants({ variant: "outline" })}>
              Créer un projet
            </Link>
          }
        />
      ) : (
        <ul className="divide-y divide-border">
          {projects.map((p) => {
            const done = p.milestones.filter((m) => m.status === "DONE").length;
            const blocked = p.milestones.filter((m) => m.status === "BLOCKED");
            return (
              <li key={p.id} className="space-y-2 px-4 pt-1 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <Link href={`/projects/${p.id}`} className="flex min-h-11 min-w-0 flex-1 basis-40 items-center gap-2 rounded-sm outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: p.color }} aria-hidden />
                    <span className="type-body min-w-0 font-medium break-words">{p.name}</span>
                  </Link>
                  <p className="type-caption text-muted-foreground tabular-nums">
                    {p.milestones.length ? (
                      <>
                        {done}/{p.milestones.length} tâches · <span className="font-semibold text-foreground">{p.progress} %</span>
                      </>
                    ) : (
                      "Aucune tâche"
                    )}
                  </p>
                </div>
                {p.milestones.length > 0 && (
                  <>
                    <Progress label={`Avancement de ${p.name}`} value={p.progress} hideLabel showValue={false} />
                    <div className="flex items-center gap-1" aria-hidden>
                      {p.milestones.map((m) => (
                        <span key={m.id} title={`${m.title} : ${STATUS_META[m.status].label}`} className={cn("h-1 flex-1 rounded-full", MILESTONE_DOT[m.status])} />
                      ))}
                    </div>
                  </>
                )}
                {blocked.map((m) => (
                  <p key={m.id} className="type-caption flex items-start gap-1.5 text-urgent">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span className="min-w-0 break-words">
                      <span className="font-medium">Bloqué : {m.title}</span>
                      {m.blocker ? ` — ${m.blocker}` : ""}
                    </span>
                  </p>
                ))}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

// ─────────────────────────── WhatsApp ───────────────────────────

export function WhatsAppPanel({ messages }: { messages: DashboardData["messages"] }) {
  return (
    <Panel id="whatsapp" title="Alertes et échanges WhatsApp" icon={<MessageCircle />}>
      {messages.length === 0 ? (
        <EmptyState icon={<MessageCircle />} title="Aucun message WhatsApp reçu" description="Les alertes de votre assistant et les messages reçus sur WhatsApp s'afficheront ici.">
          <TechHelp
            intro="Brancher la passerelle (Evolution API, Baileys, Twilio…) sur ce webhook."
            code={`curl -X POST $APP_URL/api/ingest/whatsapp \\\n  -H "Authorization: Bearer $INGEST_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"contact":"Assistant","body":"Sauvegarde terminée","isAlert":true}'`}
          />
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {messages.map((m) => (
            <li key={m.id} className="flex items-start gap-3 px-4 py-2.5">
              <span role="img" aria-label={m.isAlert ? "Alerte" : "Message"} className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full", m.isAlert ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground")}>
                {m.isAlert ? <Bell className="size-3.5" aria-hidden /> : <MessageCircle className="size-3.5" aria-hidden />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="type-body flex min-w-0 items-baseline justify-between gap-2">
                  <span className="min-w-0 font-medium break-words">{m.contact}</span>
                  <time dateTime={m.receivedAt.toISOString()} className="type-caption shrink-0 text-muted-foreground tabular-nums">
                    {format(m.receivedAt, "d MMM HH:mm", { locale: fr })}
                  </time>
                </p>
                <LongText text={m.body} className="text-muted-foreground" />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
