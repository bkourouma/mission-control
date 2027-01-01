"use client";

import { Calendar, Check, CheckCircle2, Download, HelpCircle, Loader2, LinkIcon, MapPin, CalendarX, XCircle, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { publicErrorMessage, rsvpChoiceLocked } from "@/components/crm/crm-format";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorState } from "@/components/ui/error-state";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api } from "@/lib/api-client";
import type { RsvpViewDto } from "@/lib/crm/dto";
import { cn } from "@/lib/utils";

type Response = "ACCEPTED" | "MAYBE" | "DECLINED";

const statusLabel = (st: string) =>
  st === "ACCEPTED" ? "Vous venez" : st === "MAYBE" ? "Peut-être" : st === "ATTENDED" ? "Vous étiez présent(e)" : st === "NO_SHOW" ? "Absence enregistrée" : "Vous ne venez pas";

const Shell = ({ children }: { children: ReactNode }) => (
  <main className="min-h-dvh bg-background px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:py-10">
    <div className="mx-auto w-full max-w-md">{children}</div>
  </main>
);

export function RsvpPublicView({ token }: { token: string }) {
  const [data, setData] = useState<RsvpViewDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; retriable: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  const [companions, setCompanions] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [optOutOpen, setOptOutOpen] = useState(false);
  const confirmation = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    api<RsvpViewDto>(`/api/rsvp/${token}`)
      .then((res) => {
        if (!active) return;
        setData(res);
        setCompanions(res.companions);
        setSubmitted(res.status);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError({ message: publicErrorMessage(err), retriable: !(err instanceof ApiError && err.status < 500) });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, attempt]);

  // Après une réponse, la confirmation doit être sous les yeux, même sur un petit écran.
  useEffect(() => {
    if (!notice) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    confirmation.current?.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
  }, [notice, data]);

  const handleRespond = async (response: Response) => {
    setSubmitting(true);
    setPending(response);
    setNotice(null);
    setFailure(null);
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
            : "C'est noté, merci de nous avoir prévenus.",
      );
    } catch (err) {
      // Une seule fois, dans la page : l'alerte reste sous les yeux, contrairement à un toast.
      setFailure(publicErrorMessage(err));
    } finally {
      setSubmitting(false);
      setPending(null);
    }
  };

  const handleOptOut = async () => {
    await api(`/api/rsvp/${token}/optout`, { method: "POST" });
    toast.info("Vous êtes désinscrit(e) : vous ne recevrez plus aucun de nos messages d'événement.");
    // Une présence ou une absence déjà pointée n'est pas modifiée par la désinscription (voir le serveur).
    const status = rsvpChoiceLocked(submitted) ? submitted : "DECLINED";
    if (data) setData({ ...data, optedOut: true, status: status as RsvpViewDto["status"] });
    setSubmitted(status);
    setNotice(null);
    setFailure(null);
  };

  if (loading) {
    return (
      <Shell>
        <div role="status" aria-live="polite" className="space-y-4">
          <span className="sr-only">Chargement de votre invitation...</span>
          <Skeleton className="mx-auto h-8 w-4/5" />
          <Skeleton className="mx-auto h-5 w-3/5" />
          <Skeleton className="h-40 w-full rounded-2xl" />
          <Skeleton className="h-14 w-full rounded-xl" />
          <Skeleton className="h-14 w-full rounded-xl" />
          <Skeleton className="h-14 w-full rounded-xl" />
        </div>
      </Shell>
    );
  }

  if (error?.retriable) {
    return (
      <Shell>
        <h1 className="sr-only">Invitation</h1>
        <ErrorState
          title="Votre invitation ne s'affiche pas"
          description={error.message}
          onRetry={() => {
            setLoading(true);
            setAttempt((n) => n + 1);
          }}
        />
      </Shell>
    );
  }

  if (error || !data) {
    return (
      <Shell>
        <div role="alert" className="space-y-4 rounded-2xl border border-border bg-card p-6 text-center">
          <LinkIcon className="mx-auto size-12 text-urgent" aria-hidden="true" />
          <h1 className="text-xl font-bold">Ce lien ne fonctionne pas</h1>
          <p className="text-base text-muted-foreground">Le lien est peut-être incomplet ou n&apos;est plus valable. Vérifiez que vous avez copié l&apos;adresse en entier.</p>
          <p className="text-base text-muted-foreground">Si le problème continue, contactez la personne qui vous a invité(e) pour recevoir un nouveau lien.</p>
          {error && <p className="text-sm text-muted-foreground">Détail : {error.message}</p>}
        </div>
      </Shell>
    );
  }

  const { event } = data;
  const hasAnswered = !!submitted && submitted !== "TARGETED" && submitted !== "INVITED";
  const locked = rsvpChoiceLocked(submitted);

  return (
    <Shell>
      <div className="space-y-6">
        <header className="space-y-2 text-center">
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight text-balance break-words">{event.title}</h1>
          <p className="text-base text-pretty text-muted-foreground">
            Invitation à la présentation de <strong className="font-semibold text-foreground">{event.productName}</strong>
          </p>
          {event.tagline && <p className="text-base text-pretty text-muted-foreground italic">{event.tagline}</p>}
        </header>

        <div className="divide-y divide-border rounded-2xl border border-border bg-card shadow-xs">
          <Detail icon={Calendar} label="Date et heure">
            <p className="text-lg leading-snug font-semibold first-letter:uppercase">{event.when.date}</p>
            <p className="text-base text-muted-foreground">À partir de {event.when.time}</p>
          </Detail>
          <Detail icon={MapPin} label="Lieu">
            <p className="text-lg leading-snug font-semibold">{event.venueName}</p>
            {event.venueAddress && <p className="text-base text-muted-foreground">{event.venueAddress}</p>}
            {event.city && <p className="text-base text-muted-foreground">{event.city}</p>}
          </Detail>
        </div>

        {event.description && <p className="text-base leading-relaxed break-words whitespace-pre-wrap text-muted-foreground">{event.description}</p>}

        {data.closed ? (
          <div role="status" className="space-y-2 rounded-2xl border border-border bg-muted p-5 text-center">
            <CalendarX className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
            <p className="text-lg font-semibold">{data.closed === "DONE" ? "Cet événement est terminé." : "Cet événement a été annulé."}</p>
            <p className="text-base text-muted-foreground">Il n&apos;est plus possible de répondre à cette invitation.</p>
            {hasAnswered && (
              <p className="text-base text-muted-foreground">
                {locked ? "Votre participation" : "Votre dernière réponse"} : {statusLabel(submitted)}.
              </p>
            )}
          </div>
        ) : locked ? (
          <div role="status" className="space-y-2 rounded-2xl border border-border bg-muted p-5 text-center">
            {submitted === "ATTENDED" ? <CheckCircle2 className="mx-auto size-8 text-success" aria-hidden="true" /> : <CalendarX className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />}
            <p className="text-lg font-semibold text-balance">
              {submitted === "ATTENDED" ? `${data.firstName}, votre présence est enregistrée.` : `${data.firstName}, votre absence est enregistrée.`}
            </p>
            <p className="text-base text-muted-foreground">
              {submitted === "ATTENDED" ? "Merci d'être venu(e). Il n'y a plus rien à confirmer." : "La réponse n'est plus modifiable ici. En cas d'erreur, contactez la personne qui vous a invité(e)."}
            </p>
          </div>
        ) : (
          <section aria-labelledby="rsvp-question" className="space-y-4">
            <h2 id="rsvp-question" className="text-center text-xl font-semibold text-balance">
              Bonjour {data.firstName}, serez-vous présent(e)&nbsp;?
            </h2>

            {hasAnswered && (
              <div ref={confirmation} role="status" aria-live="polite" className="scroll-my-4 space-y-1 rounded-2xl border border-success/40 bg-success/10 p-4 text-center">
                <CheckCircle2 className="mx-auto size-8 text-success" aria-hidden="true" />
                <p className="text-lg font-semibold">
                  Réponse enregistrée : {statusLabel(submitted)}
                  {submitted === "ACCEPTED" && data.companions > 0 ? ` (+${data.companions})` : ""}
                </p>
                <p className="text-sm">{notice ?? "Vous pouvez changer d'avis à tout moment en choisissant une autre réponse."}</p>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="rsvp-comp" className="block text-base font-medium">
                Serez-vous accompagné(e) ?
              </label>
              <NativeSelect id="rsvp-comp" value={companions} onChange={(e) => setCompanions(Number(e.target.value))} className="h-12 bg-card text-base pointer-coarse:h-12" disabled={submitting}>
                <option value={0}>Je viens seul(e)</option>
                <option value={1}>+1 accompagnant</option>
                <option value={2}>+2 accompagnants</option>
                <option value={3}>+3 accompagnants</option>
              </NativeSelect>
              <p className="text-sm text-muted-foreground">Choisissez-le avant de répondre ci-dessous.</p>
            </div>

            <div className="grid gap-3" role="group" aria-label="Votre réponse">
              <Answer
                icon={CheckCircle2}
                tint="text-success"
                label="Oui, je viens"
                variant="default"
                selected={submitted === "ACCEPTED"}
                loading={pending === "ACCEPTED"}
                disabled={submitting || (data.full && submitted !== "ACCEPTED")}
                onClick={() => handleRespond("ACCEPTED")}
              />
              <Answer icon={HelpCircle} tint="text-warning" label="Peut-être" variant="default" selected={submitted === "MAYBE"} loading={pending === "MAYBE"} disabled={submitting} onClick={() => handleRespond("MAYBE")} />
              <Answer icon={XCircle} tint="text-muted-foreground" label="Je ne peux pas" variant="secondary" selected={submitted === "DECLINED"} loading={pending === "DECLINED"} disabled={submitting} onClick={() => handleRespond("DECLINED")} />
            </div>

            {failure && <Alert variant="error">{failure}</Alert>}
            {data.full && <Alert variant="warning">Il n&apos;y a plus de place. Vous pouvez encore répondre « Peut-être » ou prévenir que vous ne venez pas.</Alert>}

            {submitted === "ACCEPTED" && (
              <div className="space-y-4 rounded-2xl border border-border bg-card p-4 text-center">
                {data.qrCodeDataUrl && (
                  <div className="space-y-2">
                    {/* Fond blanc voulu : un code QR doit rester noir sur blanc, dans les deux thèmes, pour être lu à l'accueil. */}
                    <div className="inline-block rounded-xl bg-white p-3">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={data.qrCodeDataUrl} alt="Code QR de votre pass d'entrée" className="size-52" />
                    </div>
                    <p className="text-base font-semibold text-balance">Votre pass d&apos;entrée : montrez ce code à l&apos;accueil</p>
                  </div>
                )}
                <a href={`/api/rsvp/${token}/ics`} download className={buttonVariants({ variant: "outline", className: "h-12 w-full text-base pointer-coarse:h-12" })}>
                  <Download aria-hidden="true" /> Ajouter à mon agenda
                </a>
              </div>
            )}
          </section>
        )}

        <footer className="space-y-1 border-t border-border pt-4 text-center text-sm text-muted-foreground">
          <p>Organisé par l&apos;équipe commerciale</p>
          {!data.optedOut ? (
            <button type="button" onClick={() => setOptOutOpen(true)} className="min-h-11 rounded px-2 underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              Ne plus recevoir de messages d&apos;événement
            </button>
          ) : (
            <p className="text-foreground">Vous êtes désinscrit(e) : vous ne recevrez plus aucun de nos messages d&apos;événement.</p>
          )}
        </footer>
      </div>

      <ConfirmDialog
        open={optOutOpen}
        onOpenChange={setOptOutOpen}
        title="Ne plus recevoir nos messages ?"
        description="Vous ne recevrez plus aucun de nos messages d'événement (invitations, rappels, remerciements, relances). Cette demande ne peut pas être annulée depuis cette page."
        confirmLabel="Me désinscrire"
        destructive
        onConfirm={handleOptOut}
        errorMessage={(err) => `La désinscription a échoué. ${publicErrorMessage(err)}`}
      />
    </Shell>
  );
}

function Detail({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 p-4">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-muted">
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 break-words">
        <p className="sr-only">{label}</p>
        {children}
      </div>
    </div>
  );
}

/** Gros bouton de réponse, pleine largeur (utilisable d'une main) ; la réponse choisie est pleine et cochée. */
function Answer({
  icon: Icon,
  tint,
  label,
  variant,
  selected,
  loading,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  tint: string;
  label: string;
  variant: "default" | "secondary";
  selected: boolean;
  loading: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant={selected ? variant : "outline"}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className="h-14 w-full justify-start gap-3 rounded-xl px-4 text-lg whitespace-normal pointer-coarse:h-14"
    >
      {loading ? <Loader2 className="size-6 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Icon className={cn("size-6", !(selected && variant === "default") && tint)} aria-hidden="true" />}
      <span className="flex-1 text-left">{label}</span>
      {selected && <Check className="size-5" aria-hidden="true" />}
    </Button>
  );
}
