"use client";

import { Avatar as AvatarPrimitive } from "@base-ui/react/avatar";
import { cn } from "@/lib/utils";

const SIZES = { sm: "size-8 text-xs", md: "size-10 text-sm", lg: "size-14 text-lg" } as const;

/** « Awa Traoré » → « AT » ; une adresse e-mail donne sa première lettre. */
function initials(name: string): string {
  const words = name.split("@")[0].trim().split(/[\s._-]+/).filter(Boolean);
  const picked = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return picked.map((w) => Array.from(w)[0]).join("").toLocaleUpperCase("fr") || "?";
}

/** Photo ronde avec initiales en repli. */
export function Avatar({
  name,
  src,
  size = "md",
  decorative = false,
  className,
}: {
  name: string;
  src?: string | null;
  size?: keyof typeof SIZES;
  /** À activer quand le nom est déjà écrit à côté : l'avatar est alors ignoré par les lecteurs d'écran. */
  decorative?: boolean;
  className?: string;
}) {
  return (
    <AvatarPrimitive.Root
      data-slot="avatar"
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
      className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted font-medium text-foreground select-none", SIZES[size], className)}
    >
      {src && <AvatarPrimitive.Image src={src} alt="" className="size-full object-cover" />}
      <AvatarPrimitive.Fallback aria-hidden>{initials(name)}</AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  );
}
