import { describe, expect, it } from "vitest";
import { CHAT_LIMITS } from "./types";
import { bornerResultat, estCleSecrete, masquerTexte, normaliserCle, lireEntreesStockees, MARQUE_TRONQUE, masquerValeur, messageSur, serialiserEntrees, texteDuResultat } from "./masquage";

// Chaînes FABRIQUÉES pour les tests : aucun vrai secret. Le jeton a la forme reconnue (« ghp_ » + 36 caractères alphanumériques).
const JETON = "ghp_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const MOT_DE_PASSE = "motdepasse-fabrique-42";

describe("masquerValeur", () => {
  it("masque un secret reconnu dans une chaîne et signale la modification", () => {
    const r = masquerValeur(`pousser avec ${JETON} maintenant`);
    expect(r.modifie).toBe(true);
    expect(r.valeur).not.toContain(JETON);
    expect(r.valeur).toContain("[masqué]");
  });

  it("laisse une valeur inoffensive inchangée et ne signale rien", () => {
    const entree = { nom: "Alice", nombre: 3, actif: true, rien: null, liste: ["a", "b"] };
    const r = masquerValeur(entree);
    expect(r.modifie).toBe(false);
    expect(r.valeur).toEqual(entree);
  });

  it("masque récursivement dans les objets imbriqués", () => {
    const r = masquerValeur({ niveau1: { niveau2: { texte: `clé ${JETON}` } } });
    expect(r.modifie).toBe(true);
    expect(JSON.stringify(r.valeur)).not.toContain(JETON);
  });

  it("masque dans les tableaux, y compris imbriqués", () => {
    const r = masquerValeur(["ok", [`x ${JETON}`]]);
    expect(r.modifie).toBe(true);
    expect(JSON.stringify(r.valeur)).not.toContain(JETON);
    expect(JSON.stringify(r.valeur)).toContain("ok");
  });

  it("remplace par « [masqué] » la valeur sous une clé secrète, quel que soit son contenu", () => {
    const r = masquerValeur({
      password: MOT_DE_PASSE,
      apiKey: "cle-fabriquee-123",
      motDePasse: MOT_DE_PASSE,
      token: "jeton-fabrique-456",
      authorization: "Basic-fabrique-789",
      nom: "visible",
    });
    expect(r.modifie).toBe(true);
    expect(r.valeur).toEqual({
      password: "[masqué]",
      apiKey: "[masqué]",
      motDePasse: "[masqué]",
      token: "[masqué]",
      authorization: "[masqué]",
      nom: "visible",
    });
  });

  it("ne marque pas une clé secrète dont la valeur est vide", () => {
    const r = masquerValeur({ password: "" });
    expect(r.modifie).toBe(false);
    expect(r.valeur).toEqual({ password: "" });
  });

  it("borne la profondeur : une structure trop profonde est remplacée, sans son contenu", () => {
    let v: unknown = "feuille-fabriquee";
    for (let i = 0; i < 15; i++) v = { suite: v };
    const texte = JSON.stringify(masquerValeur(v).valeur);
    expect(texte).toContain("[trop profond]");
    expect(texte).not.toContain("feuille-fabriquee");
  });
});

describe("serialiserEntrees", () => {
  it("sérialise des entrées saines telles quelles", () => {
    const r = serialiserEntrees({ siteId: "s1", n: 2 });
    expect(r).toEqual({ ok: true, json: '{"siteId":"s1","n":2}' });
  });

  it("traite undefined comme un objet vide", () => {
    expect(serialiserEntrees(undefined)).toEqual({ ok: true, json: "{}" });
  });

  it("refuse un appel dont le texte contient un secret, sans l'écrire en clair", () => {
    const r = serialiserEntrees({ commande: `git push ${JETON}` });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("ENTREE_SECRETE");
    expect(r.json).not.toContain(JETON);
    expect(r.json).toContain("[masqué]");
  });

  it("refuse un appel dont une clé secrète porte une valeur", () => {
    const r = serialiserEntrees({ password: MOT_DE_PASSE });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("ENTREE_SECRETE");
    expect(r.json).not.toContain(MOT_DE_PASSE);
  });

  it("refuse des entrées trop grandes, sans les stocker", () => {
    const r = serialiserEntrees({ texte: "a".repeat(CHAT_LIMITS.toolInputMaxChars) });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("ENTREE_TROP_GRANDE");
    expect(r.json).toBe("{}");
  });

  it("refuse une structure circulaire sans lever d'exception", () => {
    const circulaire: Record<string, unknown> = { nom: "boucle" };
    circulaire.soi = circulaire;
    let r: ReturnType<typeof serialiserEntrees> | undefined;
    expect(() => {
      r = serialiserEntrees(circulaire);
    }).not.toThrow();
    expect(r?.ok).toBe(false);
    if (r?.ok === false) {
      expect(r.code).toBe("ENTREES_INVALIDES");
      expect(r.json).toBe("{}");
    }
  });

  it("refuse une valeur BigInt sans lever d'exception", () => {
    const r = serialiserEntrees({ grand: BigInt(10) });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("ENTREES_INVALIDES");
    expect(r.json).toBe("{}");
  });
});

