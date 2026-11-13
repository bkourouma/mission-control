"use client";

import { Calendar, CheckCircle2, Clock, Download, HelpCircle, MapPin, QrCode, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api-client";
import type { RsvpViewDto } from "@/lib/crm/dto";

export function RsvpPublicView({ token }: { token: string }) {
  const [data, setData] = useState<RsvpViewDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [companions, setCompanions] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<string | null>(null);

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
    try {
      const res = await api<RsvpViewDto>(`/api/rsvp/${token}`, {
        method: "POST",
        body: { response, companions },
      });
      setData(res);
      setSubmitted(res.status);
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
    }
  };

  const handleOptOut = async () => {
    if (!confirm("Ne plus recevoir d'invitations pour ces événements à l'avenir ?")) return;
    try {
      await api(`/api/rsvp/${token}/optout`, { method: "POST" });
      toast.info("Vous avez été désinscrit des futures invitations.");
      if (data) setData({ ...data, optedOut: true, status: "DECLINED" });
      setSubmitted("DECLINED");
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <p className="text-sm text-muted-foreground">Chargement de votre invitation...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-border bg-card p-6 text-center space-y-4">
          <XCircle className="mx-auto size-10 text-urgent" />
          <h1 className="text-lg font-bold">Lien introuvable ou expiré</h1>
          <p className="text-xs text-muted-foreground">{error || "Ce lien de réponse n'est pas valide."}</p>
        </div>
      </div>
    );
  }

  const { event } = data;

  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-muted/30 flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="max-w-lg w-full rounded-3xl border border-border/80 bg-card/95 shadow-xl backdrop-blur p-6 sm:p-8 space-y-6">
        {/* En-tête */}
        <div className="text-center space-y-2">
          <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary uppercase tracking-wider">
            Invitation exclusive
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{event.title}</h1>
          <p className="text-sm text-muted-foreground">
            Présentation de <strong className="text-foreground">{event.productName}</strong>
          </p>
          {event.tagline && <p className="text-xs text-primary/90 italic">{event.tagline}</p>}
        </div>

        {/* Détails du lieu et de l'heure */}
        <div className="rounded-2xl border border-border bg-muted/30 p-4 space-y-3 text-sm">
          <div className="flex items-start gap-3">
            <Calendar className="size-5 text-primary shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold capitalize text-foreground">{event.when.date}</p>
              <p className="text-xs text-muted-foreground">À partir de {event.when.time}</p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <MapPin className="size-5 text-primary shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-foreground">{event.venueName}</p>
              {event.venueAddress && <p className="text-xs text-muted-foreground">{event.venueAddress}</p>}
              {event.city && <p className="text-xs text-muted-foreground">{event.city}</p>}
            </div>
          </div>
        </div>

        {event.description && (
          <div className="text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap">
            {event.description}
          </div>
        )}

        {/* Formulaire de réponse */}
        {data.closed ? (
          <div className="rounded-xl border border-border/60 bg-muted/50 p-4 text-center text-xs text-muted-foreground space-y-1">
            <p className="font-medium text-foreground">Les réponses pour cet événement sont closes.</p>
            <p>Statut : {data.closed === "DONE" ? "Événement terminé" : "Événement annulé"}</p>
          </div>
        ) : (
          <div className="space-y-4 pt-2 border-t border-border/60">
            <div className="text-center">
              <p className="text-sm font-semibold text-foreground">
                Bonjour {data.firstName}, serez-vous présent ?
              </p>
              {submitted && submitted !== "TARGETED" && submitted !== "INVITED" && (
                <p className="text-xs text-ok font-medium mt-1">
                  Votre réponse actuelle : {submitted === "ACCEPTED" ? "Confirmé(e)" : submitted === "MAYBE" ? "Peut-être" : "Décliné"}
                </p>
              )}
            </div>

            {/* Accompagnants */}
            <div className="flex items-center justify-between text-xs bg-muted/40 p-2.5 rounded-xl border border-border/60">
              <label htmlFor="rsvp-comp" className="font-medium text-foreground">
                Serez-vous accompagné(e) ?
              </label>
              <NativeSelect
                id="rsvp-comp"
                value={companions}
                onChange={(e) => setCompanions(Number(e.target.value))}
                className="w-auto h-8 text-xs"
                disabled={submitting}
              >
                <option value={0}>Je viens seul(e)</option>
                <option value={1}>+1 accompagnant</option>
                <option value={2}>+2 accompagnants</option>
                <option value={3}>+3 accompagnants</option>
              </NativeSelect>
            </div>

            {/* Boutons d'action */}
            <div className="grid grid-cols-3 gap-2">
              <Button
                variant={submitted === "ACCEPTED" ? "default" : "outline"}
                onClick={() => handleRespond("ACCEPTED")}
                disabled={submitting || (data.full && submitted !== "ACCEPTED")}
                className="flex-col h-14 text-xs gap-1"
              >
                <CheckCircle2 className="size-4 text-ok" />
                <span>Oui, je viens</span>
              </Button>

              <Button
                variant={submitted === "MAYBE" ? "default" : "outline"}
                onClick={() => handleRespond("MAYBE")}
                disabled={submitting}
                className="flex-col h-14 text-xs gap-1"
              >
                <HelpCircle className="size-4 text-high" />
                <span>Peut-être</span>
              </Button>

              <Button
                variant={submitted === "DECLINED" ? "secondary" : "outline"}
                onClick={() => handleRespond("DECLINED")}
                disabled={submitting}
                className="flex-col h-14 text-xs gap-1"
              >
                <XCircle className="size-4 text-muted-foreground" />
                <span>Je ne peux pas</span>
              </Button>
            </div>

            {data.full && (
              <p className="text-center text-xs text-urgent">
                Capacité maximale atteinte. Seules les réponses &quot;Peut-être&quot; ou désistements sont possibles.
              </p>
            )}

            {submitted === "ACCEPTED" && (
              <div className="pt-2 text-center space-y-3">
                {data.qrCodeDataUrl && (
                  <div className="p-3 bg-white rounded-2xl inline-block shadow-md">
                    <img
                      src={data.qrCodeDataUrl}
                      alt="QR Code de pointage"
                      className="size-36 mx-auto"
                    />
                    <p className="text-[10px] text-slate-800 font-semibold mt-1">
                      Votre Pass d&apos;entrée (À présenter à l&apos;hôtel)
                    </p>
                  </div>
                )}
                <div>
                  <a
                    href={`/api/rsvp/${token}/ics`}
                    download
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted"
                  >
                    <Download className="size-3.5" /> Ajouter à mon agenda (.ics)
                  </a>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Pied de page et opt-out */}
        <div className="pt-4 border-t border-border/40 text-center text-[11px] text-muted-foreground space-y-2">
          <p>Organisé par l&apos;équipe commerciale</p>
          {!data.optedOut ? (
            <button
              type="button"
              onClick={handleOptOut}
              className="text-muted-foreground/80 hover:text-foreground underline"
            >
              Ne plus recevoir d&apos;invitations
            </button>
          ) : (
            <p className="text-urgent">Vous êtes désinscrit(e) des futures invitations.</p>
          )}
        </div>
      </div>
    </div>
  );
}
