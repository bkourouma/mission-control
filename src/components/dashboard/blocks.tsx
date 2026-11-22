import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { AlertTriangle, Bell, CheckCircle2, Clock, FolderKanban, Loader2, MessageCircle, Server, XCircle } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyPanel, Panel } from "@/components/dashboard/panel";
import type { DashboardData, HealthState } from "@/lib/dashboard";
import { ago } from "@/lib/format";
import { cn } from "@/lib/utils";

// ─────────────────────────── Bandeau de statut ───────────────────────────

const HEALTH: Record<HealthState, { label: string; dot: string; text: string; pulse?: boolean }> = {
  ONLINE: { label: "En ligne", dot: "bg-ok", text: "text-ok", pulse: true },
  BUSY: { label: "Occupé", dot: "bg-high", text: "text-high", pulse: true },
  ERROR: { label: "Erreur", dot: "bg-urgent", text: "text-urgent" },
  OFFLINE: { label: "Hors ligne", dot: "bg-urgent", text: "text-urgent" },
  UNKNOWN: { label: "Non configuré", dot: "bg-muted-foreground/50", text: "text-muted-foreground" },
};

export function StatTile({ label, icon, children, className }: { label: string; icon: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 rounded-xl border border-border bg-card p-4", className)}>
      <p className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0">
        <span aria-hidden className="contents">
          {icon}
        </span>
        <span className="truncate">{label}</span>
      </p>
      <div className="mt-2">{children}</div>
    </div>
  );
}

export function VpsHealthTile({ health }: { health: DashboardData["health"] }) {
  const h = HEALTH[health.state];
  const metric = (label: string, v: number | null) => (v === null ? null : `${label} ${Math.round(v)}%`);
  const metrics = [metric("CPU", health.cpuPercent), metric("RAM", health.memPercent), metric("Disque", health.diskPercent)].filter(Boolean);
  return (
    <StatTile label="VPS · OpenClaw" icon={<Server />}>
      <p className={cn("flex items-center gap-2 text-2xl font-semibold tracking-tight", h.text)}>
        <span className="relative flex size-2.5 shrink-0" aria-hidden>
          {h.pulse && <span className={cn("absolute inline-flex size-full animate-ping rounded-full opacity-60", h.dot)} />}
          <span className={cn("relative inline-flex size-2.5 rounded-full", h.dot)} />
        </span>
        {h.label}
      </p>
      <p className="mt-1 truncate text-xs text-muted-foreground tabular-nums">
        {health.state === "UNKNOWN"
          ? "Aucun battement de cœur reçu"
          : [...metrics, health.message, health.receivedAt ? `vu ${ago(health.receivedAt.toISOString())}` : null].filter(Boolean).join(" · ")}
      </p>
    </StatTile>
  );
}

export function WhatsAppAlertsTile({ alerts }: { alerts: DashboardData["alerts"] }) {
  return (
    <StatTile label="Dernières alertes WhatsApp" icon={<Bell />}>
      {alerts.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucune alerte reçue pour le moment.</p>
      ) : (
        <ul className="space-y-1.5">
          {alerts.map((a) => (
            <li key={a.id} className="min-w-0 text-xs leading-snug">
              <span className="block truncate text-foreground/90">{a.body}</span>
              <span className="block text-muted-foreground tabular-nums">{ago(a.receivedAt.toISOString())}</span>
            </li>
          ))}
        </ul>
      )}
    </StatTile>
  );
}

// ─────────────────────────── OpenClaw & VPS ───────────────────────────

const TASK_ICON = {
  QUEUED: <Clock className="size-4 text-muted-foreground" />,
  RUNNING: <Loader2 className="size-4 animate-spin text-info" />,
  SUCCESS: <CheckCircle2 className="size-4 text-ok" />,
  ERROR: <XCircle className="size-4 text-urgent" />,
} as const;
const TASK_LABEL = { QUEUED: "En attente", RUNNING: "En cours", SUCCESS: "Terminée", ERROR: "Échec" } as const;

const duration = (ms: number | null) => (ms === null ? null : ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);

