"use client";

import { useCallback, useEffect, useId, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { BRAND_TERM_MAX_CHARS, BRAND_TERM_MIN_CHARS, BRAND_TERMS_MAX, foldBrandText, normalizeBrandTerm, sanitizeBrandTerms, type BrandTermsDto } from "@/lib/seo/gsc-brand";
import { readableMessage } from "@/components/seo/backlinks/hidden-message";

const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? readableMessage("search-console", null, e.message) : fallback);

async function request(siteId: string, init?: RequestInit): Promise<BrandTermsDto> {
  const res = await fetch(`/api/seo/${encodeURIComponent(siteId)}/marque`, { cache: "no-store", ...init });
  const body = (await res.json().catch(() => null)) as { brand?: BrandTermsDto; error?: string } | null;
  if (!res.ok || !body?.brand) throw new Error(body?.error ?? "Les termes de marque n'ont pas pu être traités.");
  return body.brand;
}

/** Termes de marque d'un site : les recherches qui les contiennent sont classées « marque ». Autonome (aucune dépendance à la page hôte). */
/** `hideHeading` : titre gardé pour les lecteurs d'écran mais masqué à l'œil, quand le conteneur affiche déjà « Termes de marque ». */
export function BrandTermsSection({
  siteId,
  initial,
  onSaved,
  hideHeading = false,
}: {
  siteId: string;
  initial?: BrandTermsDto;
  onSaved?: (dto: BrandTermsDto) => void;
  hideHeading?: boolean;
}) {
  const router = useRouter();
  const uid = useId();
  const [loaded, setLoaded] = useState<BrandTermsDto | null>(initial ?? null);
  const [terms, setTerms] = useState<string[]>(initial?.terms ?? []);
  const [draft, setDraft] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (initial) return;
    let active = true;
    request(siteId)
      .then((dto) => {
        if (!active) return;
        setLoaded(dto);
        setTerms(dto.terms);
        setLoadError(null);
      })
      .catch((e: unknown) => {
        if (active) setLoadError(messageOf(e, "Les termes de marque n'ont pas pu être chargés."));
      });
    return () => {
      active = false;
    };
  }, [siteId, initial, attempt]);

  const addDraft = useCallback(() => {
    const term = normalizeBrandTerm(draft);
    if (!term) return;
    if (term.length > BRAND_TERM_MAX_CHARS) return setMessage({ kind: "error", text: `Un terme ne peut pas dépasser ${BRAND_TERM_MAX_CHARS} caractères.` });
    if (foldBrandText(term).length < BRAND_TERM_MIN_CHARS) return setMessage({ kind: "error", text: `Un terme doit contenir au moins ${BRAND_TERM_MIN_CHARS} caractères (hors espaces et tirets).` });
    if (terms.some((t) => foldBrandText(t) === foldBrandText(term))) {
      setDraft("");
      return setMessage({ kind: "error", text: "Ce terme est déjà dans la liste." });
    }
    if (terms.length >= BRAND_TERMS_MAX) return setMessage({ kind: "error", text: `Vous pouvez saisir ${BRAND_TERMS_MAX} termes au plus.` });
    setTerms([...terms, term]);
    setDraft("");
    setMessage(null);
  }, [draft, terms]);

  const onDraftKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addDraft();
    }
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const dto = await request(siteId, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ terms }) });
      setLoaded(dto);
      setTerms(dto.terms);
      setMessage({ kind: "ok", text: dto.terms.length === 0 ? "Enregistré : aucune recherche ne sera classée « marque »." : "Termes de marque enregistrés." });
      onSaved?.(dto);
      router.refresh();
    } catch (e) {
      setMessage({ kind: "error", text: messageOf(e, "L'enregistrement a échoué. Réessayez.") });
    } finally {
      setSaving(false);
    }
  };

  if (loadError)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
        <span>{loadError}</span>
        <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
          Réessayer
        </Button>
      </div>
    );
  if (!loaded)
    return (
      <div role="status" aria-label="Chargement des termes de marque" className="space-y-2">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-8 w-full max-w-md" />
      </div>
    );

  const unchanged = JSON.stringify(sanitizeBrandTerms(terms)) === JSON.stringify(loaded.terms);
  const canSuggest = !loaded.saved && terms.length === 0 && loaded.suggested.length > 0;

  return (
    <section aria-labelledby={`${uid}-titre`} className="space-y-3">
      <div>
        <h3 id={`${uid}-titre`} className={hideHeading ? "sr-only" : "text-sm font-semibold"}>
          Termes de marque
        </h3>
        <p id={`${uid}-aide`} className={hideHeading ? "text-sm text-muted-foreground" : "mt-1 text-sm text-muted-foreground"}>
          Les recherches qui contiennent l&apos;un de ces termes sont classées « marque » : les internautes cherchaient déjà votre nom. Les majuscules, les accents, les espaces et les tirets sont ignorés
          (« Immo-Topia » et « immotopia » comptent pour le même terme). Si la liste est vide, aucune recherche n&apos;est classée « marque ».
        </p>
      </div>

      {terms.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label="Termes de marque saisis">
          {terms.map((t) => (
            <li key={t}>
              <Badge variant="secondary" className="h-6 gap-1 pr-1">
                <span>{t}</span>
                <button
                  type="button"
                  onClick={() => setTerms(terms.filter((x) => x !== t))}
                  aria-label={`Retirer le terme ${t}`}
                  className="inline-flex size-4 items-center justify-center rounded-full hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X aria-hidden className="size-3" />
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Aucun terme saisi.</p>
      )}

      <div className="flex max-w-md flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <Label htmlFor={`${uid}-ajout`}>Ajouter un terme</Label>
          <Input
            id={`${uid}-ajout`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onDraftKey}
            maxLength={200}
            aria-describedby={`${uid}-aide`}
            placeholder="Par exemple : le nom de votre structure"
          />
        </div>
        <Button type="button" variant="outline" onClick={addDraft} disabled={!draft.trim()}>
          Ajouter
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {canSuggest ? (
          <Button type="button" variant="outline" onClick={() => setTerms(loaded.suggested)}>
            Utiliser la proposition
          </Button>
        ) : null}
        <Button type="button" onClick={save} disabled={saving || unchanged}>
          {saving ? "Enregistrement…" : "Enregistrer"}
        </Button>
      </div>
      {canSuggest ? <p className="text-xs text-muted-foreground">Proposition tirée du nom et de l&apos;adresse du site : {loaded.suggested.join(", ")}.</p> : null}

      {message ? (
        <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "text-sm text-destructive" : "text-sm text-foreground"}>
          {message.text}
        </p>
      ) : null}
    </section>
  );
}
