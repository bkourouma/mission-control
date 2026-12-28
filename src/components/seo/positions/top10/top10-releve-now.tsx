"use client";

import { Gauge, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { plainServerMessage } from "@/components/seo/rank/plain-message";
import { Button } from "@/components/ui/button";
import type { ResultatReleveTop10 } from "@/lib/seo/serp-historique/releve-maintenant";
import { requestTop10Releve, top10ErrorMessage } from "./top10-api";
import { avertissementPlafond, devisConfirmable, libelleConfirmation, messageSucces, phraseDevis } from "./top10-logic";

/**
 * « Relever le top 10 maintenant » : 1) devis (rien n'est envoyé), 2) confirmation explicite avec le montant exact, 3) lancement.
 * Désactivé pour un site archivé et pendant un envoi.
 */
export function Top10ReleveNow({ siteId, keywordId, readOnly, onLaunched }: { siteId: string; keywordId: string; readOnly: boolean; onLaunched: () => void }) {
  const [busy, setBusy] = useState<"devis" | "lance" | null>(null);
  const [devis, setDevis] = useState<ResultatReleveTop10 | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: "info" | "error" } | null>(null);
  const seq = useRef(0);

  async function demanderDevis() {
    const mine = ++seq.current;
    setBusy("devis");
    setMessage(null);
    setDevis(null);
    try {
      const res = await requestTop10Releve(siteId, { motCleId: keywordId });
      if (mine !== seq.current) return;
      if (res.statut === "refuse") setMessage({ text: res.message, tone: "error" });
      else setDevis(res);
    } catch (err) {
      if (mine === seq.current) setMessage({ text: top10ErrorMessage(err), tone: "error" });
    } finally {
      if (mine === seq.current) setBusy(null);
    }
  }

  async function confirmer() {
    if (!devis || !devisConfirmable(devis)) return;
    const mine = ++seq.current;
    setBusy("lance");
    setMessage(null);
    try {
      const res = await requestTop10Releve(siteId, { motCleId: keywordId, confirmeUsd: devis.devis.coutTotalUsd });
      if (mine !== seq.current) return;
      if (res.statut === "lance") {
        toast.success(messageSucces(res));
        setDevis(null);
        onLaunched();
      } else {
        setDevis(null);
        setMessage({ text: res.message, tone: res.statut === "refuse" ? "error" : "info" });
      }
    } catch (err) {
      if (mine === seq.current) setMessage({ text: top10ErrorMessage(err), tone: "error" });
    } finally {
      if (mine === seq.current) setBusy(null);
    }
  }

  const avertissement = devis ? avertissementPlafond(devis) : null;

  return (
    <div className="space-y-2">
      <Button type="button" size="sm" variant="outline" disabled={readOnly || busy !== null || devis !== null} onClick={() => void demanderDevis()}>
        {busy === "devis" ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Gauge data-icon="inline-start" />} Relever le top 10 maintenant
      </Button>
      {readOnly ? <p className="text-xs text-muted-foreground">Ce site est archivé : aucun relevé n&apos;est possible.</p> : null}
      <div aria-live="polite">
        {devis ? (
          <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3 text-sm">
            <p className="break-words">{plainServerMessage(devis.message && devis.devis.taches === 0 ? devis.message : phraseDevis(devis))}</p>
            {avertissement ? (
              <p role="alert" className="text-xs text-urgent">
                {avertissement}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={busy !== null || !devisConfirmable(devis)} onClick={() => void confirmer()}>
                {busy === "lance" ? <Loader2 className="animate-spin" data-icon="inline-start" /> : null} {libelleConfirmation(devis)}
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => setDevis(null)}>
                Annuler
              </Button>
            </div>
          </div>
        ) : null}
        {message ? (
          <p role={message.tone === "error" ? "alert" : undefined} className={`text-xs break-words ${message.tone === "error" ? "text-urgent" : "text-muted-foreground"}`}>
            {plainServerMessage(message.text)}
          </p>
        ) : null}
      </div>
    </div>
  );
}
