"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bell, History, CheckCircle2, Loader2, MessageCircle, Moon, Send, XCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api-client";
import { ago } from "@/lib/format";
import { STALE_AFTER_DAYS } from "@/lib/repos";
import { cn } from "@/lib/utils";

interface AlertsData {
  settings: {
    enabled: boolean;
    recipient: string | null;
    alertEmail: boolean;
    emailMinPriority: "HIGH" | "URGENT";
    alertBlocked: boolean;
    alertOverdue: boolean;
    alertTaskError: boolean;
    alertVpsOffline: boolean;
    alertCiFailed: boolean;
    alertStale: boolean;
    alertDueSoon: boolean;
    morningDigest: boolean;
    alertYoutube: boolean;
    alertSeo: boolean;
    youtubeWeekly: boolean;
    alertAutopilot: boolean;
    autopilotWeekly: boolean;
    digestTime: string;
    quietEnabled: boolean;
    quietStart: string;
    quietEnd: string;
  };
  gateway: { configured: boolean; provider: "evolution" | "twilio" | "webhook" | "openclaw" | null; missing: string[] };
  effectiveRecipient: string | null;
  log: { id: string; kind: string; text: string; status: "SENT" | "FAILED"; attempts: number; error: string | null; at: string }[];
}

const PROVIDER_LABEL = { evolution: "Evolution API", twilio: "Twilio", webhook: "Webhook personnalisé", openclaw: "OpenClaw (file d'attente)" } as const;
const KIND_LABEL: Record<string, string> = {
  email: "Email",
  "card-blocked": "Tâche bloquée",
  "card-overdue": "Tâche en retard",
  "task-error": "Échec OpenClaw",
  "vps-offline": "VPS hors ligne",
  "repo-ci": "CI en échec",
  "project-stale": "Projet sans activité",
  "card-due-soon": "Échéance demain",
  digest: "Résumé du matin",
};

const ALERTS_KEY = ["alerts"] as const;

export function AlertsView() {
  const { data, isLoading, error, refetch, isFetching } = useQuery({ queryKey: ALERTS_KEY, queryFn: () => api<AlertsData>("/api/alerts"), refetchInterval: 15_000 });

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 md:p-8">
      <PageHeader
        title="Alertes WhatsApp"
        description="Reçois sur WhatsApp ce qui ne peut pas attendre : emails urgents, tâches bloquées ou en retard, CI en échec, pannes du VPS — et un résumé de tes projets chaque matin."
      />
      {isLoading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Chargement des alertes">
          <Skeleton className="h-32" />
          <Skeleton className="h-56" />
        </div>
      ) : error || !data ? (
        <EmptyState
          icon={<AlertTriangle />}
          title="Chargement impossible"
          description={error?.message ?? "Les réglages d'alertes n'ont pas pu être chargés."}
          action={
            <Button variant="outline" onClick={() => refetch()} disabled={isFetching} className="pointer-coarse:min-h-10">
              Réessayer
            </Button>
          }
        />
      ) : (
        <AlertsForm data={data} />
      )}
    </div>
  );
}

function Rule({ id, title, hint, checked, onChange, children }: { id: string; title: string; hint: string; checked: boolean; onChange: (v: boolean) => void; children?: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <Switch id={id} size="sm" checked={checked} onCheckedChange={onChange} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <Label htmlFor={id} className="font-medium">
          {title}
        </Label>
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
        {checked && children}
      </div>
    </li>
  );
}