describe("lireEntreesStockees", () => {
  it("relit un JSON valide", () => {
    expect(lireEntreesStockees('{"a":1}')).toEqual({ a: 1 });
  });

  it("renvoie un objet vide pour un JSON invalide", () => {
    expect(lireEntreesStockees("pas du json {")).toEqual({});
  });
});

describe("texteDuResultat", () => {
  it("rend une chaîne telle quelle", () => {
    expect(texteDuResultat("bonjour")).toBe("bonjour");
  });

  it("rend un objet en JSON compact", () => {
    expect(texteDuResultat({ a: [1, 2] })).toBe('{"a":[1,2]}');
  });

  it("donne un texte vide pour undefined, et un message neutre pour une valeur non sérialisable", () => {
    expect(texteDuResultat(undefined)).toBe("");
    const circulaire: Record<string, unknown> = {};
    circulaire.soi = circulaire;
    expect(texteDuResultat(circulaire)).toBe("[résultat non sérialisable]");
  });
});

describe("bornerResultat", () => {
  it("rend un résultat court, masqué, sans marque", () => {
    expect(bornerResultat("resultat simple")).toBe("resultat simple");
    expect(bornerResultat(`avec ${JETON}`)).not.toContain(JETON);
  });

  it("masque AVANT de borner : une coupe ne laisse jamais un secret à moitié visible", () => {
    // Sans masquage préalable, la coupe à 40 caractères laisserait « ghp_a1B2c3D4 » en clair.
    const texte = `${"a".repeat(30)} ${JETON}`;
    const r = bornerResultat(texte, 40);
    expect(r).not.toContain(JETON.slice(0, 10));
    expect(r).not.toContain("ghp_");
    expect(r.length).toBeLessThanOrEqual(40);
  });

  it("coupe un résultat trop long avec la marque de troncature, dans la limite demandée", () => {
    const r = bornerResultat("x".repeat(500), 100);
    expect(r.endsWith(MARQUE_TRONQUE)).toBe(true);
    expect(r.length).toBeLessThanOrEqual(100);
  });

  it("respecte la limite par défaut des résultats d'outils", () => {
    const r = bornerResultat("y".repeat(CHAT_LIMITS.toolResultMaxChars * 2));
    expect(r.length).toBeLessThanOrEqual(CHAT_LIMITS.toolResultMaxChars);
    expect(r.endsWith(MARQUE_TRONQUE)).toBe(true);
  });
});

describe("messageSur", () => {
  it("met le message sur une ligne, sans espaces superflus", () => {
    expect(messageSur("  Erreur\n  de   connexion  ")).toBe("Erreur de connexion");
  });

  it("masque un secret présent dans le message", () => {
    const r = messageSur(`échec avec ${JETON}`);
    expect(r).not.toContain(JETON);
    expect(r).toContain("[masqué]");
  });

  it("borne le message à la longueur maximale, avec une ellipse", () => {
    const r = messageSur("m".repeat(1000));
    expect(r.length).toBe(CHAT_LIMITS.errorMessageMaxChars);
    expect(r.endsWith("…")).toBe(true);
    expect(messageSur("m".repeat(20), 10)).toBe("mmmmmmmmm…");
  });
});