export function OpenClawPanel({ data }: { data: DashboardData }) {
  return (
    <Panel
      title="Actions OpenClaw & VPS"
      icon={<Server />}
      badge={
        <span className="flex items-center gap-1.5 text-[11px]">
          {data.runningCount > 0 && <span className="rounded-full bg-info/15 px-2 py-0.5 font-medium text-info">{data.runningCount} en cours</span>}
          {data.errorCount24h > 0 && <span className="rounded-full bg-urgent/15 px-2 py-0.5 font-medium text-urgent">{data.errorCount24h} échec{data.errorCount24h > 1 ? "s" : ""} / 24 h</span>}
        </span>
      }
    >
      {data.tasks.length === 0 ? (
        <EmptyPanel
          title="Aucune action reçue d'OpenClaw"
          code={`curl -X POST $APP_URL/api/ingest/openclaw \\\n  -H "Authorization: Bearer $INGEST_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"type":"task","name":"Sauvegarde","status":"SUCCESS"}'`}
        >
          Envoie tes tâches et battements de cœur à ce webhook (jeton <code className="font-mono">INGEST_TOKEN</code> du fichier .env).
        </EmptyPanel>
      ) : (
        <ul className="divide-y divide-border/60">
          {data.tasks.map((t) => {
            const when = t.finishedAt ?? t.startedAt ?? t.createdAt;
            return (
              <li key={t.id} className="flex items-start gap-3 px-4 py-2.5">
                <span className="mt-0.5 shrink-0" title={TASK_LABEL[t.status]}>
                  {TASK_ICON[t.status]}
                  <span className="sr-only">{TASK_LABEL[t.status]}</span>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex min-w-0 items-center gap-2 text-[13px]">
                    <span className="min-w-0 truncate font-medium">{t.name}</span>
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] leading-none text-muted-foreground uppercase">{t.kind}</span>
                  </p>
                  {t.message && <p className={cn("truncate text-xs", t.status === "ERROR" ? "text-urgent/90" : "text-muted-foreground")}>{t.message}</p>}
                </div>
                <div className="shrink-0 text-right text-[11px] text-muted-foreground tabular-nums">
                  <p>{ago(when.toISOString())}</p>
                  {duration(t.durationMs) && <p>{duration(t.durationMs)}</p>}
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

const MILESTONE_DOT = { DONE: "bg-ok", DOING: "bg-info", BLOCKED: "bg-urgent", TODO: "bg-muted-foreground/40" } as const;

export function ProjectsPanel({ projects }: { projects: DashboardData["projects"] }) {
  return (
    <Panel title="Projets actifs" icon={<FolderKanban />} href="/projects" hrefLabel="Ouvrir le Kanban">
      {projects.length === 0 ? (
        <EmptyPanel title="Aucun projet suivi">
          Crée ton premier projet dans <Link href="/projects" className="text-primary underline-offset-2 hover:underline">Projets</Link> : chaque projet a son tableau Kanban.
        </EmptyPanel>
      ) : (
        <ul className="divide-y divide-border/60">
          {projects.map((p) => {
            const done = p.milestones.filter((m) => m.status === "DONE").length;
            const blocked = p.milestones.filter((m) => m.status === "BLOCKED");
            return (
              <li key={p.id} className="space-y-2 px-4 py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <Link href={`/projects/${p.id}`} className="min-w-0 truncate rounded-sm text-[13px] font-medium underline-offset-2 outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                    {p.name}
                  </Link>
                  <p className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {done}/{p.milestones.length} tâches · <span className="font-semibold text-foreground">{p.progress}%</span>
                  </p>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={p.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`Avancement de ${p.name}`}>
                  <div className="h-full rounded-full transition-all" style={{ width: `${p.progress}%`, backgroundColor: p.color }} />
                </div>
                <div className="flex items-center gap-1" aria-hidden>
                  {p.milestones.map((m) => (
                    <span key={m.id} title={`${m.title} — ${m.status}`} className={cn("h-1 flex-1 rounded-full", MILESTONE_DOT[m.status])} />
                  ))}
                </div>
                {blocked.map((m) => (
                  <p key={m.id} className="flex items-start gap-1.5 text-xs text-urgent">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                    <span className="min-w-0 break-words">
                      <span className="font-medium">{m.title}</span>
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
    <Panel title="Alertes & échanges WhatsApp" icon={<MessageCircle />}>
      {messages.length === 0 ? (
        <EmptyPanel
          title="Aucun message WhatsApp reçu"
          code={`curl -X POST $APP_URL/api/ingest/whatsapp \\\n  -H "Authorization: Bearer $INGEST_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"contact":"Assistant","body":"Sauvegarde terminée","isAlert":true}'`}
        >
          Branche ta passerelle (Evolution API, Baileys, Twilio…) sur ce webhook.
        </EmptyPanel>
      ) : (
        <ul className="divide-y divide-border/60">
          {messages.map((m) => (
            <li key={m.id} className="flex items-start gap-3 px-4 py-2.5">
              <span role="img" aria-label={m.isAlert ? "Alerte" : "Message"} className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full", m.isAlert ? "bg-high/15 text-high" : "bg-muted text-muted-foreground")}>
                {m.isAlert ? <Bell className="size-3.5" /> : <MessageCircle className="size-3.5" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-baseline justify-between gap-2 text-[13px]">
                  <span className="min-w-0 truncate font-medium">{m.contact}</span>
                  <time className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{format(m.receivedAt, "d MMM HH:mm", { locale: fr })}</time>
                </p>
                <p className="line-clamp-2 break-words text-xs text-muted-foreground">{m.body}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
