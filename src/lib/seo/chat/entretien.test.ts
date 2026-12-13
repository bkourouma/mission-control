import { describe, expect, it, vi } from "vitest";
import { creerEntretienChat } from "./entretien";

const bilan = (messages = 0, appels = 0) => ({ messages, appels });

describe("creerEntretienChat (chatTick du worker)", () => {
  it("fait expirer puis reprend, et ne journalise que s'il y a eu un changement", async () => {
    const log = vi.fn();
    const expirer = vi.fn().mockResolvedValue(0);
    const reprendre = vi.fn().mockResolvedValue(bilan());
    const tick = creerEntretienChat({ expirer, reprendre, log });
    await tick();
    expect(expirer).toHaveBeenCalledTimes(1);
    expect(reprendre).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
    expirer.mockResolvedValue(2);
    reprendre.mockResolvedValue(bilan(1, 3));
    await tick();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toContain("2 confirmation(s) expirée(s), 1 réponse(s) et 3 appel(s)");
  });

  it("ne se chevauche pas : un passage lancé pendant qu'un autre court est ignoré, puis le suivant repart", async () => {
    let ouvrir!: () => void;
    const porte = new Promise<void>((r) => {
      ouvrir = r;
    });
    const expirer = vi.fn(async () => {
      await porte;
      return 0;
    });
    const reprendre = vi.fn().mockResolvedValue(bilan());
    const tick = creerEntretienChat({ expirer, reprendre, log: vi.fn() });
    const premier = tick();
    await tick();
    await tick();
    expect(expirer).toHaveBeenCalledTimes(1);
    ouvrir();
    await premier;
    expect(reprendre).toHaveBeenCalledTimes(1);
    await tick();
    expect(expirer).toHaveBeenCalledTimes(2);
  });

  it("ne lève jamais (erreur de l'une ou l'autre étape, journal en panne) et se libère après l'échec", async () => {
    const log = vi.fn();
    const expirer = vi.fn().mockRejectedValueOnce(new Error("base verrouillée")).mockResolvedValue(0);
    const reprendre = vi.fn().mockRejectedValueOnce("pas une erreur").mockResolvedValue(bilan());
    const tick = creerEntretienChat({ expirer, reprendre, log });
    await expect(tick()).resolves.toBeUndefined();
    expect(log.mock.calls[0]![0]).toContain("base verrouillée");
    await expect(tick()).resolves.toBeUndefined(); // l'étape « reprendre » échoue avec une valeur non-Error
    expect(log.mock.calls[1]![0]).toContain("erreur inconnue");
    log.mockImplementation(() => {
      throw new Error("journal en panne");
    });
    expirer.mockRejectedValue(new Error("encore"));
    await expect(tick()).resolves.toBeUndefined();
    expirer.mockResolvedValue(0);
    await tick();
    expect(reprendre).toHaveBeenCalled();
  });
});
