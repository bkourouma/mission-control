"use client";

import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { Panel } from "@/components/seo/rank/panel";
import { isAbortError } from "@/components/seo/writing/service-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { describeAlertRule, type AlertRuleCreate, type AlertRuleUpdate, type SeoAlertRuleDto } from "@/lib/seo/alerts/types";
import { cn } from "@/lib/utils";
import { AlertRuleForm } from "./alert-rule-form";
import type { AlertSettingsApi, KeywordChoice } from "./api-types";
import { deviceLabel, ruleLimit, ruleTargetText, upsertRule } from "./rules-logic";

const LOAD_ERROR = "Les règles personnalisées n'ont pas pu être chargées. Réessayez dans un instant.";
const ACTION_ERROR = "L'action n'a pas pu être effectuée. Réessayez dans un instant.";

const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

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
  onToggle,
  onEdit,
  onDelete,
}: {
  rule: SeoAlertRuleDto;
  keywords: readonly KeywordChoice[];
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const switchId = `rule-switch-${rule.id}`;
  return (
    <li className={cn("min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4", !rule.enabled && "opacity-80")}>
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h3 className="text-base font-semibold break-words">{rule.name}</h3>
          <p className="text-sm break-words text-muted-foreground">{ruleTargetText(rule, keywords)}</p>
          <p className="text-sm break-words">{describeAlertRule(rule)}</p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Badge variant="outline">{deviceLabel(rule.device)}</Badge>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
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
        <Button type="button" variant="destructive" size="sm" disabled={busy} onClick={onDelete} aria-label={`Supprimer la règle ${rule.name}`}>
          Supprimer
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
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [toDelete, setToDelete] = useState<SeoAlertRuleDto | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let current = true;
    Promise.all([api.listRules(), api.listKeywordChoices(), api.listTagChoices()])
      .then(([rules, keywords, tags]) => {
        if (current) setData({ rules, keywords, tags });
      })
      .catch((e: unknown) => {
        if (current && !isAbortError(e)) setError(messageOf(e, LOAD_ERROR));
      });
    return () => {
      current = false;
    };
  }, [api, reload]);

  if (error) {
    return (
      <div role="alert" className="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
        <p className="break-words">{error}</p>
        <Button type="button" variant="outline" onClick={() => {
            setError(null);
            setReload((n) => n + 1);
          }}>
          Réessayer
        </Button>
      </div>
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
    setBusyId(rule.id);
    setActionError("");
    setNotice("");
    try {
      const saved = await api.updateRule(rule.id, { enabled });
      patch((r) => upsertRule(r, saved));
      setNotice(enabled ? `Règle « ${rule.name} » activée.` : `Règle « ${rule.name} » désactivée.`);
    } catch (e) {
      if (!isAbortError(e)) setActionError(messageOf(e, ACTION_ERROR));
    } finally {
      setBusyId(null);
    }
  }

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await api.deleteRule(toDelete.id);
      patch((r) => r.filter((x) => x.id !== toDelete.id));
      setNotice("Règle supprimée.");
      if (editing === toDelete.id) setEditing(null);
      setToDelete(null);
    } catch (e) {
      if (!isAbortError(e)) setDeleteError(messageOf(e, ACTION_ERROR));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <Panel
        title="Règles personnalisées"
        description="Suivez un mot-clé ou une étiquette avec vos propres conditions : perte ou gain de places, entrée ou sortie du top."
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

        <p role="status" aria-live="polite" className={notice ? "text-sm text-ok" : "sr-only"}>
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
          <div className="space-y-2 rounded-xl border border-dashed border-border p-4 text-sm">
            <p className="font-medium">Aucune règle personnalisée pour le moment.</p>
            <p className="text-muted-foreground">
              Une règle vous prévient d&apos;un changement précis sur un mot-clé ou sur toute une étiquette. Exemple : « Prévenez-moi quand « velo route » perd 5 places ou plus sur mobile. »
            </p>
          </div>
        ) : (
          <ul className="space-y-3" aria-label="Règles personnalisées">
            {rules.map((rule) => (
              <RuleCard
                key={rule.id}
                rule={rule}
                keywords={keywords}
                busy={busyId === rule.id}
                onToggle={(v) => void toggle(rule, v)}
                onEdit={() => setEditing(rule.id)}
                onDelete={() => {
                  setDeleteError("");
                  setToDelete(rule);
                }}
              />
            ))}
          </ul>
        )}
      </Panel>

      <Dialog open={toDelete !== null} onOpenChange={(open) => !open && !deleting && setToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Supprimer cette règle ?</DialogTitle>
            <DialogDescription>
              La règle « {toDelete?.name} » sera supprimée définitivement. Les alertes déjà créées restent dans la liste.
            </DialogDescription>
          </DialogHeader>
          {deleteError && (
            <p role="alert" className="text-sm break-words text-destructive">
              {deleteError}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={deleting} onClick={() => setToDelete(null)}>
              Annuler
            </Button>
            <Button type="button" variant="destructive" disabled={deleting} onClick={() => void confirmDelete()}>
              {deleting ? "Suppression…" : "Supprimer la règle"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
