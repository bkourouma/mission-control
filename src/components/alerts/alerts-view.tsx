"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, History, MessageCircle, Send, XCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { TechnicalHelp } from "@/components/accounts/technical-help";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api-client";
import { ago } from "@/lib/format";
import { STALE_AFTER_DAYS } from "@/lib/repos";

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
  "vps-offline": "Serveur hors ligne",
  "repo-ci": "CI en échec",
  "project-stale": "Projet sans activité",
  "card-due-soon": "Échéance demain",
  digest: "Résumé du matin",
};

const ALERTS_KEY = ["alerts"] as const;

export function AlertsView() {
  const { data, isLoading, error, refetch, isFetching } = useQuery({ queryKey: ALERTS_KEY, queryFn: () => api<AlertsData>("/api/alerts"), refetchInterval: 15_000 });

  return (
    <PageShell size="narrow">
      <PageHeader
        title="Alertes WhatsApp"
        description="Recevez sur WhatsApp ce qui ne peut pas attendre : emails urgents, tâches bloquées ou en retard, pannes du serveur — et un résumé de vos projets chaque matin."
      />
      {isLoading ? (
        <div className="space-y-6" aria-busy="true" aria-label="Chargement des alertes">
          <Skeleton className="h-44 rounded-xl" />
          <Skeleton className="h-20 rounded-xl" />
          <div className="space-y-3 rounded-xl border border-border bg-card p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        </div>
      ) : !data ? (
        <ErrorState title="Impossible de charger les réglages d'alertes" description={error?.message} onRetry={() => void refetch()} retrying={isFetching} />
      ) : (
        <AlertsForm data={data} />
      )}
    </PageShell>
  );
}

function Rule({ id, title, hint, checked, onChange, children }: { id: string; title: string; hint: string; checked: boolean; onChange: (v: boolean) => void; children?: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <Switch id={id} checked={checked} onCheckedChange={onChange} aria-describedby={`${id}-hint`} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <Label htmlFor={id} className="leading-snug font-medium pointer-coarse:py-1">
          {title}
        </Label>
        <p id={`${id}-hint`} className="type-caption mt-1 text-muted-foreground">
          {hint}
        </p>
        {checked && children}
      </div>
    </li>
  );
}

/** Groupe de règles sous un même sujet. */
function RuleGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-border">
      <h3 className="bg-surface-sunken px-4 py-2 text-xs font-semibold text-muted-foreground">{title}</h3>
      <ul className="divide-y divide-border">{children}</ul>
    </section>
  );
}

