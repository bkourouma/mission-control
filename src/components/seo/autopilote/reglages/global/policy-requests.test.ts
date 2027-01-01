// @vitest-environment node
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GlobalPolicyResponse } from "../types";
import { ConfirmDialog } from "./confirm-dialog";
import { RESPONSE } from "./fixtures";
import { ACTION_NAMES, type ImmediateAction } from "./logic";
import { buttonState, createPolicyRequests, policyRequests, type PolicyRequest } from "./policy-requests";
import { POLICY_QUERY_KEY, ReglagesContent, ServerChangedNotice, StaleNotice, showResponse } from "./reglages-screen";

vi.mock("@/components/ui/dialog", () => {
  const Boite = ({ children }: { children?: unknown }) => children;
  return { Dialog: Boite, DialogContent: Boite, DialogDescription: Boite, DialogFooter: Boite, DialogHeader: Boite, DialogTitle: Boite };
});

/** Réponse du serveur, avec l'état qu'il en déduit. */
const reponse = (enabled: boolean, mergeEnabled: boolean): GlobalPolicyResponse => ({
  ...RESPONSE,
  policy: { ...RESPONSE.policy, enabled, mergeEnabled },
  state: enabled ? "ACTIVE" : "OFF_POLICY",
  mergeState: !enabled ? "OFF_GENERAL" : mergeEnabled ? "ACTIVE" : "OFF_POLICY",
});

/** L'écran sans DOM : même cache et mêmes fonctions que `ReglagesScreen`, réponses retenues jusqu'à ce que le test les donne. */
async function ecran(requests = createPolicyRequests()) {
  const serveur = { enabled: true, mergeEnabled: true, enPanne: false };
  const client = new QueryClient();
  const lire = vi.fn(async () => {
    if (serveur.enPanne) throw new Error("lecture impossible");
    return reponse(serveur.enabled, serveur.mergeEnabled);
  });
  const ouvrir = () => {
    const observateur = new QueryObserver<GlobalPolicyResponse>(client, { queryKey: POLICY_QUERY_KEY, queryFn: lire, retry: false, staleTime: 0 });
    const quitter = observateur.subscribe(() => {});
    return { observateur, quitter };
  };
  let page = ouvrir();
  await vi.waitFor(() => expect(page.observateur.getCurrentResult().data).toBeDefined());
  lire.mockClear();
  const envois: { demande: PolicyRequest; repondre: (r: GlobalPolicyResponse) => void; echouer: () => void }[] = [];
  const envoyer = (demande: PolicyRequest) =>
    requests.send(
      demande,
      () => new Promise<GlobalPolicyResponse>((ok, ko) => envois.push({ demande, repondre: ok, echouer: () => ko(new Error("refus")) })),
      { apply: (r, croisee) => showResponse(client, r, croisee), reread: () => void client.invalidateQueries({ queryKey: POLICY_QUERY_KEY, exact: true }) },
    );
  return {
    serveur,
    lire,
    envois,
    envoyer,
    bouton: (a: ImmediateAction) => buttonState(requests.pending(), a),
    quitterEtRevenir: async () => {
      page.quitter();
      page = ouvrir();
      await vi.waitFor(() => expect(page.observateur.getCurrentResult().isFetching).toBe(false));
    },
    affiche: () => page.observateur.getCurrentResult().data,
    enErreur: () => page.observateur.getCurrentResult().isError,
  };
}
const LIBRE = { busy: false, blocked: false };
const demandes = (e: { envois: { demande: PolicyRequest }[] }) => e.envois.map((x) => x.demande);

describe("« Tout couper » n'est jamais retardé", () => {
  it.each(["suspendMerge", "resumeMerge", "relight", "save"] as const)("%s sans réponse : il reste cliquable et envoie une seule requête", async (autre) => {
    const e = await ecran();
    void e.envoyer(autre);
    expect(e.bouton("cut")).toEqual(LIBRE);
    void e.envoyer("cut");
    await expect(e.envoyer("cut")).resolves.toBe(false); // double clic
    expect(demandes(e)).toEqual([autre, "cut"]);
    expect(e.bouton("cut")).toEqual({ busy: true, blocked: false });
  });
  it("double clic : une seule requête, puis le bouton se libère, même après un échec", async () => {
    const e = await ecran();
    const premier = e.envoyer("cut");
    await expect(e.envoyer("cut")).resolves.toBe(false);
    expect(demandes(e)).toEqual(["cut"]);
    e.envois[0].echouer();
    await premier;
    expect(e.bouton("cut")).toEqual(LIBRE);
    void e.envoyer("cut");
    expect(demandes(e)).toEqual(["cut", "cut"]);
  });
});