describe("masquage par nom de clé et cas limites", () => {
  it("masque une valeur non textuelle sous une clé secrète, mais pas un booléen ni maxTokens", () => {
    const r = masquerValeur({ password: 123456, token: { valeur: "abc" }, hasPassword: true, maxTokens: "1200", inputTokens: 5 });
    expect(r.modifie).toBe(true);
    expect(r.valeur).toEqual({ password: "[masqué]", token: "[masqué]", hasPassword: true, maxTokens: "1200", inputTokens: 5 });
    expect(masquerValeur({ maxTokens: "1200" }).modifie).toBe(false);
  });

  it("bornerResultat masque aussi par nom de clé (objet et texte JSON)", () => {
    expect(bornerResultat({ apiKey: "cle-fabriquee-123", ok: 1 })).not.toContain("cle-fabriquee-123");
    expect(bornerResultat('{"password":"motdepasse-fabrique-42"}')).not.toContain("motdepasse-fabrique-42");
    expect(bornerResultat("simple texte")).toBe("simple texte");
  });

  it("une structure trop profonde est ENTREES_INVALIDES, pas ENTREE_SECRETE", () => {
    let v: unknown = "x";
    for (let i = 0; i < 20; i += 1) v = { a: v };
    const r = serialiserEntrees(v);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("ENTREES_INVALIDES");
  });

  it("bornerResultat ne dépasse jamais max, même sous la longueur de la marque", () => {
    expect(bornerResultat("a".repeat(100), 5).length).toBeLessThanOrEqual(5);
    expect(bornerResultat("a".repeat(100), 40).length).toBeLessThanOrEqual(40);
  });

  it("une clé __proto__ reste une propriété ordinaire", () => {
    const r = masquerValeur(JSON.parse('{"__proto__":{"x":1},"y":2}'));
    expect(Object.keys(r.valeur as object)).toEqual(["__proto__", "y"]);
  });
});

// ── D2 : noms de clés normalisés ──────────────────────────────

describe("noms de clés secrets (normalisés)", () => {
  const SECRETES = [
    "x-api-key", "api-key", "API_KEY", "pwd", "passphrase", "mdp", "bearer", "cookie", "Set-Cookie", "auth", "jeton", "cle_api", "clé", "Clé API",
    "accessKey", "access_key", "mot de passe", "Mot_De_Passe", "motDePasse", "session", "sessionId", "authorization", "refreshToken", "access_token", "token",
    "client_secret", "private-key",
  ];
  it.each(SECRETES)("« %s » est une clé secrète : sa valeur est masquée", (cle) => {
    expect(estCleSecrete(cle)).toBe(true);
    const r = masquerValeur({ [cle]: "valeur-fabriquee-123" });
    expect(r.modifie).toBe(true);
    expect(JSON.stringify(r.valeur)).not.toContain("valeur-fabriquee-123");
  });

  it("normalise accents, casse et séparateurs", () => {
    expect(normaliserCle("Clé_API-Test X.y")).toBe("cleapitestxy");
  });

  it("masque la valeur d'une paire nom/valeur quand le nom est secret", () => {
    for (const nomCle of ["name", "nom", "key", "cle"]) {
      const r = masquerValeur({ [nomCle]: "password", value: "valeur-fabriquee-123" });
      expect(r.modifie).toBe(true);
      expect(JSON.stringify(r.valeur)).not.toContain("valeur-fabriquee-123");
      // « cle » et « key » sont eux-mêmes des noms de secret (leur valeur est masquée) ; les autres noms restent lisibles.
      if (nomCle !== "cle" && nomCle !== "key") expect((r.valeur as Record<string, unknown>)[nomCle]).toBe("password");
    }
    expect(masquerValeur({ name: "password", valeur: 123456 }).modifie).toBe(true);
    // Un nom anodin ne masque rien.
    expect(masquerValeur({ name: "titre", value: "bonjour" })).toEqual({ valeur: { name: "titre", value: "bonjour" }, modifie: false, tropProfond: false });
  });

  it("une valeur secrète dans une liste de paires est masquée", () => {
    const r = masquerValeur({ headers: [{ name: "Authorization", value: "abcdef-fabrique" }, { name: "Accept", value: "json" }] });
    expect(JSON.stringify(r.valeur)).not.toContain("abcdef-fabrique");
    expect(JSON.stringify(r.valeur)).toContain('"json"');
  });

  it("remplace un NOM de clé qui est lui-même un jeton, y compris dans le résultat du chemin « entrées invalides »", () => {
    const r = masquerValeur({ [JETON]: 1, normal: 2 });
    expect(r.modifie).toBe(true);
    expect(JSON.stringify(r.valeur)).not.toContain(JETON);
    expect(Object.keys(r.valeur as object)).toContain("normal");
    const s = serialiserEntrees({ [JETON]: 1 });
    expect(s.ok).toBe(false);
    expect(s.json).not.toContain(JETON);
  });
});

// ── D6 : compteurs de jetons, pas des secrets ─────────────────

