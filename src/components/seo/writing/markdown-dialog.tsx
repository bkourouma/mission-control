"use client";

import { Loader2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { WritingDocumentDto } from "@/lib/seo/writing/types";
import { enregistrerMarkdown, fetchApercuMarkdown, fetchMarkdown, importerFichier } from "./markdown-api";
import { ACCEPT_IMPORT, importPossible, LIBELLES_MARKDOWN as L, peutEnregistrerMarkdown } from "./markdown-editor-logic";
import { readableMessage } from "@/components/seo/backlinks/hidden-message";
import { errorStatus } from "./service-error";

export interface MarkdownDialogProps {
  siteId: string;
  documentId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Le document a une nouvelle version (enregistrement ou import) : l'écran reprend son contenu. */
  onSaved: (document: WritingDocumentDto) => void;
}

const DELAI_APERCU_MS = 400;

export function MarkdownDialog({ siteId, documentId, open, onOpenChange, onSaved }: MarkdownDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{L.titre}</DialogTitle>
          <DialogDescription>{L.description}</DialogDescription>
        </DialogHeader>
        {open && <Corps siteId={siteId} documentId={documentId} onSaved={onSaved} onFermer={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function Corps({ siteId, documentId, onSaved, onFermer }: Pick<MarkdownDialogProps, "siteId" | "documentId" | "onSaved"> & { onFermer: () => void }) {
  const [initial, setInitial] = useState<string | null>(null);
  const [texte, setTexte] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const [apercu, setApercu] = useState<string | null>(null);
  const [erreurApercu, setErreurApercu] = useState(false);
  const [action, setAction] = useState<"enregistrer" | "importer" | null>(null);
  const fichierRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let actif = true;
    fetchMarkdown(siteId, documentId)
      .then((r) => {
        if (!actif) return;
        setInitial(r.markdown);
        setTexte(r.markdown);
      })
      .catch(() => actif && setErreur(L.erreurChargement));
    return () => {
      actif = false;
    };
  }, [siteId, documentId]);

  // Aperçu serveur (HTML nettoyé), légèrement différé pendant la frappe.
  useEffect(() => {
    if (initial === null) return;
    let actif = true;
    const minuteur = window.setTimeout(() => {
      fetchApercuMarkdown(siteId, documentId, texte)
        .then((html) => {
          if (!actif) return;
          setApercu(html);
          setErreurApercu(false);
        })
        .catch(() => actif && setErreurApercu(true));
    }, DELAI_APERCU_MS);
    return () => {
      actif = false;
      window.clearTimeout(minuteur);
    };
  }, [texte, initial, siteId, documentId]);

  const enregistrer = async () => {
    if (action || !peutEnregistrerMarkdown(texte, initial)) return;
    setAction("enregistrer");
    try {
      onSaved(await enregistrerMarkdown(siteId, documentId, texte));
      toast.success(L.enregistreOk);
      onFermer();
    } catch (e) {
      toast.error(e instanceof Error && e.message ? readableMessage("redaction", errorStatus(e), e.message) : L.erreurEnregistrement);
      setAction(null);
    }
  };

  const importer = async (fichier: File | undefined) => {
    if (!fichier || action) return;
    if (!importPossible(fichier.name)) {
      toast.error(L.formatImport);
      return;
    }
    setAction("importer");
    try {
      onSaved(await importerFichier(siteId, documentId, fichier));
      toast.success(L.importeOk);
      onFermer();
    } catch (e) {
      toast.error(e instanceof Error && e.message ? readableMessage("redaction", errorStatus(e), e.message) : L.erreurEnregistrement);
      setAction(null);
    }
  };

  if (erreur) return <p role="alert" className="text-sm text-destructive">{erreur}</p>;
  if (initial === null) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
        {L.chargement}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid min-w-0 gap-3 md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="md-champ" className="text-sm font-medium">
            {L.champ}
          </label>
          <textarea
            id="md-champ"
            value={texte}
            spellCheck={false}
            onChange={(e) => setTexte(e.target.value)}
            className="min-h-80 w-full flex-1 resize-y rounded-lg border border-input bg-transparent p-3 font-mono text-sm leading-6 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="text-sm font-medium">{L.apercu}</p>
          <div
            aria-label={L.apercu}
            className="min-h-80 flex-1 overflow-auto rounded-lg border bg-muted/20 p-3 text-sm leading-6 [&_a]:underline [&_h2]:mt-3 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mt-2 [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-5"
          >
            {erreurApercu ? (
              <p className="text-muted-foreground">{L.erreurApercu}</p>
            ) : apercu === null || apercu.trim() === "" ? (
              <p className="text-muted-foreground">{L.apercuVide}</p>
            ) : (
              // HTML nettoyé côté serveur (`sanitizeEditorHtml` : balises de l'éditeur seulement, aucun script ni attribut d'événement).
              <div dangerouslySetInnerHTML={{ __html: apercu }} />
            )}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input ref={fichierRef} type="file" hidden accept={ACCEPT_IMPORT} onChange={(e) => { void importer(e.target.files?.[0]); e.target.value = ""; }} />
        <Button type="button" onClick={() => void enregistrer()} disabled={action !== null || !peutEnregistrerMarkdown(texte, initial)}>
          {action === "enregistrer" ? <Loader2 aria-hidden className="animate-spin" /> : null}
          {action === "enregistrer" ? L.enregistrerD : L.enregistrer}
        </Button>
        <Button type="button" variant="outline" onClick={() => fichierRef.current?.click()} disabled={action !== null}>
          {action === "importer" ? <Loader2 aria-hidden className="animate-spin" /> : <Upload aria-hidden />}
          {action === "importer" ? L.importerD : L.importer}
        </Button>
        <Button type="button" variant="ghost" onClick={onFermer} disabled={action !== null}>
          {L.fermer}
        </Button>
        {!peutEnregistrerMarkdown(texte, initial) && action === null ? <p className="text-xs text-muted-foreground">{L.inchange}</p> : null}
      </div>
    </div>
  );
}
