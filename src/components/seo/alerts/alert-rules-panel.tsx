"use client";

import { useEffect, useState } from "react";
import { BellPlus, Plus } from "lucide-react";
import { ALREADY_SENT, useActionLock } from "@/components/seo/actions/action-lock";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { Panel } from "@/components/seo/rank/panel";
import { isAbortError } from "@/components/seo/writing/service-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { describeAlertRule, type AlertRuleCreate, type AlertRuleUpdate, type SeoAlertRuleDto } from "@/lib/seo/alerts/types";
import { cn } from "@/lib/utils";
import { AlertRuleForm } from "./alert-rule-form";
import type { AlertSettingsApi, KeywordChoice } from "./api-types";
import { deviceLabel, ruleLimit, ruleTargetText, upsertRule } from "./rules-logic";

const LOAD_ERROR = "Les règles personnalisées n'ont pas pu être chargées. Réessayez dans un instant.";
const ACTION_ERROR = "L'action n'a pas pu être effectuée. Réessayez dans un instant.";

interface Loaded {
  rules: SeoAlertRuleDto[];
  keywords: KeywordChoice[];
  tags: string[];
}

/** Une règle sous forme de carte (lisible à 375 px) : nom, cible, phrase, appareil, interrupteur et actions. */
export function RuleCard({
  rule,
  keywords,
  busy,
  deleting = false,
  onToggle,
  onEdit,
  onDelete,
}: {
  rule: SeoAlertRuleDto;
  keywords: readonly KeywordChoice[];
  busy: boolean;
  /** La suppression confirmée est partie et attend sa réponse. */
  deleting?: boolean;
  onToggle: (enabled: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const switchId = `rule-switch-${rule.id}`;
  return (
    <li className={cn("min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4", !rule.enabled && "opacity-80")}>
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h3 className="type-card-title break-words">{rule.name}</h3>
          <p className="text-sm break-words text-muted-foreground">{ruleTargetText(rule, keywords)}</p>
          <p className="text-sm break-words">{describeAlertRule(rule)}</p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Badge variant="outline">{deviceLabel(rule.device)}</Badge>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 pointer-coarse:min-h-11">
          <Switch id={switchId} checked={rule.enabled} disabled={busy} onCheckedChange={onToggle} />
          <label htmlFor={switchId} className="text-sm">
            {rule.enabled ? "Active" : "Inactive"}
            <span className="sr-only"> : {rule.name}</span>
          </label>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onEdit} aria-label={`Modifier la règle ${rule.name}`}>
          Modifier
        </Button>
        <Button type="button" variant="destructive" size="sm" loading={deleting} disabled={busy} onClick={onDelete} aria-label={`${deleting ? "Suppression en cours : règle" : "Supprimer la règle"} ${rule.name}`}>
          {deleting ? "Suppression…" : "Supprimer"}
        </Button>
      </div>
    </li>
  );
}

/** Règles personnalisées d'un site : compteur, liste, formulaire de création ou de modification et suppression confirmée. */
export function AlertRulesPanel({ api }: { api: AlertSettingsApi }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  // null = formulaire fermé ; "new" = création ; sinon l'identifiant de la règle modifiée.
  const [editing, setEditing] = useState<"new" | string | null>(null);
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const markBusy = (id: string, busy: boolean) =>
    setBusyIds((current) => {
      const next = new Set(current);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  const [deletingIds, setDeletingIds] = useState<ReadonlySet<string>>(new Set());
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [toDelete, setToDelete] = useState<SeoAlertRuleDto | null>(null);
  // Garde le dernier nom : le texte de la confirmation ne se vide pas pendant son animation de fermeture.
  const [lastToDelete, setLastToDelete] = useState(toDelete);
  if (toDelete && toDelete !== lastToDelete) setLastToDelete(toDelete);
  const lock = useActionLock();

  useEffect(() => {
    let current = true;
    Promise.all([api.listRules(), api.listKeywordChoices(), api.listTagChoices()])
      .then(([rules, keywords, tags]) => {
        if (current) setData({ rules, keywords, tags });
      })
      .catch((e: unknown) => {
        if (current && !isAbortError(e)) setError(messageEchec(e, LOAD_ERROR));
      });
    return () => {
      current = false;
    };
  }, [api, reload]);

  if (error) {
    return (
      <ErrorState
        title="Les règles n'ont pas pu être chargées"
        description={error}
        onRetry={() => {
          setError(null);
          setReload((n) => n + 1);
        }}
      />
    );
  }

  if (!data) {
    return (
      <div role="status" aria-busy="true" aria-label="Chargement des règles personnalisées" className="space-y-3">
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-28 w-full rounded-xl" />
      </div>
    );
  }

  const { rules, keywords, tags } = data;
  const limit = ruleLimit(rules.length);
  const editedRule = editing && editing !== "new" ? (rules.find((r) => r.id === editing) ?? null) : null;
  const patch = (fn: (r: SeoAlertRuleDto[]) => SeoAlertRuleDto[]) => setData((d) => (d ? { ...d, rules: fn(d.rules) } : d));

  async function save(input: AlertRuleCreate | AlertRuleUpdate) {
    // Les erreurs (dont le refus 409 de la limite) remontent au formulaire, qui les affiche.
    const saved = editedRule ? await api.updateRule(editedRule.id, input as AlertRuleUpdate) : await api.createRule(input as AlertRuleCreate);
    patch((r) => upsertRule(r, saved));
    setNotice(editedRule ? "Règle modifiée." : "Règle créée.");
    setEditing(null);
  }

  async function toggle(rule: SeoAlertRuleDto, enabled: boolean) {
    if (!lock.acquire(rule.id)) return;
    markBusy(rule.id, true);
    setActionError("");
    setNotice("");
    try {
      const saved = await api.updateRule(rule.id, { enabled });
      patch((r) => upsertRule(r, saved));
      setNotice(enabled ? `Règle « ${rule.name} » activée.` : `Règle « ${rule.name} » désactivée.`);
    } catch (e) {
      if (!isAbortError(e)) setActionError(messageEchec(e, ACTION_ERROR));
    } finally {
      lock.release(rule.id);
      markBusy(rule.id, false);
    }
  }

  // La fenêtre se ferme dès la confirmation ; la carte reste occupée jusqu'à la réponse et l'échec s'affiche au-dessus de la liste.
  async function remove(rule: SeoAlertRuleDto) {
    setToDelete(null);
    if (!lock.acquire(rule.id)) {
      setActionError(ALREADY_SENT);
      return;
    }
    markBusy(rule.id, true);
    setDeletingIds((ids) => new Set(ids).add(rule.id));
    setActionError("");
    setNotice("");
    try {
      await api.deleteRule(rule.id);
      patch((r) => r.filter((x) => x.id !== rule.id));
      setNotice("Règle supprimée.");
      setEditing((current) => (current === rule.id ? null : current));
    } catch (e) {
      if (!isAbortError(e)) setActionError(`La règle « ${rule.name} » n'a pas été supprimée : ${messageEchec(e, ACTION_ERROR)}`);
    } finally {
      lock.release(rule.id);
      setDeletingIds((ids) => new Set([...ids].filter((id) => id !== rule.id)));
      markBusy(rule.id, false);
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <Panel
        title="Règles personnalisées"
        description="Suivez un mot-clé ou une étiquette avec vos propres conditions : perte ou gain de places, entrée ou sortie du top. L'interrupteur d'une règle agit tout de suite ; ses alertes sont envoyées comme les autres (voir « Réglages »)."
        actions={
          <>
            <p className="text-sm font-medium tabular-nums" aria-live="polite">
              {limit.label}
            </p>
            <Button type="button" disabled={!limit.canAdd || editing === "new"} aria-describedby={limit.reason ? "rules-limit" : undefined} onClick={() => {
                setNotice("");
                setEditing("new");
              }}>
              <Plus aria-hidden /> Nouvelle règle
            </Button>
          </>
        }
      >
        {limit.reason && (
          <p id="rules-limit" className="text-sm text-muted-foreground">
            {limit.reason}
          </p>
        )}

        <p role="status" aria-live="polite" className={notice ? "text-sm text-success" : "sr-only"}>
          {notice}
        </p>

        {actionError && (
          <p role="alert" className="text-sm break-words text-destructive">
            {actionError}
          </p>
        )}

        {editing && (
          <AlertRuleForm
            key={editing}
            rule={editedRule}
            keywords={keywords}
            tags={tags}
            onSubmit={save}
            onCancel={() => setEditing(null)}
          />
        )}

        {rules.length === 0 ? (
          <EmptyState
            bordered
            icon={<BellPlus />}
            title="Aucune règle personnalisée pour le moment."
            description="Une règle vous prévient d'un changement précis sur un mot-clé ou sur toute une étiquette. Exemple : « Prévenez-moi quand « velo route » perd 5 places ou plus sur mobile. » Créez-la avec « Nouvelle règle »."
          />
        ) : (
          <ul className="space-y-3" aria-label="Règles personnalisées">
            {rules.map((rule) => (
              <RuleCard
                key={rule.id}
                rule={rule}
                keywords={keywords}
                busy={busyIds.has(rule.id)}
                deleting={deletingIds.has(rule.id)}
                onToggle={(v) => void toggle(rule, v)}
                onEdit={() => setEditing(rule.id)}
                onDelete={() => setToDelete(rule)}
              />
            ))}
          </ul>
        )}
      </Panel>

      <ConfirmDialog
        destructive
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        title="Supprimer cette règle ?"
        description={<>La règle « {(toDelete ?? lastToDelete)?.name} » sera supprimée définitivement. Les alertes déjà créées restent dans la liste.</>}
        confirmLabel="Supprimer la règle"
        onConfirm={() => {
          if (toDelete) void remove(toDelete);
        }}
      />
    </div>
  );
}
