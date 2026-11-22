"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { GUEST_STATUS_LABEL, STATUS_LABEL, type ContactStatusKey, type GuestStatusKey } from "@/lib/crm/core";
import type { GuestCounts } from "@/lib/crm/core";
import { cn } from "@/lib/utils";

/** Bandeau de sous-navigation d'une section (CRM, Événements). L'onglet actif suit l'adresse. */
export function SectionTabs({ items, label }: { items: { href: string; label: string; exact?: boolean }[]; label: string }) {
  const pathname = usePathname();
  const active = (i: { href: string; exact?: boolean }) => (i.exact ? pathname === i.href : pathname === i.href || pathname.startsWith(`${i.href}/`));
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto rounded-lg bg-muted/60 p-1">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={active(i) ? "page" : undefined}
          className={cn("shrink-0 rounded-md px-3 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:py-2.5", active(i) && "bg-card font-medium text-foreground shadow-sm")}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

/** Conteneur de page commun aux écrans du CRM et des événements. */
export function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className={cn("mx-auto space-y-6 p-4 md:p-8", wide ? "max-w-7xl" : "max-w-5xl")}>{children}</div>;
}

export function PageHeader({ icon, title, subtitle, actions }: { icon?: ReactNode; title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          {icon}
          {title}
        </h1>
        {subtitle && <div className="mt-1 text-sm text-muted-foreground">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

const CONTACT_STATUS_STYLE: Record<ContactStatusKey, string> = {
  NEW: "bg-muted text-muted-foreground",
  CONTACTED: "bg-chart-2/15 text-foreground",
  QUALIFIED: "bg-primary/15 text-primary",
  PROPOSAL: "bg-chart-3/15 text-foreground",
  NEGOTIATION: "bg-high/15 text-high",
  WON: "bg-ok/15 text-ok",
  LOST: "bg-urgent/10 text-urgent",
};
export const CONTACT_STATUS_DOT: Record<ContactStatusKey, string> = {
  NEW: "bg-muted-foreground/50",
  CONTACTED: "bg-chart-2",
  QUALIFIED: "bg-primary",
  PROPOSAL: "bg-chart-3",
  NEGOTIATION: "bg-high",
  WON: "bg-ok",
  LOST: "bg-urgent",
};

export function StatusBadge({ status, className }: { status: ContactStatusKey; className?: string }) {
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", CONTACT_STATUS_STYLE[status], className)}>{STATUS_LABEL[status]}</span>;
}

const GUEST_STYLE: Record<GuestStatusKey, string> = {
  TARGETED: "bg-muted text-muted-foreground",
  INVITED: "bg-chart-2/15 text-foreground",
  ACCEPTED: "bg-ok/15 text-ok",
  MAYBE: "bg-high/15 text-high",
  DECLINED: "bg-urgent/10 text-urgent",
  ATTENDED: "bg-primary/20 text-primary",
  NO_SHOW: "bg-urgent/10 text-urgent",
};
export function GuestBadge({ status, className }: { status: GuestStatusKey; className?: string }) {
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", GUEST_STYLE[status], className)}>{GUEST_STATUS_LABEL[status]}</span>;
}

/** Libellé + champ, relié pour les lecteurs d'écran. `hint` = aide sous le champ, `error` = message d'erreur du champ (id : `${htmlFor}-error`). */
export function Field({ label, htmlFor, hint, error, children, className }: { label: string; htmlFor: string; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="text-xs font-medium text-urgent">
          {error}
        </p>
      ) : (
        hint && <p className="text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

/** Chiffre clé : valeur en grand, libellé dessous. */
export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "ok" | "warn" | "bad" }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <p className={cn("text-2xl font-semibold tabular-nums", tone === "ok" && "text-ok", tone === "warn" && "text-high", tone === "bad" && "text-urgent")}>{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
      {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Barre d'entonnoir d'un événement : invités → confirmés → présents. */
export function FunnelBar({ counts }: { counts: GuestCounts }) {
  const total = Math.max(counts.total, 1);
  const seg: { key: string; n: number; cls: string; label: string }[] = [
    { key: "att", n: counts.attended, cls: "bg-primary", label: "présents" },
    { key: "acc", n: counts.accepted, cls: "bg-ok", label: "confirmés" },
    { key: "may", n: counts.maybe, cls: "bg-high", label: "peut-être" },
    { key: "inv", n: counts.invited, cls: "bg-chart-2", label: "sans réponse" },
    { key: "dec", n: counts.declined + counts.noShow, cls: "bg-urgent/70", label: "déclinés ou absents" },
    { key: "tar", n: counts.targeted, cls: "bg-muted-foreground/30", label: "à inviter" },
  ];
  return (
    <div
      className="flex h-2 overflow-hidden rounded-full bg-muted"
      role="img"
      aria-label={seg
        .filter((s) => s.n)
        .map((s) => `${s.n} ${s.label}`)
        .join(", ") || "Aucun invité"}
    >
      {seg.map((s) => s.n > 0 && <div key={s.key} className={s.cls} style={{ width: `${(s.n / total) * 100}%` }} title={`${s.n} ${s.label}`} />)}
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