describe("compteurs de jetons : faux positifs écartés", () => {
  it.each(["tokenCount", "token_limit", "inputTokens", "outputTokens", "maxTokens", "tokens_used", "max_tokens", "jetons_utilises"])("« %s » n'est pas une clé secrète", (cle) => {
    expect(estCleSecrete(cle)).toBe(false);
    const r = masquerValeur({ [cle]: 1200 });
    expect(r).toEqual({ valeur: { [cle]: 1200 }, modifie: false, tropProfond: false });
  });

  it("une clé « tokens » ou « token » portant une chaîne de type jeton reste masquée par les motifs de valeur", () => {
    expect(JSON.stringify(masquerValeur({ tokens: JETON }).valeur)).not.toContain(JETON);
    expect(JSON.stringify(masquerValeur({ tokens: ["a", JETON] }).valeur)).not.toContain(JETON);
    expect(masquerValeur({ token: "valeur-fabriquee-123" }).modifie).toBe(true);
  });
});

// ── D3 : motifs de valeur ─────────────────────────────────────

describe("motifs de valeur (secret dans un champ au nom anodin)", () => {
  // Toutes ces chaînes sont FABRIQUÉES (aucun vrai secret).
  const HEX64 = "0123456789abcdef".repeat(4);
  const FABRIQUES: Record<string, string> = {
    openrouter: `sk-or-v1-${HEX64}`,
    "openai projet": "sk-proj-Ab12Cd34Ef56Gh78Ij90Kl12Mn34",
    anthropic: "sk-ant-api03-Ab12Cd34Ef56Gh78Ij90",
    jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlRmFicmlxdWU",
    google: "AIza" + "Sy" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7",
    slack: "xoxb-1234567890-abcdefghijkl",
    "stripe live": "sk_live_Ab12Cd34Ef56Gh78",
    "stripe restreinte": "rk_live_Ab12Cd34Ef56Gh78",
    "github gho": "gho_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8",
    "github pat": "github_pat_11ABCDEFG0abcdefghijkl_mnopqrstuvwx",
    aws: "AKIAABCDEFGHIJKLMNOP",
  };

  it.each(Object.entries(FABRIQUES))("masque la forme %s dans un texte libre", (_nom, secret) => {
    const sortie = masquerTexte(`voici ${secret} à utiliser`);
    expect(sortie).not.toContain(secret);
    expect(sortie).toContain("[masqué]");
  });

  it("masque la forme NOM_KEY=valeur, NOM_TOKEN=valeur, NOM_SECRET=valeur en gardant le nom", () => {
    for (const nom of ["OPENROUTER_API_KEY", "MA_KEY", "SERVICE_TOKEN", "APP_SECRET"]) {
      const sortie = masquerTexte(`${nom}=valeurfabriquee123 suite`);
      expect(sortie).not.toContain("valeurfabriquee123");
      expect(sortie).toContain(nom);
    }
    expect(masquerTexte("clé=ordinaire et KEY_SIZE=10")).toBe("clé=ordinaire et KEY_SIZE=10");
  });

  it.each(Object.entries(FABRIQUES))("sonde : %s dans un champ anodin, imbriqué et dans un tableau", (_nom, secret) => {
    for (const entrees of [{ note: secret }, { a: { b: { commentaire: secret } } }, { liste: ["rien", secret] }, { liste: [{ x: [secret] }] }]) {
      const r = serialiserEntrees(entrees);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe("ENTREE_SECRETE");
        expect(r.json).not.toContain(secret);
      }
      expect(JSON.stringify(masquerValeur(entrees).valeur)).not.toContain(secret);
      expect(bornerResultat(entrees)).not.toContain(secret);
    }
  });

  it("messageSur et bornerResultat masquent aussi ces motifs", () => {
    expect(messageSur(`échec avec sk-or-v1-${"ab".repeat(32)}`)).not.toContain("sk-or-v1-ab");
    expect(bornerResultat(`sk-or-v1-${"ab".repeat(32)}`)).toBe("[masqué]");
  });

  it("ne touche pas aux textes ordinaires", () => {
    const texte = "Audit des tâches risk-management et desk-lamp, page /sk-1, jeton de session expiré";
    expect(masquerTexte(texte)).toBe(texte);
  });
});

// ── Lot 6 : reliquats du lot 0 (M1, M2, M3) ───────────────────