describe("les autres actions immédiates restent exclusives", () => {
  it.each([
    ["cut", ["suspendMerge", "resumeMerge", "relight"]],
    ["suspendMerge", ["resumeMerge", "relight"]],
    ["relight", ["suspendMerge", "resumeMerge"]],
  ] as [ImmediateAction, ImmediateAction[]][])("%s en attente", async (enCours, autres) => {
    const e = await ecran();
    void e.envoyer(enCours);
    for (const autre of autres) {
      expect(e.bouton(autre)).toEqual({ busy: false, blocked: true });
      await expect(e.envoyer(autre)).resolves.toBe(false);
    }
    expect(demandes(e)).toEqual([enCours]);
  });
  it("l'enregistrement du formulaire ne les bloque pas et n'est pas bloqué", async () => {
    const e = await ecran();
    void e.envoyer("save");
    expect(e.bouton("suspendMerge")).toEqual(LIBRE);
    void e.envoyer("suspendMerge");
    expect(demandes(e)).toEqual(["save", "suspendMerge"]);
  });
});

describe("état affiché : relu depuis le serveur", () => {
  it.each([[[0, 1]], [[1, 0]]])("suspension et coupure croisées, réponses dans l'ordre %j : l'état final est celui du serveur", async (ordre) => {
    const e = await ecran();
    const envois = [e.envoyer("suspendMerge"), e.envoyer("cut")];
    // Chaque réponse ignore l'effet de l'autre : aucune des deux ne décrit l'état réel.
    const reponses = [reponse(true, false), reponse(false, true)];
    Object.assign(e.serveur, { enabled: false, mergeEnabled: false });
    for (const i of ordre) {
      e.envois[i].repondre(reponses[i]);
      await envois[i];
    }
    await vi.waitFor(() => expect(e.affiche()).toEqual(reponse(false, false)));
    expect(e.lire).toHaveBeenCalledTimes(2);
  });
  it("demande seule : sa réponse s'affiche tout de suite, puis l'état est relu", async () => {
    const e = await ecran();
    const envoi = e.envoyer("suspendMerge");
    e.serveur.mergeEnabled = false;
    e.envois[0].repondre(reponse(true, false));
    await envoi;
    expect(e.affiche()).toEqual(reponse(true, false));
    expect(e.lire).toHaveBeenCalledTimes(1);
  });
  it("erreur : l'état est relu aussi (la demande a pu être prise en compte avant la coupure du réseau)", async () => {
    const e = await ecran();
    const envoi = e.envoyer("cut");
    e.serveur.enabled = false;
    e.envois[0].echouer();
    await envoi;
    await vi.waitFor(() => expect(e.affiche()?.state).toBe("OFF_POLICY"));
  });
});

