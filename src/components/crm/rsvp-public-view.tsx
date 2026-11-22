"use client";

import { Calendar, CheckCircle2, Download, HelpCircle, Loader2, MapPin, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/crm/confirm-dialog";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api-client";
import type { RsvpViewDto } from "@/lib/crm/dto";

const statusLabel = (st: string) => (st === "ACCEPTED" ? "Vous venez" : st === "MAYBE" ? "Peut-être" : "Vous ne venez pas");

export function RsvpPublicView({ token }: { token: string }) {
  const [data, setData] = useState<RsvpViewDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [companions, setCompanions] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [optOutOpen, setOptOutOpen] = useState(false);
  const [optOutBusy, setOptOutBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api<RsvpViewDto>(`/api/rsvp/${token}`)
      .then((res) => {
        if (!active) return;
        setData(res);
        setCompanions(res.companions);
        setSubmitted(res.status);
      })
      .catch((err) => {
        if (!active) return;
        setError((err as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const handleRespond = async (response: "ACCEPTED" | "MAYBE" | "DECLINED") => {
    setSubmitting(true);
    setPending(response);
    setNotice(null);
    try {
      const res = await api<RsvpViewDto>(`/api/rsvp/${token}`, {
        method: "POST",
        body: { response, companions },
      });
      setData(res);
      setSubmitted(res.status);
      setNotice(
        response === "ACCEPTED"
          ? "Votre présence est confirmée. Nous vous attendons."
          : response === "MAYBE"
            ? "Votre réponse « Peut-être » est enregistrée."
            : "Votre absence est enregistrée. Merci de nous avoir prévenus.",
      );
      toast.success(
        response === "ACCEPTED"
          ? "Votre présence est confirmée ! Nous vous attendons."
          : response === "MAYBE"
          ? "Réponse enregistrée. Nous espérons vous y voir !"
          : "C'est noté, merci de nous avoir prévenus."
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSubmitting(false);
      setPending(null);
    }
  };

  const handleOptOut = async () => {
    setOptOutBusy(true);
    try {
      await api(`/api/rsvp/${token}/optout`, { method: "POST" });
      toast.info("Vous avez été désinscrit des futures invitations.");
      if (data) setData({ ...data, optedOut: true, status: "DECLINED" });
      setSubmitted("DECLINED");
      setOptOutOpen(false);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setOptOutBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4" role="status" aria-live="polite">
        <p className="flex items-center gap-2 text-base text-muted-foreground">
          <Loader2 className="size-5 animate-spin" aria-hidden="true" /> Chargement de votre invitation...
        </p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <main className="min-h-screen bg-background flex items-center justify-center p-4">
        <div role="alert" className="max-w-md w-full rounded-2xl border border-border bg-card p-6 text-center space-y-4">
          <XCircle className="mx-auto size-12 text-urgent" aria-hidden="true" />
          <h1 className="text-xl font-bold">Ce lien ne fonctionne pas</h1>
          <p className="text-base text-muted-foreground">
            Le lien est peut-être incomplet ou n&apos;est plus valable. Vérifiez que vous avez copié l&apos;adresse en entier.
          </p>
          <p className="text-base text-muted-foreground">
            Si le problème continue, contactez la personne qui vous a invité(e) pour recevoir un nouveau lien.
          </p>
          {error && <p className="text-sm text-muted-foreground/80">Détail : {error}</p>}
        </div>
      </main>
    );
  }

  const { event } = data;
  const hasAnswered = !!submitted && submitted !== "TARGETED" && submitted !== "INVITED";
  const respondBtn = "flex-col h-auto min-h-16 py-3 text-base gap-1.5 whitespace-normal leading-tight";

  return (
    <main className="min-h-screen bg-gradient-to-b from-background to-muted/30 flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="max-w-lg w-full rounded-3xl border border-border/80 bg-card/95 shadow-xl backdrop-blur p-5 sm:p-8 space-y-6">
        {/* En-tête */}
        <div className="text-center space-y-2">
          <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary uppercase tracking-wider">
            Invitation
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground text-balance">{event.title}</h1>
          <p className="text-base text-muted-foreground">
            Présentation de <strong className="text-foreground">{event.productName}</strong>
          </p>
          {event.tagline && <p className="text-sm text-primary italic">{event.tagline}</p>}
        </div>

        {/* Détails du lieu et de l'heure */}
        <div className="rounded-2xl border border-border bg-muted/30 p-4 space-y-4">
          <div className="flex items-start gap-3">
            <Calendar className="size-6 text-primary shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="sr-only">Date et heure</p>
              <p className="text-base font-semibold capitalize text-foreground">{event.when.date}</p>
              <p className="text-sm text-muted-foreground">À partir de {event.when.time}</p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <MapPin className="size-6 text-primary shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="sr-only">Lieu</p>
              <p className="text-base font-semibold text-foreground">{event.venueName}</p>
              {event.venueAddress && <p className="text-sm text-muted-foreground">{event.venueAddress}</p>}
              {event.city && <p className="text-sm text-muted-foreground">{event.city}</p>}
            </div>
          </div>
        </div>

        {event.description && (
          <div className="text-sm text-muted-foreground leading-relaxed whitespace-pre-wrap">{event.description}</div>
        )}

        {/* Réponse */}
        {data.closed ? (
          <div role="status" className="rounded-xl border border-border/60 bg-muted/50 p-4 text-center text-sm text-muted-foreground space-y-1">
            <p className="text-base font-medium text-foreground">
              {data.closed === "DONE" ? "Cet événement est terminé." : "Cet événement a été annulé."}
            </p>
            <p>Il n&apos;est plus possible de répondre à cette invitation.</p>
            {hasAnswered && <p>Votre dernière réponse : {statusLabel(submitted)}.</p>}
          </div>
        ) : (
          <div className="space-y-4 pt-2 border-t border-border/60">
            <h2 className="text-center text-lg font-semibold text-foreground">
              Bonjour {data.firstName}, serez-vous présent(e) ?
            </h2>

            {hasAnswered && (
              <div role="status" aria-live="polite" className="rounded-xl border border-ok/40 bg-ok/10 p-3 text-center">
                <p className="flex items-center justify-center gap-2 text-base font-semibold text-foreground">
                  <CheckCircle2 className="size-5 shrink-0 text-ok" aria-hidden="true" />
                  <span>
                    Réponse enregistrée : {statusLabel(submitted)}
                    {submitted === "ACCEPTED" && data.companions > 0 ? ` (+${data.companions})` : ""}
                  </span>
                </p>
                <p className="text-sm text-muted-foreground mt-1">
                  {notice ?? "Vous pouvez changer d'avis à tout moment en choisissant une autre réponse."}
                </p>
              </div>
            )}

            {/* Accompagnants */}
            <div className="space-y-1.5 bg-muted/40 p-3 rounded-xl border border-border/60">
              <label htmlFor="rsvp-comp" className="block text-sm font-medium text-foreground">
                Serez-vous accompagné(e) ?
              </label>
              <NativeSelect
                id="rsvp-comp"
                value={companions}
                onChange={(e) => setCompanions(Number(e.target.value))}
                className="h-12 text-base pointer-coarse:h-12"
                disabled={submitting}
              >
                <option value={0}>Je viens seul(e)</option>
                <option value={1}>+1 accompagnant</option>
                <option value={2}>+2 accompagnants</option>
                <option value={3}>+3 accompagnants</option>
              </NativeSelect>
              <p className="text-xs text-muted-foreground">Choisissez-le avant de répondre ci-dessous.</p>
            </div>

            {/* Boutons de réponse */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="group" aria-label="Votre réponse">
              <Button
                variant={submitted === "ACCEPTED" ? "default" : "outline"}
                onClick={() => handleRespond("ACCEPTED")}
                disabled={submitting || (data.full && submitted !== "ACCEPTED")}
                aria-pressed={submitted === "ACCEPTED"}
                className={respondBtn}
              >
                {pending === "ACCEPTED" ? (
                  <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="size-5 text-ok" aria-hidden="true" />
                )}
                <span>Oui, je viens</span>
              </Button>

              <Button
                variant={submitted === "MAYBE" ? "default" : "outline"}
                onClick={() => handleRespond("MAYBE")}
                disabled={submitting}
                aria-pressed={submitted === "MAYBE"}
                className={respondBtn}
              >
                {pending === "MAYBE" ? (
                  <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                ) : (
                  <HelpCircle className="size-5 text-high" aria-hidden="true" />
                )}
                <span>Peut-être</span>
              </Button>

              <Button
                variant={submitted === "DECLINED" ? "secondary" : "outline"}
                onClick={() => handleRespond("DECLINED")}
                disabled={submitting}
                aria-pressed={submitted === "DECLINED"}
                className={respondBtn}
              >
                {pending === "DECLINED" ? (
                  <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                ) : (
                  <XCircle className="size-5 text-muted-foreground" aria-hidden="true" />
                )}
                <span>Je ne peux pas</span>
              </Button>
            </div>

            {data.full && (
              <p role="status" className="text-center text-sm text-urgent">
                Il n&apos;y a plus de place. Vous pouvez encore répondre « Peut-être » ou prévenir que vous ne venez pas.
              </p>
            )}

            {submitted === "ACCEPTED" && (
              <div className="pt-2 text-center space-y-3">
                {data.qrCodeDataUrl && (
                  <div className="p-3 bg-white rounded-2xl inline-block shadow-md">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={data.qrCodeDataUrl} alt="Code QR de votre pass d'entrée" className="size-44 mx-auto" />
                    <p className="text-xs text-slate-800 font-semibold mt-1">
                      Votre pass d&apos;entrée : montrez ce code à l&apos;accueil
                    </p>
                  </div>
                )}
                <div>
                  <a
                    href={`/api/rsvp/${token}/ics`}
                    download
                    className="inline-flex min-h-12 items-center gap-2 rounded-lg border border-border px-4 py-2 text-base font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <Download className="size-4" aria-hidden="true" /> Ajouter à mon agenda
                  </a>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Pied de page et désinscription */}
        <div className="pt-4 border-t border-border/40 text-center text-sm text-muted-foreground space-y-2">
          <p>Organisé par l&apos;équipe commerciale</p>
          {!data.optedOut ? (
            <button
              type="button"
              onClick={() => setOptOutOpen(true)}
              className="min-h-11 rounded px-2 text-muted-foreground underline hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Ne plus recevoir d&apos;invitations
            </button>
          ) : (
            <p className="text-urgent">Vous êtes désinscrit(e) des futures invitations.</p>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={optOutOpen}
        onOpenChange={setOptOutOpen}
        title="Ne plus recevoir d'invitations ?"
        confirmLabel="Me désinscrire"
        destructive
        busy={optOutBusy}
        onConfirm={handleOptOut}
      >
        Vous ne recevrez plus d&apos;invitations pour nos événements. Cette demande ne peut pas être annulée depuis cette page.
      </ConfirmDialog>
    </main>
  );
}
