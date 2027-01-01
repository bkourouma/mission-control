"use client";

import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AiSpendStatus } from "@/lib/seo/ai/types";
import { saveAiMonthlyCap } from "./ai-settings-api";
import { CAP_SAVE_FALLBACK_ERROR, capSavedMessage, formatCapField, isCapUnchanged, parseCapInput } from "./ai-settings-logic";
import { readableMessage } from "@/components/seo/backlinks/hidden-message";
import { errorStatus } from "./service-error";

/** Message d'une erreur d'enregistrement : celui du serveur s'il existe, sinon un repli français. */
function errorMessage(e: unknown): string {
  return e instanceof Error && e.message.trim() ? readableMessage("redaction", errorStatus(e), e.message) : CAP_SAVE_FALLBACK_ERROR;
}

/**
 * Formulaire du plafond mensuel de dépense IA. La saisie est vérifiée localement avant l'envoi
 * (supérieur à 0, au plus 1 000 $, arrondi au centime). Si le plafond actuel est inconnu, le champ est vide mais reste utilisable.
 */
export function AiCapForm({
  siteId,
  initialCapUsd,
  save,
  onSaved,
}: {
  siteId: string;
  initialCapUsd: number | null;
  save?: (capUsd: number) => Promise<AiSpendStatus>;
  onSaved?: (spend: AiSpendStatus) => void;
}) {
  const uid = useId();
  const inputId = `${uid}-plafond`;
  const messageId = `${uid}-message`;
  const [text, setText] = useState(formatCapField(initialCapUsd));
  const [savedCap, setSavedCap] = useState<number | null>(initialCapUsd);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);

  const unchanged = isCapUnchanged(text, savedCap);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const parsed = parseCapInput(text);
    if (!parsed.ok) {
      setError(parsed.error);
      setConfirmation(null);
      return;
    }
    setError(null);
    setConfirmation(null);
    setBusy(true);
    try {
      const spend = await (save ?? ((cap: number) => saveAiMonthlyCap(siteId, cap)))(parsed.value);
      setSavedCap(spend.capUsd);
      setText(formatCapField(spend.capUsd));
      setConfirmation(capSavedMessage(spend.capUsd));
      onSaved?.(spend);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label htmlFor={inputId} className="sr-only">
          Plafond mensuel de dépense IA, en dollars
        </label>
        <div className="flex min-w-0 items-center gap-2">
          <Input
            id={inputId}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={text}
            placeholder="Ex. : 40,00"
            readOnly={busy}
            onChange={(ev) => {
              setText(ev.target.value);
              setError(null);
              setConfirmation(null);
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={messageId}
            className="w-36 tabular-nums"
          />
          <span aria-hidden className="text-sm text-muted-foreground">
            $ par mois
          </span>
        </div>
        <Button type="submit" disabled={busy || unchanged}>
          {busy ? "Enregistrement…" : "Enregistrer"}
        </Button>
      </div>
      <div id={messageId} className="min-h-5 text-sm">
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : confirmation ? (
          <p role="status" className="text-ok">
            {confirmation}
          </p>
        ) : null}
      </div>
    </form>
  );
}
