"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import { LIBELLES_MODE_TOP10, MODES_TOP10, type ModeTop10 } from "@/lib/seo/serp-historique/types";
import { saveReglageTop10, top10ErrorMessage } from "./top10-api";
import { MENTION_COUT_ENREGISTREMENT } from "./top10-logic";

/** Petit panneau replié : mode d'enregistrement du top 10 du site. Site archivé : seul « Désactivé » reste possible. */
export function Top10Reglage({ siteId, mode, readOnly }: { siteId: string; mode: ModeTop10; readOnly: boolean }) {
  const name = useId();
  const [choisi, setChoisi] = useState<ModeTop10 | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const courant = choisi ?? mode;

  async function choisir(next: ModeTop10) {
    if (next === courant || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await saveReglageTop10(siteId, next);
      setChoisi(res.mode);
      toast.success("Réglage du top 10 enregistré");
    } catch (err) {
      setError(top10ErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className="rounded-lg border border-border text-sm">
      <summary className="cursor-pointer px-3 py-2 font-medium pointer-coarse:py-3">Enregistrement du top 10</summary>
      <fieldset className="space-y-1 px-3 pb-3" disabled={saving} aria-describedby={`${name}-aide`}>
        <legend className="sr-only">Mode d&apos;enregistrement du top 10 de ce site</legend>
        {MODES_TOP10.map((m) => {
          const inactif = readOnly && m !== "desactive";
          return (
            <label key={m} className={`flex items-center gap-2 py-1 pointer-coarse:py-2 ${inactif ? "opacity-50" : "cursor-pointer"}`}>
              <input type="radio" name={name} value={m} checked={courant === m} disabled={inactif} onChange={() => void choisir(m)} className="size-4 accent-primary" />
              <span>{LIBELLES_MODE_TOP10[m]}</span>
            </label>
          );
        })}
        <p id={`${name}-aide`} className="pt-1 text-xs text-muted-foreground">
          {MENTION_COUT_ENREGISTREMENT}
          {readOnly ? " Ce site est archivé : seul le choix « Désactivé » est possible." : ""}
        </p>
        {error ? (
          <p role="alert" className="text-xs text-urgent">
            {error}
          </p>
        ) : null}
      </fieldset>
    </details>
  );
}
