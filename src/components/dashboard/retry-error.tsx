"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ErrorState } from "@/components/ui/error-state";

/** Échec de lecture des données de l'accueil : « Réessayer » redemande la page au serveur. */
export function RetryError() {
  const router = useRouter();
  const [retrying, start] = useTransition();
  return <ErrorState onRetry={() => start(() => router.refresh())} retrying={retrying} />;
}
