// @vitest-environment node
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { creerVerrou } from "../verrou";
import { archiverSousVerrou } from "./archivage-logic";

/** Même chemin que l'écran : `mutateAsync` de `useMutation` est le `mutate` d'un seul `MutationObserver` partagé par tous les appels. */
function ecran() {
  const refus = new Map<string, (e: Error) => void>();
  const appels: string[] = [];
  const observateur = new MutationObserver(new QueryClient(), {
    mutationFn: (id: string) =>
      new Promise<void>((_ok, ko) => {
        appels.push(id);
        refus.set(id, ko);
      }),
  });
  observateur.subscribe(() => {});
  const verrou = creerVerrou();
  const echecs: string[] = [];
  const surSucces = vi.fn();
  const surDejaEnCours = vi.fn();
  const archiver = (id: string) =>
    archiverSousVerrou(id, { verrou, envoyer: () => observateur.mutate(id), surSucces, surEchec: (e) => echecs.push(`${id}: ${(e as Error).message}`), surDejaEnCours });
  return { archiver, appels, echecs, verrou, surSucces, surDejaEnCours, echouer: (id: string) => refus.get(id)?.(new Error("refus")) };
}

describe("archiverSousVerrou", () => {
  it("deux archivages simultanés qui échouent : chacun est signalé et chaque verrou est rendu", async () => {
    const e = ecran();
    const a = e.archiver("a");
    const b = e.archiver("b");
    await vi.waitFor(() => expect(e.appels).toEqual(["a", "b"]));
    e.echouer("a");
    e.echouer("b");
    await Promise.all([a, b]);
    expect(e.echecs).toEqual(["a: refus", "b: refus"]);
    expect(e.surSucces).not.toHaveBeenCalled();
    expect(e.verrou.prendre("a")).toBe(true);
    expect(e.verrou.prendre("b")).toBe(true);
  });

  it("un double clic sur la même conversation n'envoie qu'une demande, et le dit", async () => {
    const e = ecran();
    const premier = e.archiver("a");
    await expect(e.archiver("a")).resolves.toBe(false);
    expect(e.surDejaEnCours).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(e.appels).toEqual(["a"]));
    e.echouer("a");
    await premier;
    expect(e.appels).toEqual(["a"]);
  });

  it("une exception avant l'envoi rend aussi le verrou", async () => {
    const verrou = creerVerrou();
    const surEchec = vi.fn();
    const envoyer = () => {
      throw new Error("avant l'envoi");
    };
    await archiverSousVerrou("a", { verrou, envoyer, surSucces: vi.fn(), surEchec, surDejaEnCours: vi.fn() });
    expect(surEchec).toHaveBeenCalledTimes(1);
    expect(verrou.prendre("a")).toBe(true);
  });
});
