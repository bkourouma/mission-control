import { describe, expect, it } from "vitest";
import { githubApiBase } from "./github-api-base";

const env = (v?: string, nodeEnv?: string) => ({ GITHUB_API_URL: v, NODE_ENV: nodeEnv }) as unknown as NodeJS.ProcessEnv;

describe("githubApiBase", () => {
  it("renvoie l'API publique par défaut", () => {
    expect(githubApiBase(env())).toBe("https://api.github.com");
    expect(githubApiBase(env(""))).toBe("https://api.github.com");
  });
  it("accepte la boucle locale, sans slash final", () => {
    expect(githubApiBase(env("http://127.0.0.1:4100"))).toBe("http://127.0.0.1:4100");
    expect(githubApiBase(env("http://127.0.0.1:4100/"))).toBe("http://127.0.0.1:4100");
    expect(githubApiBase(env("http://[::1]:4100"))).toBe("http://[::1]:4100");
  });
  it("refuse localhost (résolution de noms locale) : seule la boucle littérale 127.0.0.1 / [::1] est acceptée", () => {
    for (const nodeEnv of ["development", "test", undefined]) {
      expect(githubApiBase(env("http://localhost:4100", nodeEnv))).toBe("https://api.github.com");
      expect(githubApiBase(env("http://LOCALHOST:4100/", nodeEnv))).toBe("https://api.github.com");
      expect(githubApiBase(env("http://localhost.:4100", nodeEnv))).toBe("https://api.github.com");
    }
  });
  it("refuse un hôte distant ou trompeur", () => {
    expect(githubApiBase(env("https://evil.example.com"))).toBe("https://api.github.com");
    expect(githubApiBase(env("http://127.0.0.1.evil.com"))).toBe("https://api.github.com");
    expect(githubApiBase(env("http://user:pw@127.0.0.1:1"))).toBe("https://api.github.com");
    expect(githubApiBase(env("ftp://127.0.0.1"))).toBe("https://api.github.com");
  });
  it("retombe sur l'API publique si l'URL est invalide", () => {
    expect(githubApiBase(env("pas une url"))).toBe("https://api.github.com");
  });
  it("ignore complètement GITHUB_API_URL en production (jamais le vrai jeton vers un port local)", () => {
    expect(githubApiBase(env("http://127.0.0.1:4100", "production"))).toBe("https://api.github.com");
    expect(githubApiBase(env("http://localhost:4100", "production"))).toBe("https://api.github.com");
    expect(githubApiBase(env("http://[::1]:4100", "production"))).toBe("https://api.github.com");
    expect(githubApiBase(env("", "production"))).toBe("https://api.github.com");
  });
  it("accepte la boucle locale en développement et en test (faux GitHub des e2e sous next dev)", () => {
    expect(githubApiBase(env("http://127.0.0.1:4103", "development"))).toBe("http://127.0.0.1:4103");
    expect(githubApiBase(env("http://127.0.0.1:4103/", "test"))).toBe("http://127.0.0.1:4103");
    expect(githubApiBase(env("http://[::1]:4103", "development"))).toBe("http://[::1]:4103");
  });
  it("refuse toujours les hôtes pièges, quel que soit l'environnement", () => {
    for (const nodeEnv of ["development", "test", "production", undefined]) {
      expect(githubApiBase(env("https://evil.example.com", nodeEnv))).toBe("https://api.github.com");
      expect(githubApiBase(env("http://127.0.0.1.evil.com", nodeEnv))).toBe("https://api.github.com");
      expect(githubApiBase(env("http://localhost.evil.com:4100", nodeEnv))).toBe("https://api.github.com");
      expect(githubApiBase(env("http://user:pw@127.0.0.1:1", nodeEnv))).toBe("https://api.github.com");
      expect(githubApiBase(env("http://evil.com@127.0.0.1:1", nodeEnv))).toBe("https://api.github.com");
      expect(githubApiBase(env("ftp://127.0.0.1", nodeEnv))).toBe("https://api.github.com");
      expect(githubApiBase(env("file:///etc/passwd", nodeEnv))).toBe("https://api.github.com");
    }
  });
});
