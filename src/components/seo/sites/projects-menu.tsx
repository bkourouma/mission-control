"use client";

import { Ellipsis, FolderCog, ListChecks } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** Actions secondaires de la page Projets : écrans voisins, rangés pour laisser « Nouveau site » seul en évidence. */
export function ProjectsMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" />}>
        <Ellipsis aria-hidden />
        Plus
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem className="pointer-coarse:min-h-11" render={<Link href="/seo/operations" />}>
          <ListChecks aria-hidden />
          Opérations SEO
        </DropdownMenuItem>
        <DropdownMenuItem className="pointer-coarse:min-h-11" render={<Link href="/seo/dossiers" />}>
          <FolderCog aria-hidden />
          Gérer les dossiers
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