describe("M1 : motif sk- resserré", () => {
  const HEX64 = "ab12cd34".repeat(8);
  const SLUGS = ["sk-chaussures-de-sport-enfant-ivoire", "/boutique/sk-chaussures-de-sport-enfant-ivoire/", "dossier sk-lunettes-de-soleil-pour-enfants-2026", "/pages/sk-chaussures-de-sport-enfant-ivoire-pointure-38-noir-mat-edition-limitee"];
  it.each(SLUGS)("un slug « %s » n'est pas masqué", (slug) => {
    expect(masquerTexte(slug)).toBe(slug);
    expect(serialiserEntrees({ chemin: slug }).ok).toBe(true);
    expect(bornerResultat({ page: slug })).toContain("sk-");
  });

  const VRAIES = [`sk-or-v1-${HEX64}`, "sk-proj-Ab12Cd34Ef56Gh78Ij90Kl12Mn34", "sk-ant-api03-Ab12Cd34Ef56Gh78Ij90", `sk-${"Ab12Cd34Ef".repeat(5)}`, "sk-svcacct-Ab12Cd34Ef56Gh78Ij90", "sk-None-Ab12Cd34Ef56Gh78Ij90Kl12Mn34", `sk-${"Ab12Cd34Ef".repeat(2)}`, `sk-${"Ab12Cd34Ef".repeat(3)}Ab`];
  it.each(VRAIES)("la clé %s reste masquée", (cle) => {
    expect(masquerTexte(`clé ${cle} fin`)).toBe("clé [masqué] fin");
    expect(serialiserEntrees({ note: cle }).ok).toBe(false);
  });
});

describe("M2 : token_type n'est pas un secret", () => {
  const URL_OAUTH = "https://exemple.ci/oauth?token_type=Bearer&x=1";
  it("une URL avec token_type= passe telle quelle (texte, entrées, résultat)", () => {
    expect(masquerTexte(URL_OAUTH)).toBe(URL_OAUTH);
    expect(masquerTexte("TOKEN_TYPE=Bearer et token_type: Bearer")).toBe("TOKEN_TYPE=Bearer et token_type: Bearer");
    expect(serialiserEntrees({ url: URL_OAUTH })).toEqual({ ok: true, json: JSON.stringify({ url: URL_OAUTH }) });
    expect(bornerResultat({ url: URL_OAUTH })).toContain("token_type=Bearer&x=1");
    expect(masquerValeur({ token_type: "Bearer" })).toEqual({ valeur: { token_type: "Bearer" }, modifie: false, tropProfond: false });
  });

  it("une vraie affectation voisine reste masquée", () => {
    const sortie = masquerTexte("https://exemple.ci/cb?token_type=Bearer&access_token=abcdef123456&token=zyxwvu987654");
    expect(sortie).toContain("token_type=Bearer");
    expect(sortie).not.toContain("abcdef123456");
    expect(sortie).not.toContain("zyxwvu987654");
    expect(serialiserEntrees({ url: "https://exemple.ci/cb?token_type=Bearer&access_token=abcdef123456" }).ok).toBe(false);
    expect(masquerTexte("token=abcdef123456")).not.toContain("abcdef123456");
  });
});

describe("M3 : champs nommés key et tokens", () => {
  it.each(["key", "Key", "tokens", "TOKENS"])("« %s » est masqué par son nom (chaîne, tableau, objet)", (nom) => {
    expect(estCleSecrete(nom)).toBe(true);
    for (const v of ["valeur-fabriquee-123", ["a-fabrique-1", "b-fabrique-2"], { x: "c-fabrique-3" }]) {
      const r = masquerValeur({ [nom]: v });
      expect(r.modifie).toBe(true);
      expect(JSON.stringify(r.valeur)).not.toMatch(/fabrique/);
    }
  });

  it("les compteurs numériques et les paires nom/valeur existantes ne sont pas cassés", () => {
    for (const c of ["tokens", "maxTokens", "tokenCount", "inputTokens", "token_limit"]) {
      expect(masquerValeur({ [c]: 123 })).toEqual({ valeur: { [c]: 123 }, modifie: false, tropProfond: false });
    }
    // Étiquette « key » / « tokens » d'une paire nom/valeur : la valeur n'est pas masquée à cause de ce nom.
    expect(masquerValeur({ name: "tokens", value: 42 }).modifie).toBe(false);
    expect(masquerValeur({ label: "key", value: "rapport" }).modifie).toBe(false);
    // Le nom de secret classique masque toujours la valeur de la paire.
    expect(masquerValeur({ name: "password", value: "valeur-fabriquee-123" }).modifie).toBe(true);
  });
});
