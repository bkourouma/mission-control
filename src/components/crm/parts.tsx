"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { funnelSegments } from "@/components/crm/crm-format";
import { Badge } from "@/components/ui/badge";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { ScrollRow } from "@/components/ui/scroll-row";
import { StatCard } from "@/components/ui/stat-card";
import { GUEST_STATUS_LABEL, STATUS_LABEL, type ContactStatusKey, type GuestStatusKey } from "@/lib/crm/core";
import type { GuestCounts } from "@/lib/crm/core";
import { cn } from "@/lib/utils";

export { PageHeader };
export { plannedDate } from "@/components/crm/crm-format";

/** Onglets communs au CRM et aux événements : la même navigation sur tous les écrans de la section. */
export const CRM_TABS: { href: string; label: string; exact?: boolean }[] = [
  { href: "/crm", label: "Vue d'ensemble", exact: true },
  { href: "/crm/demandes", label: "Demandes des sites" },
  { href: "/crm/contacts", label: "Prospects" },
  { href: "/crm/products", label: "Produits & Services" },
  { href: "/events", label: "Événements", exact: true },
  { href: "/events/campaigns", label: "Campagnes" },
];

/** Bandeau de sous-navigation d'une section (CRM, Événements). L'onglet actif suit l'adresse. */
export function SectionTabs({ items = CRM_TABS, label }: { items?: { href: string; label: string; exact?: boolean }[]; label: string }) {
  const pathname = usePathname();
  const active = (i: { href: string; exact?: boolean }) => (i.exact ? pathname === i.href : pathname === i.href || pathname.startsWith(`${i.href}/`));
  return (
    <nav aria-label={label} className="min-w-0 rounded-lg bg-surface-sunken p-1">
      <ScrollRow contentClassName="gap-1">
        {items.map((i) => (
          <Link
            key={i.href}
            href={i.href}
            aria-current={active(i) ? "page" : undefined}
            className={cn(
              "inline-flex min-h-8 shrink-0 items-center rounded-md px-3 text-sm whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
              active(i) && "bg-card font-medium text-foreground shadow-xs",
            )}
          >
            {i.label}
          </Link>
        ))}
      </ScrollRow>
    </nav>
  );
}

/** Conteneur de page commun aux écrans du CRM et des événements. */
export function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <PageShell size={wide ? "wide" : "default"}>{children}</PageShell>;
}

const CONTACT_STATUS_STYLE: Record<ContactStatusKey, string> = {
  NEW: "bg-secondary text-secondary-foreground",
  CONTACTED: "bg-info/15 text-info",
  QUALIFIED: "bg-primary/12 text-primary",
  PROPOSAL: "bg-chart-3/15 text-foreground",
  NEGOTIATION: "bg-warning/15 text-warning",
  WON: "bg-success/15 text-success",
  LOST: "bg-urgent/10 text-urgent",
};
export const CONTACT_STATUS_DOT: Record<ContactStatusKey, string> = {
  NEW: "bg-muted-foreground",
  CONTACTED: "bg-info",
  QUALIFIED: "bg-primary",
  PROPOSAL: "bg-chart-3",
  NEGOTIATION: "bg-warning",
  WON: "bg-success",
  LOST: "bg-urgent",
};

export function StatusBadge({ status, className }: { status: ContactStatusKey; className?: string }) {
  return (
    <Badge variant="secondary" className={cn(CONTACT_STATUS_STYLE[status], className)}>
      {STATUS_LABEL[status]}
    </Badge>
  );
}

const GUEST_STYLE: Record<GuestStatusKey, string> = {
  TARGETED: "bg-secondary text-secondary-foreground",
  INVITED: "bg-info/15 text-info",
  ACCEPTED: "bg-success/15 text-success",
  MAYBE: "bg-warning/15 text-warning",
  DECLINED: "bg-urgent/10 text-urgent",
  ATTENDED: "bg-primary/12 text-primary",
  NO_SHOW: "bg-urgent/10 text-urgent",
};
export function GuestBadge({ status, className }: { status: GuestStatusKey; className?: string }) {
  return (
    <Badge variant="secondary" className={cn(GUEST_STYLE[status], className)}>
      {GUEST_STATUS_LABEL[status]}
    </Badge>
  );
}

/** Libellé + champ, relié pour les lecteurs d'écran. `hint` = aide sous le champ, `error` = message d'erreur du champ (id : `${htmlFor}-error`). */
export function Field({ label, htmlFor, hint, error, children, className }: { label: string; htmlFor: string; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? <FieldError id={`${htmlFor}-error`}>{error}</FieldError> : hint && <p className="type-caption text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Chiffre clé (carte du socle), avec une teinte facultative sur la valeur. */
export function Stat({ label, value, hint, tone, href, help, loading }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "ok" | "warn" | "bad"; href?: string; help?: string; loading?: boolean }) {
  return (
    <StatCard
      label={label}
      value={<span className={cn(tone === "ok" && "text-success", tone === "warn" && "text-warning", tone === "bad" && "text-urgent")}>{value}</span>}
      hint={hint}
      href={href}
      help={help}
      loading={loading}
    />
  );
}

const FUNNEL_COLOR = {
  att: "bg-primary",
  acc: "bg-success",
  may: "bg-warning",
  inv: "bg-info",
  dec: "bg-urgent",
  tar: "bg-muted-foreground/40",
} as const;

/** Barre d'entonnoir d'un événement : invités → confirmés → présents. `legend` écrit les effectifs sous la barre. */
export function FunnelBar({ counts, legend }: { counts: GuestCounts; legend?: boolean }) {
  const total = Math.max(counts.total, 1);
  const seg = funnelSegments(counts);
  const summary = seg.map((s) => `${s.n} ${s.label}`).join(", ") || "Aucun invité";
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex h-2 gap-px overflow-hidden rounded-full bg-muted" role="img" aria-label={summary}>
        {seg.map((s) => <div key={s.key} className={FUNNEL_COLOR[s.key]} style={{ width: `${(s.n / total) * 100}%` }} title={`${s.n} ${s.label}`} />)}
      </div>
      {legend && counts.total > 0 && (
        <ul aria-hidden className="type-caption flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
          {seg.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span className={cn("size-2 rounded-full", FUNNEL_COLOR[s.key])} />
              <span className="tabular-nums">{s.n}</span> {s.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const pct = (ratio: number) => `${Math.round(ratio * 100)} %`;

/** Convertit une date ISO en valeur de champ `datetime-local` (heure locale du navigateur). */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
/** L'inverse : champ `datetime-local` → ISO UTC (null si vide). */
export const fromLocalInput = (v: string): string | null => (v ? new Date(v).toISOString() : null);
