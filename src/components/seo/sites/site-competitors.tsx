"use client";

import { Loader2, Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api-client";
import { MAX_COMPETITORS } from "@/lib/seo/sites-types";
import type { CompetitorDto, CompetitorFormValues } from "@/lib/seo/sites-types";
import { Field } from "./field";
import { canAddCompetitor, competitorCounter } from "./site-form-logic";

/** Concurrents suivis d'un site : liste, ajout (domaine + nom facultatif) et retrait. */
export function SiteCompetitors({ siteId, initial }: { siteId: string; initial: CompetitorDto[] }) {
  const [list, setList] = useState<CompetitorDto[]>(initial);
  const [domain, setDomain] = useState("");
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const full = !canAddCompetitor(list.length);

  const add = async () => {
    if (!domain.trim()) return setError("Saisissez le domaine du concurrent.");
    setAdding(true);
    setError(null);
    try {
      const body: CompetitorFormValues = { domain: domain.trim(), name: name.trim() };
      const created = await api<CompetitorDto>(`/api/seo/sites/${siteId}/concurrents`, { method: "POST", body });
      setList((l) => [...l, created]);
      setDomain("");
      setName("");
      toast.success(`Concurrent ${created.domain} ajouté`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAdding(false);
    }
  };

  const remove = async (c: CompetitorDto) => {
    setRemoving(c.id);
    setError(null);
    try {
      await api(`/api/seo/sites/${siteId}/concurrents/${c.id}`, { method: "DELETE" });
      setList((l) => l.filter((x) => x.id !== c.id));
      toast.success(`Concurrent ${c.domain} retiré`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRemoving(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Les sites à comparer à celui-ci.</p>
        <Badge variant={full ? "default" : "secondary"} aria-label={`${list.length} concurrents sur ${MAX_COMPETITORS} au plus`}>
          {competitorCounter(list.length)}
        </Badge>
      </div>

      {list.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">Aucun concurrent pour l&apos;instant. Ajoutez le premier ci-dessous.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border" aria-label="Concurrents du site">
          {list.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{c.domain}</p>
                {c.name && <p className="truncate text-xs text-muted-foreground">{c.name}</p>}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="pointer-coarse:size-10"
                disabled={removing === c.id}
                aria-label={`Retirer le concurrent ${c.domain}`}
                title="Retirer"
                onClick={() => void remove(c)}
              >
                {removing === c.id ? <Loader2 className="animate-spin" aria-hidden /> : <X aria-hidden />}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <form
        className="space-y-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!full) void add();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="concurrent-domaine" label="Domaine du concurrent" hint="Exemple : concurrent.com. Sa position est comparée à la vôtre sur vos mots-clés.">
            <Input
              id="concurrent-domaine"
              value={domain}
              onChange={(e) => {
                setDomain(e.target.value);
                setError(null);
              }}
              placeholder="concurrent.com"
              spellCheck={false}
              autoCapitalize="none"
              autoComplete="off"
              inputMode="url"
              disabled={full || adding}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "concurrents-erreur" : undefined}
            />
          </Field>
          <Field id="concurrent-nom" label="Nom" optional>
            <Input id="concurrent-nom" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Nom affiché" disabled={full || adding} />
          </Field>
        </div>
        {error && (
          <p id="concurrents-erreur" role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {full && <p className="text-sm text-muted-foreground">Vous avez atteint la limite de {MAX_COMPETITORS} concurrents : retirez-en un pour en ajouter un autre.</p>}
        <Button type="submit" variant="outline" disabled={full || adding}>
          {adding ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
          Ajouter le concurrent
        </Button>
      </form>
    </div>
  );
}
