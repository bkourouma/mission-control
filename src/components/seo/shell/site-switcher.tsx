"use client";

import { useRouter, usePathname } from "next/navigation";
import { NativeSelect } from "@/components/ui/native-select";
import { switchSitePath } from "./nav-items";

export interface SwitcherSite {
  id: string;
  name: string;
  domain: string;
  archived: boolean;
}

/** Changer de site sans quitter la page courante (Search Console reste Search Console). */
export function SiteSwitcher({ sites, currentId }: { sites: SwitcherSite[]; currentId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <NativeSelect
      aria-label="Changer de site"
      value={currentId}
      onChange={(e) => {
        if (e.target.value !== currentId) router.push(switchSitePath(pathname, e.target.value));
      }}
      className="w-full truncate"
    >
      {sites.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name} ({s.domain}){s.archived ? " — archivé" : ""}
        </option>
      ))}
    </NativeSelect>
  );
}
