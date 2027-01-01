"use client";

import { Gauge, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { releveErrorMessage, requestReleve } from "@/components/seo/positions/overview/releve-api";
import { formatUsd, refusalLabel } from "@/components/seo/positions/overview/releve-logic";
import { Button } from "@/components/ui/button";
import { RANK_DEVICE_LABELS } from "@/lib/seo/rank-types";
import { confirmRefresh, quoteRefresh, type RefreshQuote } from "./logic";

/** Devis affiché avant toute dépense : coût, budget, refus, puis confirmation explicite. */
export function RefreshQuoteView({ quote, sending, onConfirm, onCancel }: { quote: RefreshQuote; sending: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3 text-sm" aria-live="polite">
      <p className="font-medium">Devis du relevé : rien n&apos;est encore envoyé.</p>
      {quote.omitted > 0 ? (
        <p className="text-xs text-muted-foreground">
          Seuls les {quote.keywordIds.length} premiers mots-clés sont concernés (limite par relevé) ; {quote.omitted} {quote.omitted > 1 ? "restent" : "reste"} de côté.
        </p>
      ) : null}
      <ul className="space-y-0.5 tabular-nums">
        {quote.devices.map(({ device, response }) => (
          <li key={device}>
            {RANK_DEVICE_LABELS[device]} : {response.accepted.length} {response.accepted.length > 1 ? "mots-clés" : "mot-clé"}
            {response.accepted.length > 0 ? `, coût estimé ${formatUsd(response.estimatedUsd)}` : ""}
          </li>
        ))}
      </ul>
      <p className="tabular-nums">
        Coût estimé total {formatUsd(quote.estimatedUsd)} · budget restant {formatUsd(quote.remainingUsd)}
      </p>
      {quote.overBudget ? <p className="text-xs text-urgent">Le total dépasse le budget restant : une partie des relevés sera refusée.</p> : null}
      {quote.devices.some((d) => d.response.refused.length > 0) ? (
        <ul className="space-y-0.5 text-xs text-urgent">
          {quote.devices.flatMap(({ device, response }) =>
            response.refused.map((r) => (
              <li key={`${device}:${r.keywordId}`} className="break-words">
                Refusé ({RANK_DEVICE_LABELS[device].toLowerCase()}) : {r.query ?? "mot-clé inconnu"} ({refusalLabel(r.reason)})
              </li>
            )),
          )}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {quote.accepted > 0 ? (
          <Button type="button" size="sm" disabled={sending} onClick={onConfirm}>
            {sending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : null}
            Confirmer la dépense ({formatUsd(quote.estimatedUsd)})
          </Button>
        ) : (
          <p className="w-full text-muted-foreground">Aucun relevé possible pour le moment.</p>
        )}
        <Button type="button" size="sm" variant="ghost" disabled={sending} onClick={onCancel}>
          Annuler
        </Button>
      </div>
    </div>
  );
}

/** « Actualiser ces mots-clés (payant) » : devis d'abord, envoi seulement après confirmation. */
export function RefreshKeywords({ siteId, keywordIds, title }: { siteId: string; keywordIds: string[]; title: string }) {
  const router = useRouter();
  const [quote, setQuote] = useState<RefreshQuote | null>(null);
  const [busy, setBusy] = useState<"quote" | "send" | null>(null);
  // Verrou synchrone : deux clics avant le nouveau rendu ne lancent qu'un appel.
  const lock = useRef(false);

  async function askQuote() {
    if (lock.current) return;
    lock.current = true;
    setBusy("quote");
    try {
      setQuote(await quoteRefresh(siteId, keywordIds, requestReleve));
    } catch (err) {
      toast.error(releveErrorMessage(err));
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  async function confirm() {
    if (lock.current || !quote) return;
    lock.current = true;
    setBusy("send");
    try {
      for (const { device, response, error } of await confirmRefresh(siteId, quote, requestReleve)) {
        const label = RANK_DEVICE_LABELS[device];
        if (!response) toast.error(`${label} : ${releveErrorMessage(error)}`);
        else if (response.launched) toast.success(`${label} : ${response.message || "relevé lancé."}`);
        else toast.error(`${label} : ${response.message || "aucun relevé n'a été lancé."}`);
      }
      // Le devis est consommé : une nouvelle dépense demande un nouveau devis.
      setQuote(null);
      router.refresh();
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  return (
    <div className="space-y-2">
      {quote ? (
        <RefreshQuoteView quote={quote} sending={busy === "send"} onConfirm={() => void confirm()} onCancel={() => setQuote(null)} />
      ) : (
        <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void askQuote()} aria-label={`Actualiser ces mots-clés (payant) : ${title}`}>
          {busy === "quote" ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Gauge data-icon="inline-start" />}
          Actualiser ces mots-clés (payant)
        </Button>
      )}
    </div>
  );
}
