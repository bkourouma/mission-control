"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { WP_LIMITS, type WordPressConnectionDto, type WpTerm } from "@/lib/seo/wordpress/types";
import { publishErrorHint } from "./publish-logic";
import {
  apiErrorMessage,
  deleteConnection,
  getConnection,
  getTerms,
  saveConnection,
  testConnection,
} from "./wordpress-api";
import {
  credentialsRequired,
  formatTestAt,
  planTest,
  validateConnectionForm,
  type ConnectionFormValues,
} from "./wordpress-logic";

export type SettingsMessage = { kind: "success" | "error"; text: string } | null;
type Busy = "save" | "test" | "delete" | null;

export interface WordPressSettingsFormProps {
  connection: WordPressConnectionDto | null;
  values: ConnectionFormValues;
  onChange: (patch: Partial<ConnectionFormValues>) => void;
  categories: WpTerm[];
  termsError: string | null;
  errors: { siteUrl?: string; username?: string; appPassword?: string };
  message: SettingsMessage;
  busy: Busy;
  disabled: boolean;
  confirmingDelete: boolean;
  onSave: () => void;
  onTest: () => void;
  onAskDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}

const fieldHint = "text-xs text-muted-foreground";
const fieldError = "text-xs text-destructive";

/** Partie visuelle de l'écran de réglage (sans accès réseau). */
export function WordPressSettingsForm(p: WordPressSettingsFormProps) {
  const configured = p.connection?.configured ?? false;
  const locked = p.disabled || p.busy !== null;
  const required = credentialsRequired(
    { configured, siteUrl: p.connection?.siteUrl ?? null },
    p.values.siteUrl,
  );
  const lastTest = p.connection?.lastTestAt
    ? `Dernier test : ${p.connection.lastTestOk ? "réussi" : "échoué"}, ${formatTestAt(p.connection.lastTestAt)}.`
    : null;

  return (
    <form
      className="min-w-0 max-w-full space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!locked) p.onSave();
      }}
      noValidate
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={configured ? "default" : "outline"}>{configured ? "Configurée" : "Non configurée"}</Badge>
        {!configured && !p.disabled && <span className="text-xs text-muted-foreground">Renseignez les trois champs ci-dessous, puis testez la connexion.</span>}
        {lastTest && (
          <span className={cn("text-xs", p.connection?.lastTestOk ? "text-muted-foreground" : "text-destructive")}>{lastTest}</span>
        )}
      </div>

      {p.disabled && (
        <p className="text-sm text-muted-foreground">Ce site est archivé : les réglages WordPress sont en lecture seule.</p>
      )}

      <details className="rounded-lg border border-border bg-card p-3 text-sm">
        <summary className="cursor-pointer select-none font-medium pointer-coarse:py-2">
          Comment créer un mot de passe d&apos;application ?
        </summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
          <li>Dans WordPress, ouvrez Utilisateurs › Profil, puis la section « Mots de passe d&apos;application ».</li>
          <li>Donnez-lui un nom (par exemple « Tableau de bord SEO »), puis copiez le mot de passe généré.</li>
          <li>Le compte doit avoir au minimum le rôle Auteur.</li>
          <li>L&apos;adresse du site doit être en https.</li>
          <li>Les envois sont toujours des brouillons : vous publiez vous-même dans WordPress.</li>
        </ul>
      </details>

      <div className="space-y-1.5">
        <Label htmlFor="wp-site-url">Adresse du site WordPress</Label>
        <Input
          id="wp-site-url"
          type="url"
          inputMode="url"
          autoComplete="off"
          placeholder="https://www.exemple.fr"
          maxLength={WP_LIMITS.siteUrlMax}
          value={p.values.siteUrl}
          disabled={locked}
          aria-invalid={p.errors.siteUrl ? true : undefined}
          aria-describedby={p.errors.siteUrl ? "wp-site-url-err" : undefined}
          onChange={(e) => p.onChange({ siteUrl: e.target.value })}
          className="pointer-coarse:h-10"
        />
        {p.errors.siteUrl && (
          <p id="wp-site-url-err" className={fieldError}>
            {p.errors.siteUrl}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="wp-username">Utilisateur WordPress</Label>
        <Input
          id="wp-username"
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={WP_LIMITS.usernameMax}
          value={p.values.username}
          disabled={locked}
          aria-invalid={p.errors.username ? true : undefined}
          aria-describedby={p.errors.username ? "wp-username-err" : undefined}
          onChange={(e) => p.onChange({ username: e.target.value })}
          className="pointer-coarse:h-10"
        />
        {configured && !required && <p className={fieldHint}>Laissez vide pour conserver l&apos;utilisateur actuel.</p>}
        {p.errors.username && (
          <p id="wp-username-err" className={fieldError}>
            {p.errors.username}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="relative flex items-center gap-1">
          <Label htmlFor="wp-app-password">Mot de passe d&apos;application</Label>
          <InfoTip
            label="mot de passe d'application"
            text="Ce n'est pas votre mot de passe WordPress habituel : c'est un code à part, créé dans votre profil WordPress, qui n'autorise que cette application et qu'on peut révoquer à tout moment sans changer votre vrai mot de passe."
          />
        </div>
        <Input
          id="wp-app-password"
          type="password"
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={WP_LIMITS.appPasswordMax}
          value={p.values.appPassword}
          disabled={locked}
          aria-invalid={p.errors.appPassword ? true : undefined}
          aria-describedby={p.errors.appPassword ? "wp-app-password-err" : undefined}
          onChange={(e) => p.onChange({ appPassword: e.target.value })}
          className="pointer-coarse:h-10"
        />
        {configured && (
          <p className={fieldHint}>
            {required
              ? "L'adresse a changé : le mot de passe d'application est obligatoire."
              : "Laissez vide pour conserver l'actuel."}
          </p>
        )}
        {p.errors.appPassword && (
          <p id="wp-app-password-err" className={fieldError}>
            {p.errors.appPassword}
          </p>
        )}
      </div>

      {configured && (
        <div className="space-y-1.5">
          <Label htmlFor="wp-category">Catégorie par défaut (facultative)</Label>
          <select
            id="wp-category"
            value={p.values.categoryId}
            disabled={locked}
            onChange={(e) => p.onChange({ categoryId: e.target.value })}
            className="h-8 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 pointer-coarse:h-10 md:text-sm"
          >
            <option value="">Aucune</option>
            {p.categories.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name}
              </option>
            ))}
          </select>
          {p.termsError && <p className={fieldHint}>{p.termsError}</p>}
        </div>
      )}

      <div role="status" aria-live="polite" className="min-h-5 text-sm">
        {p.busy === "save" && "Enregistrement…"}
        {p.busy === "test" && "Test de la connexion…"}
        {p.busy === "delete" && "Suppression…"}
        {!p.busy && p.message?.kind === "success" && <span className="text-foreground">{p.message.text}</span>}
      </div>
      {p.message?.kind === "error" && (
        <p role="alert" className="break-words text-sm text-destructive">
          {p.message.text}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={locked} className="pointer-coarse:h-10">
          {p.busy === "save" && <Loader2 className="animate-spin" aria-hidden />}
          Enregistrer
        </Button>
        <Button type="button" variant="outline" disabled={locked} onClick={p.onTest} className="pointer-coarse:h-10">
          {p.busy === "test" && <Loader2 className="animate-spin" aria-hidden />}
          Tester la connexion
        </Button>
        {configured && !p.confirmingDelete && (
          <Button type="button" variant="destructive" disabled={locked} onClick={p.onAskDelete} className="pointer-coarse:h-10">
            Supprimer la connexion
          </Button>
        )}
      </div>

      {configured && p.confirmingDelete && (
        <div role="alertdialog" aria-label="Confirmer la suppression" className="space-y-2 rounded-lg border border-destructive/40 p-3">
          <p className="text-sm">
            Supprimer la connexion WordPress de ce site ? Les identifiants enregistrés seront effacés ; les articles déjà
            envoyés restent dans WordPress.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" disabled={locked} onClick={p.onConfirmDelete} className="pointer-coarse:h-10">
              Oui, supprimer
            </Button>
            <Button type="button" variant="outline" disabled={locked} onClick={p.onCancelDelete} className="pointer-coarse:h-10">
              Annuler
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}

const EMPTY_VALUES: ConnectionFormValues = { siteUrl: "", username: "", appPassword: "", categoryId: "" };

export function WordPressSettings({ siteId, archived }: { siteId: string; archived: boolean }) {
  const [connection, setConnection] = useState<WordPressConnectionDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [values, setValues] = useState<ConnectionFormValues>(EMPTY_VALUES);
  const [errors, setErrors] = useState<WordPressSettingsFormProps["errors"]>({});
  const [categories, setCategories] = useState<WpTerm[]>([]);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [message, setMessage] = useState<SettingsMessage>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const loadTerms = useCallback(async () => {
    try {
      const t = await getTerms(siteId);
      if (!mounted.current) return;
      setCategories(t.categories);
      setTermsError(null);
    } catch {
      if (!mounted.current) return;
      setCategories([]);
      setTermsError("Les catégories n'ont pas pu être chargées : WordPress est injoignable pour le moment.");
    }
  }, [siteId]);

  const apply = useCallback(
    (c: WordPressConnectionDto) => {
      setConnection(c);
      setValues({
        siteUrl: c.siteUrl ?? "",
        username: "",
        appPassword: "",
        categoryId: c.defaultCategoryId != null ? String(c.defaultCategoryId) : "",
      });
      if (c.configured) void loadTerms();
      else {
        setCategories([]);
        setTermsError(null);
      }
    },
    [loadTerms],
  );

  useEffect(() => {
    let live = true;
    getConnection(siteId)
      .then((c) => {
        if (!live) return;
        setLoadError(null);
        apply(c);
      })
      .catch((e: unknown) => {
        if (live) setLoadError(apiErrorMessage(e, "Impossible de charger la connexion WordPress."));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [siteId, apply]);

  const saved = { configured: connection?.configured ?? false, siteUrl: connection?.siteUrl ?? null };

  const run = async (kind: Exclude<Busy, null>, job: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind);
    setMessage(null);
    try {
      await job();
    } catch (e: unknown) {
      if (mounted.current) setMessage({ kind: "error", text: apiErrorMessage(e, "L'opération a échoué.") });
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(null);
    }
  };

  const onSave = () =>
    run("save", async () => {
      const v = validateConnectionForm(saved, values);
      setErrors(v.errors);
      if (!v.ok || !v.input) return;
      const c = await saveConnection(siteId, v.input);
      if (!mounted.current) return;
      apply(c); // efface aussi le mot de passe saisi
      setMessage({ kind: "success", text: "Connexion enregistrée." });
    });

  const onTest = () =>
    run("test", async () => {
      setErrors({});
      const plan = planTest(saved, values);
      if (plan.kind === "none") {
        setMessage({ kind: "error", text: plan.reason });
        return;
      }
      const r = plan.kind === "typed" ? await testConnection(siteId, plan.input) : await testConnection(siteId);
      if (!mounted.current) return;
      if (r.ok) {
        // Le mot de passe saisi reste dans le champ : il n'est effacé qu'à l'enregistrement.
        setMessage({ kind: "success", text: r.message || "Connexion réussie." });
      } else {
        const hint = publishErrorHint(r.code);
        setMessage({ kind: "error", text: [r.message || "La connexion a échoué.", hint].filter(Boolean).join(" ") });
      }
      if (plan.kind === "saved") {
        try {
          const c = await getConnection(siteId);
          if (mounted.current) setConnection(c);
        } catch {
          /* le résultat du test reste affiché */
        }
      }
    });

  const onDelete = () =>
    run("delete", async () => {
      await deleteConnection(siteId);
      if (!mounted.current) return;
      setConfirmingDelete(false);
      setConnection({ configured: false, siteUrl: null, defaultCategoryId: null, lastTestAt: null, lastTestOk: null, lastTestMessage: null });
      setValues(EMPTY_VALUES);
      setCategories([]);
      setTermsError(null);
      setMessage({ kind: "success", text: "Connexion supprimée." });
    });

  if (loading) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Chargement de la connexion WordPress…
      </p>
    );
  }
  if (loadError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {loadError} Rechargez la page pour réessayer.
      </p>
    );
  }

  return (
    <WordPressSettingsForm
      connection={connection}
      values={values}
      onChange={(patch) => setValues((x) => ({ ...x, ...patch }))}
      categories={categories}
      termsError={termsError}
      errors={errors}
      message={message}
      busy={busy}
      disabled={archived}
      confirmingDelete={confirmingDelete}
      onSave={onSave}
      onTest={onTest}
      onAskDelete={() => setConfirmingDelete(true)}
      onConfirmDelete={onDelete}
      onCancelDelete={() => setConfirmingDelete(false)}
    />
  );
}