describe("relecture en échec : une coupure réussie reste affichée", () => {
  it("enregistrement retenu, coupure réussie : « coupé », même quand l'ancienne réponse « actif » arrive ensuite", async () => {
    const e = await ecran();
    const enregistrement = e.envoyer("save");
    const coupure = e.envoyer("cut");
    Object.assign(e.serveur, { enabled: false, enPanne: true });
    e.envois[1].repondre(reponse(false, true));
    await coupure;
    await vi.waitFor(() => expect(e.enErreur()).toBe(true));
    expect(e.affiche()).toMatchObject({ state: "OFF_POLICY", mergeState: "OFF_GENERAL", policy: { enabled: false } });
    e.envois[0].repondre(reponse(true, true));
    await enregistrement;
    await vi.waitFor(() => expect(e.lire).toHaveBeenCalledTimes(2));
    expect(e.affiche()?.state).toBe("OFF_POLICY");
    // Seule une relecture réussie la remplace.
    Object.assign(e.serveur, { enabled: true, enPanne: false });
    await e.quitterEtRevenir();
    expect(e.affiche()?.state).toBe("ACTIVE");
  });
  it("« Reprendre » retenu, écran quitté puis rouvert, coupure : l'ancienne réponse ne réaffiche pas « actif »", async () => {
    const e = await ecran(policyRequests); // l'instance de l'écran
    const reprise = e.envoyer("resumeMerge");
    await e.quitterEtRevenir();
    expect(e.bouton("resumeMerge").busy).toBe(true);
    expect(e.bouton("cut")).toEqual(LIBRE);
    const coupure = e.envoyer("cut");
    Object.assign(e.serveur, { enabled: false, enPanne: true });
    e.envois[1].repondre(reponse(false, true));
    await coupure;
    e.envois[0].repondre(reponse(true, true));
    await reprise;
    await vi.waitFor(() => expect(e.enErreur()).toBe(true));
    expect(e.affiche()?.state).toBe("OFF_POLICY");
    expect(policyRequests.pending().size).toBe(0);
  });
  it("une lecture commencée avant la coupure n'écrase pas son résultat", async () => {
    const e = await ecran();
    const coupure = e.envoyer("cut");
    let finir: (r: GlobalPolicyResponse) => void = () => {};
    e.lire.mockImplementationOnce(() => new Promise<GlobalPolicyResponse>((ok) => (finir = ok)));
    const suspension = e.envoyer("save");
    e.envois[1].echouer();
    await suspension; // sa relecture est en vol
    Object.assign(e.serveur, { enabled: false, enPanne: true });
    e.envois[0].repondre(reponse(false, true));
    await coupure;
    finir(reponse(true, true));
    await vi.waitFor(() => expect(e.enErreur()).toBe(true));
    expect(e.affiche()?.state).toBe("OFF_POLICY");
  });
});

describe("à l'écran", () => {
  const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/&#x27;/g, "'");
  const contenu = () =>
    html(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(ReglagesContent, { data: reponse(true, true), onData: () => {}, onReread: () => {} })));
  it("un écran rouvert montre la demande encore en attente ; « Tout couper » reste actif", async () => {
    let finir = () => {};
    const envoi = policyRequests.send("suspendMerge", () => new Promise<void>((ok) => (finir = ok)), { apply: () => {}, reread: () => {} });
    const bouton = (h: string, libelle: string) => (h.match(/<button[^>]*>.*?<\/button>/g) ?? []).find((b) => b.includes(libelle)) ?? "";
    const rouvert = contenu();
    expect(bouton(rouvert, "Suspendre toutes les fusions")).toContain('aria-busy="true"');
    expect(bouton(rouvert, "Tout couper")).not.toMatch(/aria-busy| disabled=/);
    finir();
    await envoi;
    expect(bouton(contenu(), "Suspendre toutes les fusions")).not.toMatch(/aria-busy| disabled=/);
  });
  it("l'échec annoncé hors de la boîte porte le nom du bouton, pas « Oui, … »", () => {
    const page = contenu();
    for (const action of ["cut", "suspendMerge"] as const) expect(page).toContain(ACTION_NAMES[action]);
    for (const nom of Object.values(ACTION_NAMES)) expect(nom).not.toMatch(/^Oui/);
  });
  it("échec d'une action : jamais « rien n'a été modifié », que l'écran ne peut pas savoir", () => {
    const h = html(createElement(ConfirmDialog, { action: "cut", busy: false, error: "Erreur 500.", onConfirm: () => {}, onCancel: () => {} }));
    expect(h).toContain("Erreur 500. L'action n'a pas été confirmée : vérifiez l'état affiché avant de réessayer.");
    expect(h).not.toContain("Rien n'a été modifié");
  });
  it("mentions : état peut-être dépassé, réglages changés sur le serveur", () => {
    expect(html(createElement(StaleNotice, { retrying: false, onRetry: () => {} }))).toContain("L'état affiché est peut-être dépassé");
    const h = html(createElement(ServerChangedNotice, { disabled: false, onReload: () => {} }));
    expect(h).toContain("Les réglages ont changé sur le serveur depuis l'ouverture de cette page");
    expect(h).toContain("Recharger les réglages");
  });
});