function AlertsForm({ data }: { data: AlertsData }) {
  const qc = useQueryClient();
  const s = data.settings;
  const [recipient, setRecipient] = useState(s.recipient ?? "");
  const [recipientError, setRecipientError] = useState("");

  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) => api("/api/alerts/settings", { method: "PUT", body: patch }),
    onSuccess: () => toast.success("Réglage enregistré"),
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
  const saveRecipient = () => save.mutate({ recipient: recipient.trim() || null }, { onError: (err) => setRecipientError(err.message) });

  const recipientChanged = recipient.trim() !== (s.recipient ?? "");
  const ready = data.gateway.configured && !!data.effectiveRecipient;

  return (
    <>
      {/* ── Interrupteur général ── */}
      <Card>
        <CardContent className="flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor="al-on" className="type-section-title py-1">
                Alertes {s.enabled ? "activées" : "désactivées"}
              </Label>
              {s.enabled && <Badge variant={ready ? "success" : "warning"}>{ready ? "En service" : "Rien ne partira"}</Badge>}
            </div>
            <p className="type-caption mt-0.5 text-muted-foreground">
              {s.enabled ? "Seules les situations apparues après l'activation déclenchent un message." : "À l'activation, rien n'est renvoyé sur l'existant : vous ne recevrez que ce qui arrive ensuite."}
            </p>
            {!s.enabled && !ready && <p className="type-caption mt-1 text-warning">Pour activer : WhatsApp doit être branché et un numéro enregistré (ci-dessous).</p>}
          </div>
          <Switch id="al-on" checked={s.enabled} disabled={save.isPending || (!s.enabled && !ready)} onCheckedChange={(v) => set({ enabled: v })} />
        </CardContent>
      </Card>

      {/* ── Passerelle ── */}
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <MessageCircle aria-hidden className="size-4 text-muted-foreground" />
            <h2>Connexion WhatsApp</h2>
            <Badge variant={data.gateway.configured ? "success" : "warning"}>{data.gateway.configured ? "Branché" : "Non branché"}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {data.gateway.configured ? (
            <div>
              <p className="type-body text-muted-foreground">
                Messages envoyés via <strong className="text-foreground">{data.gateway.provider ? PROVIDER_LABEL[data.gateway.provider] : ""}</strong>.
                {data.gateway.provider === "openclaw" && " Ils sont mis en file d'attente, puis envoyés par OpenClaw depuis votre serveur."}
              </p>
              <TechnicalHelp>
                <p>
                  Passerelle réglée dans le fichier <code className="font-mono">.env</code>.
                </p>
              </TechnicalHelp>
            </div>
          ) : (
            <Alert variant="warning" role="none" title="Aucun message ne peut partir pour l'instant">
              <p>WhatsApp n&apos;est pas encore branché. Demandez à la personne qui gère l&apos;installation de le configurer.</p>
              <TechnicalHelp>
                <p>
                  Il manque dans <code className="font-mono">.env</code> :
                </p>
                <ul className="list-inside list-disc font-mono">
                  {data.gateway.missing.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
                <p>Puis redémarrer le site et le worker. Détails dans le README (section « Alertes WhatsApp »).</p>
              </TechnicalHelp>
            </Alert>
          )}

          <form
            noValidate
            className="space-y-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (recipientChanged && !save.isPending) saveRecipient();
            }}
          >
            <Label htmlFor="al-to">Numéro qui reçoit les alertes</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="al-to"
                type="tel"
                className="min-w-0 flex-1 basis-52"
                value={recipient}
                maxLength={40}
                onChange={(e) => {
                  setRecipient(e.target.value);
                  setRecipientError("");
                }}
                placeholder="+224 620 00 00 00"
                autoComplete="off"
                aria-invalid={recipientError ? true : undefined}
                aria-describedby={recipientError ? "al-to-hint al-to-err" : "al-to-hint"}
              />
              <Button type="submit" variant={recipientChanged ? "default" : "outline"} disabled={!recipientChanged} loading={save.isPending && !!save.variables && "recipient" in save.variables}>
                Enregistrer
              </Button>
              <Button type="button" variant="outline" disabled={!ready} loading={test.isPending} onClick={() => test.mutate()}>
                <Send data-icon="inline-start" /> Envoyer un test
              </Button>
            </div>
            <p id="al-to-hint" className="type-caption text-muted-foreground">
              Format international avec l&apos;indicatif du pays.
              {!s.recipient && data.effectiveRecipient && ` Numéro utilisé actuellement : ${data.effectiveRecipient} (défini à l'installation).`}
              {!ready && " Le test sera possible une fois WhatsApp branché et un numéro enregistré."}
            </p>
            <FieldError id="al-to-err">{recipientError}</FieldError>
          </form>
        </CardContent>
      </Card>

      {/* ── Règles ── */}
      <Card className="gap-3 pb-0">
        <CardHeader>
          <CardTitle>
            <h2>Quand m&apos;alerter ?</h2>
          </CardTitle>
          <CardDescription>{s.enabled ? "Chaque choix est enregistré tout de suite." : "Les alertes sont désactivées : ces choix s'appliqueront à l'activation."}</CardDescription>
        </CardHeader>
        <div>
        <RuleGroup title="Emails">
          <Rule id="r-email" title="Un email important arrive" hint="Non lu, dans un compte connecté (les comptes de démonstration n'alertent jamais)." checked={s.alertEmail} onChange={(v) => set({ alertEmail: v })}>
            <div className="mt-2 max-w-xs space-y-1.5">
              <Label htmlFor="r-prio" className="text-xs font-normal text-muted-foreground">
                À partir de la priorité
              </Label>
              <NativeSelect id="r-prio" value={s.emailMinPriority} onChange={(e) => set({ emailMinPriority: e.target.value })}>
                <option value="URGENT">Urgent seulement (recommandé)</option>
                <option value="HIGH">Élevée et urgent (plus de messages)</option>
              </NativeSelect>
            </div>
          </Rule>
        </RuleGroup>
        <RuleGroup title="Projets et tâches">
          <Rule id="r-blocked" title="Une tâche passe en « Bloqué »" hint="Dans le Kanban, avec le motif du blocage." checked={s.alertBlocked} onChange={(v) => set({ alertBlocked: v })} />
          <Rule id="r-overdue" title="Une tâche devient en retard" hint="Le lendemain de son échéance, si elle n'est pas terminée." checked={s.alertOverdue} onChange={(v) => set({ alertOverdue: v })} />
          <Rule id="r-due" title="Une échéance approche" hint="La veille de l'échéance d'une tâche non terminée." checked={s.alertDueSoon} onChange={(v) => set({ alertDueSoon: v })} />
          <Rule id="r-task" title="Une tâche OpenClaw échoue" hint="Quand OpenClaw signale une tâche en erreur." checked={s.alertTaskError} onChange={(v) => set({ alertTaskError: v })} />
          <Rule
            id="r-stale"
            title="Un projet n'avance plus"
            hint={`Aucun commit depuis plus de ${STALE_AFTER_DAYS} jours sur un projet actif (au plus un message par semaine et par projet). Seuls les projets devenus inactifs après l'activation sont signalés.`}
            checked={s.alertStale}
            onChange={(v) => set({ alertStale: v })}
          />
          <Rule id="r-ci" title="Les vérifications automatiques du code (CI) échouent" hint="Projets actifs, d'après les relevés d'OpenClaw : une alerte par échec, avec le commit et le lien de l'exécution." checked={s.alertCiFailed} onChange={(v) => set({ alertCiFailed: v })} />
          <Rule id="r-vps" title="Le serveur (VPS) ne répond plus" hint="Aucun signe de vie depuis plus de 5 minutes." checked={s.alertVpsOffline} onChange={(v) => set({ alertVpsOffline: v })} />
        </RuleGroup>
        <RuleGroup title="YouTube">
          <Rule
            id="r-youtube"
            title="Une de vos vidéos YouTube décolle ou cale"
            hint="À 1 h (seulement si elle décolle), 6 h, 24 h et 48 h après sa sortie, comparée à vos 10 vidéos précédentes au même âge. Aussi : une vidéo d'un concurrent qui fait ×3 en 24 h."
            checked={s.alertYoutube}
            onChange={(v) => set({ alertYoutube: v })}
          />
          <Rule
            id="r-youtube-weekly"
            title="Point YouTube du lundi"
            hint="Abonnés, vues et heures de la semaine, meilleure vidéo et 3 actions à faire. Envoyé le lundi à l'heure du résumé du matin."
            checked={s.youtubeWeekly}
            onChange={(v) => set({ youtubeWeekly: v })}
          />
        </RuleGroup>
        <RuleGroup title="SEO">
          <Rule
            id="r-seo"
            title="Alertes SEO"
            hint="Chutes de position, baisse de trafic, problèmes d'audit, pages en erreur et rappels du plan d'actions de vos sites."
            checked={s.alertSeo}
            onChange={(v) => set({ alertSeo: v })}
          />
          <Rule
            id="r-autopilot"
            title="L'autopilote SEO a besoin de vous"
            hint="Un message quand l'autopilote bloque une proposition de modification (PR) en attente de votre validation, quand le vérificateur (second agent) refuse une modification, quand un retour arrière est effectué ou quand le budget est atteint. Une modification validée par le vérificateur est fusionnée automatiquement lorsque la fusion automatique est activée : vous n'êtes alerté que si quelque chose la bloque."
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
        </RuleGroup>
        <RuleGroup title="Résumé quotidien">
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
              <Input id="r-digest-time" type="time" value={s.digestTime} onChange={(e) => e.target.value && set({ digestTime: e.target.value })} className="w-32" />
              <span className="text-xs text-muted-foreground">(heure du serveur)</span>
            </div>
          </Rule>
        </RuleGroup>
        </div>
      </Card>

      {/* ── Heures calmes ── */}
      <Card>
        <CardContent>
          <div className="flex items-start gap-3">
            <Switch id="q-on" checked={s.quietEnabled} onCheckedChange={(v) => set({ quietEnabled: v })} aria-describedby="q-hint" className="mt-0.5" />
            <div className="min-w-0 flex-1">
              <h2>
                <Label htmlFor="q-on" className="type-card-title pointer-coarse:py-1">
                  Heures calmes
                </Label>
              </h2>
              <p id="q-hint" className="type-caption mt-1 text-muted-foreground">
                Pas de message pendant cette plage. Ce qui arrive entre-temps vous est envoyé, regroupé, à la fin de la plage (le résumé du matin, lui, n&apos;est pas rattrapé le lendemain).
              </p>
              {s.quietEnabled && (
                <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                  <span className="flex items-center gap-2">
                    <Label htmlFor="q-start" className="font-normal">
                      De
                    </Label>
                    <Input id="q-start" type="time" value={s.quietStart} onChange={(e) => e.target.value && set({ quietStart: e.target.value })} className="w-28" />
                  </span>
                  <span className="flex items-center gap-2">
                    <Label htmlFor="q-end" className="font-normal">
                      à
                    </Label>
                    <Input id="q-end" type="time" value={s.quietEnd} onChange={(e) => e.target.value && set({ quietEnd: e.target.value })} className="w-28" />
                  </span>
                  <span className="type-caption text-muted-foreground">(heure du serveur)</span>
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-1">
        <p className="type-caption text-muted-foreground">
          Les alertes sont regroupées en un seul message toutes les 30 secondes au plus, avec un maximum de 6 messages par heure. Si l&apos;envoi échoue, il est retenté 3 fois.
        </p>
        <TechnicalHelp>
          <p>
            Le worker doit tourner (<code className="font-mono">npm run worker</code>).
          </p>
        </TechnicalHelp>
      </div>

      {/* ── Historique ── */}
      <Card className="gap-3 pb-0">
        <CardHeader>
          <CardTitle>
            <h2>
              Historique récent{" "}
              <span className="font-normal text-muted-foreground" aria-live="polite">
                ({data.log.length})
              </span>
            </h2>
          </CardTitle>
        </CardHeader>
        {data.log.length === 0 ? (
          <EmptyState icon={<History />} title="Aucune alerte envoyée pour l'instant" description="Les messages envoyés apparaîtront ici." />
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {data.log.map((l) => (
              <li key={l.id} className="flex items-start gap-3 px-4 py-2.5">
                {l.status === "SENT" ? <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />}
                <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <p className="type-caption font-medium text-muted-foreground">
                    {KIND_LABEL[l.kind] ?? l.kind} ·{" "}
                    <time dateTime={l.at} title={new Date(l.at).toLocaleString("fr-FR")}>
                      {ago(l.at)}
                    </time>
                    {l.status === "FAILED" ? <span className="text-destructive"> · échec ({l.attempts}/3)</span> : " · envoyée"}
                  </p>
                  <p className="line-clamp-2 text-[13px] whitespace-pre-line">{l.text.split("\n").slice(0, 2).join("\n")}</p>
                  {l.error && (
                    <TechnicalHelp summary="Détail technique">
                      <p>{l.error}</p>
                    </TechnicalHelp>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