function AlertsForm({ data }: { data: AlertsData }) {
  const qc = useQueryClient();
  const s = data.settings;
  const [recipient, setRecipient] = useState(s.recipient ?? "");

  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) => api<{ ok: true; enabled: boolean; recipient: string | null }>("/api/alerts/settings", { method: "PUT", body: patch }),
    // La sauvegarde du numéro a son propre message (avec le numéro normalisé par le serveur).
    onSuccess: (_r, patch) => {
      if (!("recipient" in patch)) toast.success("Réglage enregistré");
    },
    onError: (err) => toast.error(err.message),
    onSettled: () => qc.invalidateQueries({ queryKey: ALERTS_KEY }),
  });
  const test = useMutation({
    mutationFn: () => api<{ to: string; queued?: boolean }>("/api/alerts/test", { method: "POST" }),
    onSuccess: (r) => toast.success(r.queued ? `Message de test mis en file d'attente pour ${r.to} : OpenClaw l'enverra dans un instant.` : `Message de test envoyé à ${r.to}`),
    onError: (err) => toast.error(err.message, { duration: 10_000 }),
    onSettled: () => qc.invalidateQueries({ queryKey: ALERTS_KEY }),
  });
  const set = (patch: Record<string, unknown>) => save.mutate(patch);

  const recipientChanged = recipient.trim() !== (s.recipient ?? "");
  const ready = data.gateway.configured && !!data.effectiveRecipient;

  return (
    <>
      {/* ── Passerelle ── */}
      <section className="rounded-xl border border-border bg-card p-4">
        <div className="flex items-start gap-3">
          <span className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg", data.gateway.configured ? "bg-ok/12 text-ok" : "bg-high/12 text-high")}>
            <MessageCircle className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold">Passerelle WhatsApp</h2>
            {data.gateway.configured ? (
              <p className="text-sm text-muted-foreground">
                Connectée via <strong className="text-foreground">{data.gateway.provider ? PROVIDER_LABEL[data.gateway.provider] : ""}</strong> (réglée dans le fichier <code className="font-mono">.env</code>).
                {data.gateway.provider === "openclaw" && " Les messages sont déposés dans une file d'attente : c'est le script d'OpenClaw sur le VPS qui les envoie."}
              </p>
            ) : (
              <div className="text-sm text-muted-foreground">
                <p className="flex items-center gap-1.5 text-high">
                  <AlertTriangle className="size-3.5" /> Non configurée. Il manque dans <code className="font-mono">.env</code> :
                </p>
                <ul className="mt-1 list-inside list-disc font-mono text-xs">
                  {data.gateway.missing.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
                <p className="mt-2 text-xs">Puis redémarre le site et le worker. Détails dans le README (section « Alertes WhatsApp »).</p>
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="al-to">Numéro qui reçoit les alertes</Label>
            <div className="flex gap-2">
              <Input id="al-to" className="pointer-coarse:min-h-10" value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="+224 620 00 00 00" inputMode="tel" autoComplete="off" />
              <Button variant="outline" className="pointer-coarse:min-h-10" disabled={!recipientChanged || save.isPending} onClick={() =>
                  // Le serveur normalise le numéro (+225 01 … → +22501…) : on affiche la valeur enregistrée, sinon le bouton
                  // resterait actif comme si rien n'avait été enregistré.
                  save.mutate(
                    { recipient: recipient.trim() || null },
                    {
                      onSuccess: (r) => {
                        setRecipient(r.recipient ?? "");
                        toast.success(r.recipient ? `Numéro enregistré : ${r.recipient}` : "Numéro retiré");
                      },
                    },
                  )
                }
              >
                Enregistrer
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Format international avec l&apos;indicatif du pays.{!s.recipient && data.effectiveRecipient && ` Actuellement : ${data.effectiveRecipient} (défini dans .env).`}</p>
          </div>
          <Button variant="outline" className="pointer-coarse:min-h-10" disabled={!ready || test.isPending} onClick={() => test.mutate()} title={ready ? undefined : "Configure la passerelle et le numéro d'abord"}>
            {test.isPending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Send data-icon="inline-start" />} Envoyer un test
          </Button>
        </div>
      </section>

      {/* ── Interrupteur général ── */}
      <section className={cn("flex items-center gap-4 rounded-xl border p-4", s.enabled ? "border-ok/40 bg-ok/5" : "border-border bg-card")}>
        <Bell className={cn("size-5 shrink-0", s.enabled ? "text-ok" : "text-muted-foreground")} />
        <div className="min-w-0 flex-1">
          <Label htmlFor="al-on" className="text-base font-semibold">
            Alertes {s.enabled ? "activées" : "désactivées"}
          </Label>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {s.enabled ? "Seules les situations apparues APRÈS l'activation déclenchent un message." : "À l'activation, rien n'est renvoyé sur l'existant : tu ne recevras que ce qui arrive ensuite."}
          </p>
        </div>
        <Switch id="al-on" checked={s.enabled} disabled={save.isPending || (!s.enabled && !ready)} onCheckedChange={(v) => set({ enabled: v })} />
      </section>
      {!s.enabled && !ready && <p className="-mt-3 text-xs text-muted-foreground">Configure la passerelle et le numéro pour pouvoir activer les alertes.</p>}

      {/* ── Règles ── */}
      <section className={cn("overflow-hidden rounded-xl border border-border bg-card", !s.enabled && "opacity-70")}>
        <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">Quand m&apos;alerter ?</h2>
        <ul className="divide-y divide-border/60">
          <Rule id="r-email" title="Un email important arrive" hint="Non lu, dans un compte connecté (les comptes de démonstration n'alertent jamais)." checked={s.alertEmail} onChange={(v) => set({ alertEmail: v })}>
            <div className="mt-2 max-w-xs space-y-1">
              <Label htmlFor="r-prio" className="text-xs font-normal text-muted-foreground">
                À partir de la priorité
              </Label>
              <NativeSelect id="r-prio" value={s.emailMinPriority} onChange={(e) => set({ emailMinPriority: e.target.value })}>
                <option value="URGENT">Urgent seulement (recommandé)</option>
                <option value="HIGH">Élevée et urgent (plus de messages)</option>
              </NativeSelect>
            </div>
          </Rule>
          <Rule id="r-blocked" title="Une tâche passe en « Bloqué »" hint="Dans le Kanban, avec le motif du blocage." checked={s.alertBlocked} onChange={(v) => set({ alertBlocked: v })} />
          <Rule id="r-overdue" title="Une tâche devient en retard" hint="Le lendemain de son échéance, si elle n'est pas terminée." checked={s.alertOverdue} onChange={(v) => set({ alertOverdue: v })} />
          <Rule id="r-task" title="Une tâche OpenClaw échoue" hint="Quand OpenClaw signale une tâche en erreur." checked={s.alertTaskError} onChange={(v) => set({ alertTaskError: v })} />
          <Rule id="r-vps" title="Le VPS ne donne plus signe de vie" hint="Aucun battement de cœur depuis plus de 5 minutes." checked={s.alertVpsOffline} onChange={(v) => set({ alertVpsOffline: v })} />
          <Rule id="r-ci" title="La CI d'un dépôt échoue" hint="Projets actifs, d'après les relevés d'OpenClaw : une alerte par échec, avec le commit et le lien de l'exécution." checked={s.alertCiFailed} onChange={(v) => set({ alertCiFailed: v })} />
          <Rule
            id="r-stale"
            title="Un projet n'avance plus"
            hint={`Aucun commit depuis plus de ${STALE_AFTER_DAYS} jours sur un projet actif (au plus un message par semaine et par projet). Seuls les projets devenus inactifs après l'activation sont signalés.`}
            checked={s.alertStale}
            onChange={(v) => set({ alertStale: v })}
          />
          <Rule id="r-due" title="Une échéance approche" hint="La veille de l'échéance d'une tâche non terminée." checked={s.alertDueSoon} onChange={(v) => set({ alertDueSoon: v })} />
          <Rule
            id="r-youtube"
            title="Une de tes vidéos YouTube décolle ou cale"
            hint="À 1 h (seulement si elle décolle), 6 h, 24 h et 48 h après sa sortie, comparée à tes 10 vidéos précédentes au même âge. Aussi : une vidéo d'un concurrent qui fait ×3 en 24 h."
            checked={s.alertYoutube}
            onChange={(v) => set({ alertYoutube: v })}
          />
          <Rule
            id="r-seo"
            title="Alertes SEO"
            hint="Chutes de position, baisse de trafic, problèmes d'audit, pages en erreur et rappels du plan d'actions de vos sites."
            checked={s.alertSeo}
            onChange={(v) => set({ alertSeo: v })}
          />
          <Rule
            id="r-youtube-weekly"
            title="Point YouTube du lundi"
            hint="Abonnés, vues et heures de la semaine, meilleure vidéo et 3 actions à faire. Envoyé le lundi à l'heure du résumé du matin."
            checked={s.youtubeWeekly}
            onChange={(v) => set({ youtubeWeekly: v })}
          />
          <Rule
            id="r-autopilot"
            title="Autopilote SEO : proposition de modification (PR) qui attend votre validation, refus du second agent, retour arrière"
            hint="Un message quand l'autopilote bloque une PR en attente de votre validation, quand le vérificateur (second agent) refuse une modification, quand un retour arrière est effectué ou quand le budget est atteint. Une modification validée par le vérificateur est fusionnée automatiquement lorsque la fusion automatique est activée : vous n'êtes alerté que si quelque chose la bloque."
            checked={s.alertAutopilot}
            onChange={(v) => set({ alertAutopilot: v })}
          />
          <Rule
            id="r-autopilot-weekly"
            title="Résumé de l'autopilote SEO chaque lundi"
            hint="Ce que l'autopilote a fait la semaine passée : modifications fusionnées automatiquement, refusées, annulées et budget consommé. Envoyé le lundi à l'heure du résumé du matin."
            checked={s.autopilotWeekly}
            onChange={(v) => set({ autopilotWeekly: v })}
          />
          <Rule
            id="r-digest"
            title="Résumé du matin"
            hint="Un message par jour : projets actifs, blocages, CI en échec, retards, projets sans activité. Envoyé même si rien d'urgent ; respecte les heures calmes."
            checked={s.morningDigest}
            onChange={(v) => set({ morningDigest: v })}
          >
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
              <Label htmlFor="r-digest-time" className="text-xs font-normal text-muted-foreground">
                Envoyé à
              </Label>
              <Input id="r-digest-time" type="time" value={s.digestTime} onChange={(e) => e.target.value && set({ digestTime: e.target.value })} className="w-28 pointer-coarse:min-h-10" />
              <span className="text-xs text-muted-foreground">(heure du serveur)</span>
            </div>
          </Rule>
        </ul>
      </section>

      {/* ── Heures calmes ── */}
      <section className={cn("rounded-xl border border-border bg-card p-4", !s.enabled && "opacity-70")}>
        <div className="flex items-start gap-3">
          <Moon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3">
              <Switch id="q-on" size="sm" checked={s.quietEnabled} onCheckedChange={(v) => set({ quietEnabled: v })} />
              <Label htmlFor="q-on" className="font-medium">
                Heures calmes
              </Label>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Pas de message pendant cette plage. Ce qui arrive entre-temps t&apos;est envoyé, regroupé, à la fin de la plage (le résumé du matin, lui, n&apos;est pas rattrapé le lendemain).</p>
            {s.quietEnabled && (
              <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                <Label htmlFor="q-start" className="font-normal">
                  De
                </Label>
                <Input id="q-start" type="time" value={s.quietStart} onChange={(e) => e.target.value && set({ quietStart: e.target.value })} className="w-28 pointer-coarse:min-h-10" />
                <Label htmlFor="q-end" className="font-normal">
                  à
                </Label>
                <Input id="q-end" type="time" value={s.quietEnd} onChange={(e) => e.target.value && set({ quietEnd: e.target.value })} className="w-28 pointer-coarse:min-h-10" />
                <span className="text-xs text-muted-foreground">(heure du serveur)</span>
              </div>
            )}
          </div>
        </div>
      </section>

      <p className="text-xs text-muted-foreground">
        Les alertes sont regroupées en un seul message par passage (30 s), avec un maximum de 6 messages par heure. Si l&apos;envoi échoue, il est retenté 3 fois. Le worker doit tourner (<code className="font-mono">npm run worker</code>).
      </p>

      {/* ── Historique ── */}
      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">
          Historique récent <span className="font-normal text-muted-foreground" aria-live="polite">({data.log.length})</span>
        </h2>
        {data.log.length === 0 ? (
          <EmptyState icon={<History />} title="Aucune alerte envoyée pour l'instant" description="Les messages envoyés apparaîtront ici." />
        ) : (
          <ul className="divide-y divide-border/60">
            {data.log.map((l) => (
              <li key={l.id} className="flex items-start gap-3 px-4 py-2.5">
                {l.status === "SENT" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" role="img" aria-label="Envoyée" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-urgent" role="img" aria-label="Échec" />}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-muted-foreground">
                    {KIND_LABEL[l.kind] ?? l.kind} · <time dateTime={l.at} title={new Date(l.at).toLocaleString("fr-FR")}>{ago(l.at)}</time>
                    {l.status === "FAILED" ? ` · échec (${l.attempts}/3)` : " · envoyée"}
                  </p>
                  <p className="line-clamp-2 text-[13px] whitespace-pre-line">{l.text.split("\n").slice(0, 2).join("\n")}</p>
                  {l.error && <p className="text-xs text-urgent">{l.error}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
