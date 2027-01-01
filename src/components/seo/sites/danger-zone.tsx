"use client";

import { elementActions } from "@/components/element-actions";
import { failureMessage } from "@/components/ui/failure-message";
import { useElementBusy, useElementSheet, useMounted } from "@/components/use-element-actions";
import { Archive, ArchiveRestore, Loader2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Separator } from "@/components/ui/separator";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api-client";
import type { SiteDto } from "@/lib/seo/sites-types";
import { isDeleteConfirmed } from "./site-form-logic";

type SiteRef = Pick<SiteDto, "id" | "name" | "domain" | "archived">;

/** Archivage : l'historique est conservé, plus aucune mise à jour. Le bouton devient « Désarchiver » si le site est archivé. */
export function SiteArchiveSection({ site }: { site: SiteRef }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      await api<SiteDto>(`/api/seo/sites/${site.id}/archive`, { method: "POST", body: { archived: !site.archived } });
      toast.success(site.archived ? "Site désarchivé" : "Site archivé");
      router.refresh();
    } catch (err) {
      // Affiché seulement pour « Désarchiver » (l'archivage est signalé par la fenêtre de confirmation).
      setError(failureMessage("Le désarchivage du site a échoué.")(err));
      throw err; // la fenêtre de confirmation reste ouverte avec le message
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium">{site.archived ? "Désarchiver le site" : "Archiver le site"}</p>
        <p className="mt-0.5 max-w-prose text-sm text-muted-foreground">
          {site.archived
            ? "Le site est archivé : son historique est conservé mais plus aucune mise à jour n'a lieu (Search Console, GA4, relevés de positions). Désarchivez-le pour relancer les collectes."
            : "L'historique est conservé, mais plus aucune mise à jour n'a lieu (Search Console, GA4, relevés de positions). Vous pourrez le désarchiver à tout moment."}
        </p>
        {error && site.archived && (
          <p role="alert" className="mt-1 text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      {site.archived ? (
        // Désarchiver ne retire rien : pas de confirmation.
        <Button type="button" variant="outline" className="shrink-0 self-start sm:self-auto" loading={busy} onClick={() => void toggle().catch(() => undefined)}>
          <ArchiveRestore aria-hidden />
          Désarchiver
        </Button>
      ) : (
        <ConfirmDialog
          trigger={
            <Button type="button" variant="outline" className="shrink-0 self-start sm:self-auto">
              <Archive aria-hidden />
              Archiver
            </Button>
          }
          title={`Archiver ${site.domain} ?`}
          description="L'historique est conservé, mais plus aucune mise à jour n'aura lieu. Vous pourrez le désarchiver à tout moment."
          confirmLabel="Archiver le site"
          onConfirm={toggle}
          errorMessage={failureMessage("L'archivage du site a échoué.")}
        />
      )}
    </div>
  );
}

/** Suppression définitive, derrière une confirmation forte : retaper le domaine du site. */
export function SiteDeleteSection({ site }: { site: SiteRef }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmed = isDeleteConfirmed(typed, site.domain);
  const key = `site:${site.id}`;
  const deleting = useElementBusy(key);
  useElementSheet(key, () => router.push("/seo"));
  const mounted = useMounted();

  const onOpenChange = (next: boolean) => {
    if (busy) return;
    setOpen(next);
    if (!next) {
      setTyped("");
      setError(null);
    }
  };

  const remove = async () => {
    if (!confirmed || deleting || elementActions.isRunning(key)) return;
    setBusy(true);
    setError(null);
    try {
      await elementActions.run(key, () => api(`/api/seo/sites/${site.id}`, { method: "DELETE" }));
      toast.success(`Site ${site.domain} supprimé`);
      elementActions.leave(key); // pas de redirection si l'utilisateur est déjà parti
      router.refresh();
    } catch (err) {
      setError(failureMessage("La suppression du site a échoué.")(err));
      setBusy(false);
      if (!mounted.current) toast.error(failureMessage("La suppression du site a échoué.")(err));
    }
  };

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-medium">Supprimer le site</p>
          <p className="mt-0.5 max-w-prose text-sm text-muted-foreground">Cette action supprime définitivement le site, ses concurrents et ses données Search Console et GA4 ; ses mots-clés et leurs positions sont conservés. Préférez l&apos;archivage si vous voulez garder tout l&apos;historique.</p>
        </div>
        <Button type="button" variant="destructive" className="shrink-0 self-start sm:self-auto" onClick={() => setOpen(true)}>
          <Trash2 aria-hidden />
          Supprimer le site
        </Button>
      </div>

      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Supprimer {site.domain} ?</DialogTitle>
            <DialogDescription>Cette action est définitive et ne peut pas être annulée.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void remove();
            }}
          >
            <div className="space-y-2 text-sm">
              <p className="font-medium">Seront perdus :</p>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                <li>les données Search Console et GA4 importées ;</li>
                <li>les concurrents du site ;</li>
                <li>le journal des collectes.</li>
              </ul>
              <p className="text-muted-foreground">
                Ne sont pas supprimés : les mots-clés suivis et leurs relevés de positions (ils redeviennent des mots-clés hérités et se rattachent de nouveau si vous recréez le site avec le même site Umami), les analyses de
                l&apos;Agent SEO et les visites enregistrées par Umami.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="suppression-domaine">
                Pour confirmer, saisissez <span className="font-mono">{site.domain}</span>
              </Label>
              <Input
                id="suppression-domaine"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder={site.domain}
                spellCheck={false}
                autoCapitalize="none"
                autoComplete="off"
                disabled={busy}
              />
            </div>
            {deleting && !busy && (
              <p role="status" className="text-sm text-muted-foreground">
                La suppression de ce site est déjà en cours.
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
                Annuler
              </Button>
              <Button type="submit" variant="destructive" disabled={!confirmed || busy || deleting}>
                {busy || deleting ? <Loader2 className="animate-spin" aria-hidden /> : <Trash2 aria-hidden />}
                Supprimer définitivement
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** « Zone sensible » : archivage puis suppression, séparés par un trait (le cadre vient de la section). */
export function DangerZone({ site }: { site: SiteRef }) {
  return (
    <div className="space-y-5">
      <SiteArchiveSection site={site} />
      <Separator />
      <SiteDeleteSection site={site} />
    </div>
  );
}
