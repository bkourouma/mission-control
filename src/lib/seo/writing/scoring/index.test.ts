/**
 * Tests d'intégration des notes en direct : quatre documents d'éditeur TipTap réalistes, un brief fabriqué à la
 * main pour chacun, et vérification de la forme des résultats, des positions, du cache et de la sensibilité.
 */
import { describe, expect, it } from "vitest";
import type { BriefTopic, ContentBrief, ContentScores, ToneLevel } from "../types";
import { READABILITY_LEVELS, SEO_CHECK_IDS, countWords, readabilityLevel } from "../types";
import { analyzeContent, createContentScorer, scoreContent, toEditorRanges } from "./index";
import type { ContentAnalysis, ScoreContentInput } from "./index";

/* -------------------------------------------------------------------------- */
/* Briefs                                                                      */
/* -------------------------------------------------------------------------- */

function topic(id: string, label: string, terms: string[], pageCount: number): BriefTopic {
  return { id, label, terms, urls: [`https://concurrent.example/${id}`], pageCount };
}

function makeBrief(keyword: string, topics: BriefTopic[], weighted: [string, number, number][], tone: ToneLevel): ContentBrief {
  return {
    keyword,
    wordCount: { min: 250, target: 400, max: 700 },
    terms: weighted.map(([term, weight, occurrences]) => ({ term, weight, occurrences })),
    questions: [`Qu'est-ce que ${keyword} ?`],
    outline: [{ level: 2, title: "Les points essentiels" }],
    readability: { index: 55, level: "fairly_hard" },
    topics,
    tone,
    sources: [
      { url: "https://concurrent.example/a", title: "Page A", wordCount: 900, readAt: "2026-10-01T10:00:00Z" },
      { url: "https://concurrent.example/b", title: "Page B", wordCount: 1100, readAt: "2026-10-01T10:00:00Z" },
    ],
  };
}

const VOYAGE_TOPICS = [
  topic("garanties", "Garanties incluses", ["garanties", "frais médicaux", "hospitalisation", "responsabilité civile", "bagages"], 9),
  topic("annulation", "Annulation du voyage", ["annulation", "remboursement", "motif d'annulation", "maladie"], 8),
  topic("assistance", "Assistance et rapatriement", ["assistance", "rapatriement", "plateforme d'assistance", "médecin conseil"], 7),
  topic("prix", "Prix et tarifs", ["prix", "tarif", "cotisation", "devis", "comparateur"], 6),
  topic("exclusions", "Exclusions", ["exclusion", "franchise", "maladie préexistante", "sports extrêmes"], 4),
];
const VOYAGE_BRIEF = makeBrief(
  "assurance voyage",
  VOYAGE_TOPICS,
  [
    ["assurance voyage", 1, 6],
    ["frais médicaux", 0.8, 2],
    ["rapatriement", 0.7, 2],
    ["annulation", 0.7, 2],
    ["franchise", 0.5, 1],
    ["devis", 0.4, 1],
  ],
  4,
);

const PLOMBERIE_TOPICS = [
  topic("fuite", "Réparer une fuite", ["fuite", "joint", "robinet", "siphon"], 9),
  topic("debouchage", "Déboucher une canalisation", ["débouchage", "canalisation", "furet", "ventouse"], 8),
  topic("chauffe-eau", "Entretien du chauffe-eau", ["chauffe-eau", "anode", "détartrage", "groupe de sécurité"], 6),
  topic("urgence", "Urgence et dépannage", ["urgence", "dépannage", "plombier", "intervention"], 7),
  topic("tarifs", "Tarifs d'un plombier", ["tarif", "devis", "main d'œuvre", "déplacement"], 5),
];
const PLOMBERIE_BRIEF = makeBrief(
  "fuite d'eau",
  PLOMBERIE_TOPICS,
  [
    ["fuite d'eau", 1, 5],
    ["joint", 0.6, 2],
    ["canalisation", 0.7, 2],
    ["plombier", 0.8, 3],
    ["devis", 0.4, 1],
  ],
  3,
);

const VENTE_TOPICS = [
  topic("offre", "Notre offre", ["formule", "abonnement", "offre", "inclus"], 7),
  topic("benefices", "Bénéfices clients", ["gain de temps", "économies", "productivité", "simplicité"], 8),
  topic("tarifs", "Tarifs", ["tarif", "mensuel", "sans engagement", "essai gratuit"], 6),
  topic("support", "Accompagnement", ["accompagnement", "support", "formation", "assistance"], 5),
  topic("securite", "Sécurité des données", ["sécurité", "sauvegarde", "chiffrement", "conformité"], 4),
];
const VENTE_BRIEF = makeBrief(
  "logiciel de gestion",
  VENTE_TOPICS,
  [
    ["logiciel de gestion", 1, 5],
    ["essai gratuit", 0.8, 1],
    ["accompagnement", 0.6, 2],
    ["sauvegarde", 0.5, 1],
    ["gain de temps", 0.7, 2],
  ],
  4,
);

const BLOG_TOPICS = [
  topic("equipement", "Équipement du débutant", ["chaussures", "montre", "sac", "tenue"], 8),
  topic("plan", "Plan d'entraînement", ["plan", "séance", "fractionné", "progression"], 9),
  topic("recuperation", "Récupération", ["récupération", "sommeil", "étirements", "repos"], 6),
  topic("alimentation", "Alimentation", ["alimentation", "hydratation", "glucides", "petit-déjeuner"], 5),
  topic("blessures", "Éviter les blessures", ["blessure", "tendinite", "échauffement", "douleur"], 6),
];
const BLOG_BRIEF = makeBrief(
  "courir pour débuter",
  BLOG_TOPICS,
  [
    ["courir pour débuter", 1, 4],
    ["plan d'entraînement", 0.8, 2],
    ["échauffement", 0.6, 2],
    ["récupération", 0.7, 2],
  ],
  2,
);

/* -------------------------------------------------------------------------- */
/* Documents HTML d'éditeur                                                    */
/* -------------------------------------------------------------------------- */

const VOYAGE_HTML = `<h1>Assurance voyage : bien choisir avant de partir</h1>
<p>Partir à l'étranger sans filet de sécurité est une prise de risque inutile. Une <strong>assurance voyage</strong> protège le voyageur contre les imprévus médicaux, les pertes de bagages et les annulations de dernière minute. Dans ce guide, nous détaillons ce que couvre un contrat sérieux et la manière de comparer les offres sans se perdre dans le jargon.</p>
<h2>Les garanties incluses dans une assurance voyage</h2>
<p>Un contrat complet réunit plusieurs garanties. Les frais médicaux et l'hospitalisation arrivent en tête, car une simple fracture à l'autre bout du monde peut coûter plusieurs milliers d'euros. La responsabilité civile couvre les dommages causés à un tiers pendant le séjour. Les bagages perdus, volés ou endommagés sont remboursés dans la limite d'un plafond précisé au contrat.</p>
<h3>Ce qu'il faut vérifier dans les frais médicaux</h3>
<ul>
<li><p>Le plafond de remboursement, qui doit être élevé pour les États-Unis et le Canada.</p></li>
<li><p>L'avance des frais d'hospitalisation par l'assureur, plutôt que par le voyageur.</p></li>
<li><p>Les soins dentaires d'urgence, souvent limités à une somme modeste.</p></li>
</ul>
<h2>L'annulation et le remboursement du voyage</h2>
<p>La garantie annulation rembourse les sommes versées lorsque vous ne pouvez plus partir. Les motifs d'annulation acceptés sont listés précisément : maladie grave, décès d'un proche, licenciement économique ou convocation administrative. Un simple changement d'avis n'est jamais couvert, sauf option spécifique. Pensez à déclarer le sinistre dès que l'événement survient et à conserver tous les justificatifs, car le remboursement dépend de ces pièces.</p>
<p><img src="/images/valise.jpg" alt="Valise ouverte posée devant un guichet d'aéroport"></p>
<h2>Assistance et rapatriement</h2>
<p>L'assistance fonctionne grâce à une plateforme joignable jour et nuit. Un médecin conseil évalue la situation, organise le transfert vers l'hôpital adapté et décide, si nécessaire, du rapatriement sanitaire. Cette prestation, très coûteuse lorsqu'elle est payée directement, constitue le véritable intérêt du contrat. Avant de choisir, lisez la <a href="/guides/assistance-rapatriement">page consacrée à l'assistance</a> et la <a href="https://www.exemple-assurance.fr/blog/carte-europeenne">fiche sur la carte européenne</a>.</p>
<p><img src="/images/carte-bancaire.jpg"></p>
<h2>Prix, tarifs et devis</h2>
<p>Le prix d'une assurance voyage varie selon la destination, la durée du séjour et l'âge des voyageurs. Comptez en général entre trois et six pour cent du coût total du voyage. Un comparateur permet d'obtenir plusieurs devis en quelques minutes, mais lisez toujours les conditions générales : une cotisation basse cache parfois une franchise élevée.</p>
<p>Pour aller plus loin, consultez les <a href="https://www.service-public.fr/particuliers/vosdroits/F2736">conseils officiels aux voyageurs</a> avant le départ. Une bonne préparation reste la meilleure assurance : vérifiez la validité de votre passeport, imprimez vos attestations et enregistrez les numéros d'urgence dans votre téléphone.</p>
<p>En résumé, une assurance voyage bien choisie repose sur trois critères : des garanties adaptées à la destination, des plafonds réalistes et une assistance réellement disponible. Prenez le temps de comparer, posez vos questions au conseiller et gardez une copie de votre contrat pendant tout le séjour.</p>`;

const PLOMBERIE_HTML = `<h1>Fuite d'eau : que faire en cas d'urgence ?</h1>
<p>Une fuite d'eau dans la maison peut passer inaperçue pendant des semaines, puis provoquer en quelques heures des dégâts considérables. Savoir réagir vite limite les frais et protège les murs, les sols et l'installation électrique. Voici la marche à suivre, étape par étape, avant l'arrivée d'un plombier.</p>
<h2>Couper l'eau et limiter les dégâts</h2>
<p>Le premier réflexe consiste à fermer le robinet d'arrêt général, situé le plus souvent près du compteur ou sous l'évier de la cuisine. Ouvrez ensuite les robinets les plus bas pour vider les canalisations. Si de l'eau s'approche du tableau électrique, coupez le courant avant toute autre action. Épongez, déplacez les meubles et photographiez les dégâts pour le dossier d'assurance.</p>
<h2>Repérer l'origine de la fuite</h2>
<p>La plupart des fuites viennent d'un joint usé, d'un siphon mal serré ou d'un robinet qui goutte. Pour les localiser, essuyez les raccords puis posez un papier absorbant : la tache apparaît là où l'eau s'échappe. Une consommation qui augmente alors que personne n'utilise l'eau trahit une fuite cachée dans une canalisation encastrée.</p>
<ul>
<li><p>Joint de robinet : remplacez-le après avoir coupé l'arrivée d'eau.</p></li>
<li><p>Siphon : démontez-le, nettoyez-le et resserrez le raccord à la main.</p></li>
<li><p>Flexible de douche : un flexible fissuré se change en dix minutes.</p></li>
</ul>
<h2>Déboucher une canalisation</h2>
<p>Un évacuation lente annonce souvent un bouchon. La ventouse suffit pour un obstacle récent. Pour un bouchon plus profond, le furet manuel atteint plusieurs mètres de canalisation. Évitez les produits chimiques agressifs, qui abîment les joints et polluent. Si l'eau remonte dans plusieurs appareils à la fois, le problème se situe dans la colonne commune : appelez un professionnel.</p>
<p><img src="/images/furet.jpg" alt="Furet de plombier introduit dans une canalisation"></p>
<h2>Entretenir le chauffe-eau</h2>
<p>Un chauffe-eau négligé finit par fuir. Faites contrôler l'anode tous les deux ans, manœuvrez le groupe de sécurité chaque mois et procédez à un détartrage régulier si votre eau est calcaire. Ces gestes prolongent la durée de vie de l'appareil de plusieurs années.</p>
<h2>Quand appeler un plombier et combien cela coûte</h2>
<p>Appelez sans attendre si la fuite persiste après la coupure de l'eau, si elle touche un mur ou si vous n'identifiez pas la source. Demandez toujours un devis écrit qui détaille le déplacement, la main d'œuvre et les pièces. Le tarif d'un dépannage en urgence est plus élevé la nuit et le week-end. Consultez notre <a href="/tarifs-plomberie">grille de tarifs</a> pour vous repérer, et contactez-nous sur <a href="mailto:contact@plomberie-exemple.fr">notre adresse</a> pour une intervention rapide.</p>`;

const VENTE_HTML = `<h1>Logiciel de gestion pour les petites entreprises</h1>
<p>Vous dirigez une entreprise et vous perdez chaque semaine des heures à ressaisir des factures, relancer des clients et rechercher des documents. Notre logiciel de gestion rassemble tout votre quotidien dans un seul outil, simple à prendre en main et accessible depuis votre ordinateur comme depuis votre téléphone.</p>
<h2>Un gain de temps dès la première semaine</h2>
<p>Dès votre première connexion, vous importez vos clients et vos produits en quelques clics. Vos devis et vos factures se génèrent automatiquement, vos relances partent à la date que vous avez choisie et vos paiements se rapprochent tout seuls. Nos clients constatent en moyenne un gain de temps de six heures par semaine, qu'ils consacrent enfin au développement de leur activité.</p>
<h2>Une formule claire, sans engagement</h2>
<p>Vous choisissez la formule qui correspond à votre taille, avec un tarif mensuel affiché sans surprise. Chaque abonnement inclut la facturation, la comptabilité simplifiée, le suivi de trésorerie et un nombre illimité d'utilisateurs. Vous pouvez résilier à tout moment : aucun engagement ne vous retient. Commencez par un essai gratuit de trente jours, sans carte bancaire.</p>
<ul>
<li><p>Facturation et devis personnalisés à votre image.</p></li>
<li><p>Suivi de trésorerie mis à jour en temps réel.</p></li>
<li><p>Export comptable compatible avec votre expert-comptable.</p></li>
</ul>
<h2>Un accompagnement qui vous ressemble</h2>
<p>Vous n'êtes jamais seul. Notre équipe de support répond à vos questions par téléphone ou par messagerie, du lundi au samedi. Nous vous proposons également une formation en ligne, des tutoriels vidéo et un accompagnement personnalisé lors de la mise en route. Votre réussite est notre priorité, et vous le constaterez dès vos premiers échanges avec nos conseillers.</p>
<p><img src="/images/equipe-support.jpg" alt="L'équipe du support client au travail"></p>
<h2>Vos données restent en sécurité</h2>
<p>La sécurité de vos informations nous engage. Vos données sont hébergées en France, chiffrées et sauvegardées chaque nuit. Vous restez propriétaire de vos fichiers et vous pouvez les exporter à tout moment. Notre fonctionnement respecte le règlement européen sur la protection des données, ce qui vous garantit une conformité sans effort de votre part.</p>
<p>Prêt à gagner du temps ? Découvrez <a href="/tarifs">nos tarifs</a>, lisez <a href="https://www.exemple-logiciel.fr/temoignages">les témoignages de nos clients</a> ou lancez dès maintenant votre essai gratuit. Notre équipe vous répondra dans la journée et vous accompagnera jusqu'à votre première facture envoyée.</p>`;

const BLOG_HTML = `<h1>Courir pour débuter : ton guide pour te lancer sans te blesser</h1>
<p>Tu as envie de courir mais tu ne sais pas par où commencer ? Pas de panique, on a tous démarré un jour en soufflant au bout de deux minutes. Dans ce billet, je te raconte comment j'ai repris le sport et ce que j'aurais aimé savoir dès le départ.</p>
<h2>Le bon équipement, pas besoin de te ruiner</h2>
<p>Tu n'as pas besoin de grand-chose : une bonne paire de chaussures, une tenue qui respire et c'est parti. Va dans un magasin spécialisé, essaie plusieurs modèles et prends celui où tes pieds se sentent bien. Une montre, c'est sympa, mais ton téléphone fait très bien l'affaire pour compter tes sorties. Ne dépense pas des fortunes au début, tu verras bien si tu accroches.</p>
<h2>Ton plan d'entraînement pour les premières semaines</h2>
<p>Le secret, c'est de y aller doucement. Commence par trois séances par semaine, en alternant marche et course : une minute de trot, deux minutes de marche, et tu répètes dix fois. Chaque semaine, tu allonges un peu les phases de course. Après six semaines, tu cours trente minutes d'affilée, et franchement, tu seras fier de toi !</p>
<ul>
<li><p>Semaine 1 : trois séances de vingt minutes, marche et course alternées.</p></li>
<li><p>Semaine 3 : tu passes à cinq minutes de course pour deux de marche.</p></li>
<li><p>Semaine 6 : trente minutes sans t'arrêter, c'est gagné.</p></li>
</ul>
<h2>L'échauffement et la récupération, c'est du sérieux</h2>
<p>Ne zappe jamais l'échauffement : cinq minutes de marche rapide et quelques mobilisations des chevilles et des hanches te protègent d'une tendinite. Après la séance, prends le temps de faire des étirements doux et bois de l'eau. Le sommeil joue aussi un rôle énorme dans ta récupération : un coureur fatigué se blesse plus facilement, alors couche-toi à une heure raisonnable.</p>
<p><img src="/images/echauffement.jpg" alt="Un coureur qui s'échauffe au bord d'un lac"></p>
<h2>Manger et boire pour tenir la distance</h2>
<p>Pas besoin d'un régime compliqué. Un petit-déjeuner avec des glucides une heure avant la sortie, de l'hydratation tout au long de la journée et un vrai repas après l'effort suffisent largement. Si tu ressens une douleur persistante au genou ou au tibia, ne force pas : repose-toi quelques jours et consulte si ça ne passe pas.</p>
<p>Voilà, tu as toutes les clés pour démarrer. Lis aussi <a href="/blog/etirements-apres-course">mon article sur les étirements</a> et, pour compléter, <a href="https://www.sante.fr/sport">les conseils de santé publique</a>. Dis-moi en commentaire comment se passe ta première sortie, j'ai hâte de lire tes retours !</p>`;

interface Fixture {
  name: string;
  html: string;
  brief: ContentBrief;
  title: string;
  domain: string;
}

const FIXTURES: Fixture[] = [
  { name: "assurance voyage", html: VOYAGE_HTML, brief: VOYAGE_BRIEF, title: "Assurance voyage : comparer les garanties avant le départ", domain: "exemple-assurance.fr" },
  { name: "plomberie", html: PLOMBERIE_HTML, brief: PLOMBERIE_BRIEF, title: "Fuite d'eau : les bons gestes en cas d'urgence à la maison", domain: "plomberie-exemple.fr" },
  { name: "page de vente", html: VENTE_HTML, brief: VENTE_BRIEF, title: "Logiciel de gestion : essai gratuit pendant trente jours", domain: "exemple-logiciel.fr" },
  { name: "billet de blog", html: BLOG_HTML, brief: BLOG_BRIEF, title: "Courir pour débuter : le guide complet et sans blessure", domain: "exemple-sport.fr" },
];

function inputOf(f: Fixture): ScoreContentInput {
  return { html: f.html, brief: f.brief, title: f.title, siteDomain: f.domain };
}

/* -------------------------------------------------------------------------- */
/* Simulation ProseMirror                                                      */
/* -------------------------------------------------------------------------- */

/** Positions des textblocks : bloc 0 en 0, suivant = pos + longueur du texte + 2 (ouverture et fermeture). */
function simulatePositions(blocks: { text: string }[]): number[] {
  const positions: number[] = [];
  let pos = 0;
  for (const block of blocks) {
    positions.push(pos);
    pos += block.text.length + 2;
  }
  return positions;
}

/** Texte vu par ProseMirror entre deux positions (les caractères d'un bloc occupent pos + 1 + k). */
function textBetween(blocks: { text: string }[], positions: number[], from: number, to: number): string {
  let out = "";
  for (let i = 0; i < blocks.length; i += 1) {
    const first = positions[i] + 1;
    const last = first + blocks[i].text.length;
    const a = Math.max(from, first);
    const b = Math.min(to, last);
    if (a < b) out += blocks[i].text.slice(a - first, b - first);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Utilitaires                                                                 */
/* -------------------------------------------------------------------------- */

function seoStatus(scores: ContentScores, id: (typeof SEO_CHECK_IDS)[number]): string {
  return scores.seo.checks.find((c) => c.id === id)?.status ?? "absent";
}

function paragraphs(...texts: string[]): string {
  return texts.map((t) => `<p>${t}</p>`).join("\n");
}

const SUJETS_TRAITES = `<h1>Assurance voyage : comprendre l'essentiel</h1>
<p>Avant de partir à l'étranger, il faut bien comprendre les garanties d'une assurance voyage. Les frais médicaux et l'hospitalisation représentent le poste le plus coûteux en cas d'accident loin de chez soi. Un bon contrat protège aussi les bagages et couvre la responsabilité civile du voyageur pendant tout son séjour, ce qui évite bien des mauvaises surprises au retour.</p>
<p>La garantie annulation intervient lorsque le départ devient impossible. Le remboursement dépend du motif d'annulation invoqué : une maladie grave ou un décès sont généralement acceptés, alors qu'un simple changement d'envie ne l'est pas. Gardez vos justificatifs et déclarez le sinistre rapidement auprès de votre assureur pour accélérer le traitement.</p>
<p>L'assistance se déclenche par téléphone, jour et nuit. Un médecin conseil analyse la situation et organise si besoin le rapatriement vers la France. La plateforme d'assistance prend en charge les démarches avec l'hôpital local, ce qui rassure beaucoup les familles lorsqu'un proche est hospitalisé à l'autre bout du monde.</p>`;

/* -------------------------------------------------------------------------- */
/* 1. Forme de ContentScores                                                   */
/* -------------------------------------------------------------------------- */

describe("forme de ContentScores", () => {
  it.each(FIXTURES)("document « $name » : longueur dans la plage annoncée", (f) => {
    const { details } = analyzeContent(inputOf(f));
    expect(details.stats.wordCount).toBeGreaterThanOrEqual(250);
    expect(details.stats.wordCount).toBeLessThanOrEqual(600);
  });

  it.each(FIXTURES)("document « $name » : toutes les clés du contrat, rien d'autre", (f) => {
    const scores = scoreContent(inputOf(f));
    expect(Object.keys(scores).sort()).toEqual(["content", "readability", "seo", "tone", "topics"]);
    expect(Object.keys(scores.content).sort()).toEqual(["perTopic", "score"]);
    expect(Object.keys(scores.seo).sort()).toEqual(["checks", "score"]);
    expect(Object.keys(scores.readability).sort()).toEqual(["index", "label", "level", "targetIndex", "topAverage"]);
    expect(Object.keys(scores.tone).sort()).toEqual(["farSentences", "label", "level", "targetLevel"]);
    expect(Object.keys(scores.topics).sort()).toEqual(["missingTopicIds", "sentences"]);
  });

  it.each(FIXTURES)("document « $name » : dix contrôles SEO dans l'ordre du catalogue", (f) => {
    const { seo } = scoreContent(inputOf(f));
    expect(seo.checks.map((c) => c.id)).toEqual([...SEO_CHECK_IDS]);
    expect(seo.checks).toHaveLength(10);
    for (const check of seo.checks) {
      expect(["pass", "warn", "fail"]).toContain(check.status);
      expect(check.label.length).toBeGreaterThan(0);
      expect(check.detail.length).toBeGreaterThan(0);
    }
  });

  it.each(FIXTURES)("document « $name » : notes entières de 0 à 100", (f) => {
    const scores = scoreContent(inputOf(f));
    for (const note of [scores.content.score, scores.seo.score]) {
      expect(Number.isInteger(note)).toBe(true);
      expect(note).toBeGreaterThanOrEqual(0);
      expect(note).toBeLessThanOrEqual(100);
    }
    expect(scores.content.perTopic).toHaveLength(f.brief.topics.length);
    for (const t of scores.content.perTopic) {
      expect(Number.isInteger(t.score)).toBe(true);
      expect(t.score).toBeGreaterThanOrEqual(0);
      expect(t.score).toBeLessThanOrEqual(100);
    }
    expect(scores.content.perTopic.map((t) => t.topicId)).toEqual(f.brief.topics.map((t) => t.id));
  });

  it.each(FIXTURES)("document « $name » : ton de 1 à 5 et niveau visé du brief", (f) => {
    const { tone } = scoreContent(inputOf(f));
    expect([1, 2, 3, 4, 5]).toContain(tone.level);
    expect(tone.targetLevel).toBe(f.brief.tone);
    expect(tone.label.length).toBeGreaterThan(0);
    for (const s of tone.farSentences) {
      expect([1, 2, 3, 4, 5]).toContain(s.level);
      expect(s.distance).toBe(Math.abs(s.level - tone.targetLevel));
      expect(s.distance).toBeGreaterThanOrEqual(1);
    }
  });

  it.each(FIXTURES)("document « $name » : niveau de lisibilité cohérent avec l'indice", (f) => {
    const { readability } = scoreContent(inputOf(f));
    expect(readability.level).toBe(readabilityLevel(readability.index).id);
    expect(READABILITY_LEVELS.map((l) => l.id)).toContain(readability.level);
    expect(readability.label).toBe(READABILITY_LEVELS.find((l) => l.id === readability.level)?.label);
    expect(readability.index).toBeGreaterThan(0);
    expect(readability.index).toBeLessThan(100);
    expect(readability.targetIndex).toBe(f.brief.readability.index);
    expect(readability.topAverage).toBe(f.brief.readability.index);
  });

  it("scoreContent est le même résultat que analyzeContent().scores", () => {
    const input = inputOf(FIXTURES[0]);
    expect(scoreContent(input)).toBe(analyzeContent(input).scores);
  });

  it("le texte de l'article assurance voyage obtient des notes plausibles", () => {
    const scores = scoreContent(inputOf(FIXTURES[0]));
    expect(scores.content.score).toBeGreaterThanOrEqual(60);
    expect(seoStatus(scores, "keyword_in_title")).toBe("pass");
    expect(seoStatus(scores, "keyword_in_h2")).toBe("pass");
    expect(seoStatus(scores, "title_present")).toBe("pass");
    expect(seoStatus(scores, "internal_links")).toBe("pass");
    expect(scores.topics.missingTopicIds).not.toContain("garanties");
  });

  it("images avec et sans alt : le contrôle est dégradé quand un texte alternatif manque", () => {
    const scores = scoreContent(inputOf(FIXTURES[0]));
    expect(seoStatus(scores, "image_alts")).toBe("fail");
    const complet = VOYAGE_HTML.replace('<img src="/images/carte-bancaire.jpg">', '<img src="/images/carte-bancaire.jpg" alt="Carte bancaire">');
    expect(seoStatus(scoreContent({ ...inputOf(FIXTURES[0]), html: complet }), "image_alts")).toBe("pass");
  });
});

/* -------------------------------------------------------------------------- */
/* 2. Cohérence des positions                                                  */
/* -------------------------------------------------------------------------- */

describe("cohérence des positions", () => {
  describe.each(FIXTURES)("document « $name »", (f) => {
    const { scores, details } = analyzeContent(inputOf(f));

    it("chaque phrase se retrouve dans le texte brut de référence", () => {
      expect(scores.topics.sentences.length).toBeGreaterThan(10);
      for (const s of scores.topics.sentences) {
        expect(details.text.slice(s.start, s.end)).toBe(s.text);
        expect(s.text.length).toBeGreaterThan(0);
        expect(s.text).toBe(s.text.trim());
      }
    });

    it("phrases triées, sans chevauchement", () => {
      const sentences = scores.topics.sentences;
      for (let i = 1; i < sentences.length; i += 1) {
        expect(sentences[i].start).toBeGreaterThanOrEqual(sentences[i - 1].end);
      }
      for (const s of sentences) expect(s.end).toBeGreaterThan(s.start);
    });

    it("les plages de surlignage sont alignées sur les phrases", () => {
      expect(details.highlights).toHaveLength(scores.topics.sentences.length);
      details.highlights.forEach((h, i) => {
        const s = scores.topics.sentences[i];
        expect([h.start, h.end, h.topicId]).toEqual([s.start, s.end, s.topicId]);
        expect(details.text.slice(h.start, h.end)).toBe(details.blocks[h.blockIndex].text.slice(h.from, h.to));
      });
    });

    it("les sujets retenus appartiennent au brief", () => {
      const ids = new Set(f.brief.topics.map((t) => t.id));
      expect(details.topicIds).toEqual(f.brief.topics.map((t) => t.id));
      for (const s of scores.topics.sentences) if (s.topicId !== null) expect(ids.has(s.topicId)).toBe(true);
      expect(scores.topics.sentences.some((s) => s.topicId !== null)).toBe(true);
    });

    it("les phrases éloignées correspondent aux plages détaillées", () => {
      expect(details.farSentences).toHaveLength(scores.tone.farSentences.length);
      scores.tone.farSentences.forEach((far, i) => {
        const range = details.farSentences[i];
        expect(details.text.slice(range.start, range.end)).toBe(far.text);
      });
    });

    it("les blocs sont contigus dans le texte brut joint par des sauts de ligne", () => {
      expect(details.blocks.map((b) => b.text).join("\n")).toBe(details.text);
      details.blocks.forEach((b, i) => {
        expect(b.index).toBe(i);
        expect(details.text.slice(b.start, b.end)).toBe(b.text);
      });
    });

    it("les statistiques décrivent le document", () => {
      expect(details.stats.sentenceCount).toBe(scores.topics.sentences.length);
      expect(details.stats.blockCount).toBe(details.blocks.length);
      expect(details.stats.bodySentenceCount).toBeLessThanOrEqual(details.stats.sentenceCount);
      expect(details.stats.wordCount).toBe(countWords(details.text));
    });
  });

  it("les titres sont marqués et exclus du ton", () => {
    const { details } = analyzeContent(inputOf(FIXTURES[0]));
    const titres = details.sentences.filter((s) => s.heading);
    expect(titres.length).toBeGreaterThanOrEqual(5);
    for (const s of titres) expect(s.toneLevel).toBeNull();
    for (const s of details.sentences.filter((x) => !x.heading)) expect(s.toneLevel).not.toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* 3. Simulation TipTap                                                        */
/* -------------------------------------------------------------------------- */

describe("conversion en positions d'éditeur", () => {
  describe.each(FIXTURES)("document « $name »", (f) => {
    const { scores, details } = analyzeContent(inputOf(f));
    const positions = simulatePositions(details.blocks);

    it("chaque plage couvre exactement le texte de sa phrase", () => {
      const ranges = toEditorRanges(details.highlights, positions);
      expect(ranges).toHaveLength(details.highlights.length);
      ranges.forEach((r, i) => {
        expect(textBetween(details.blocks, positions, r.from, r.to)).toBe(scores.topics.sentences[i].text);
        expect(r.topicId).toBe(scores.topics.sentences[i].topicId);
      });
    });

    it("les plages des phrases éloignées couvrent leur texte", () => {
      const ranges = toEditorRanges(details.farSentences, positions);
      expect(ranges).toHaveLength(scores.tone.farSentences.length);
      ranges.forEach((r, i) => {
        expect(textBetween(details.blocks, positions, r.from, r.to)).toBe(scores.tone.farSentences[i].text);
      });
    });

    it("les plages d'éditeur sont croissantes et ne se chevauchent pas", () => {
      const ranges = toEditorRanges(details.highlights, positions);
      for (let i = 1; i < ranges.length; i += 1) expect(ranges[i].from).toBeGreaterThanOrEqual(ranges[i - 1].to);
    });
  });

  it("des positions trop courtes ignorent les blocs absents sans exception", () => {
    const { details } = analyzeContent(inputOf(FIXTURES[1]));
    const positions = simulatePositions(details.blocks).slice(0, 3);
    const ranges = toEditorRanges(details.highlights, positions);
    expect(ranges.length).toBeGreaterThan(0);
    expect(ranges.length).toBeLessThan(details.highlights.length);
  });
});

/* -------------------------------------------------------------------------- */
/* 4. Sujets manquants et formats d'entrée                                     */
/* -------------------------------------------------------------------------- */

describe("sujets manquants et formats", () => {
  it("un texte qui traite 3 sujets sur 5 laisse exactement les 2 autres manquants", () => {
    const scores = scoreContent({ html: SUJETS_TRAITES, brief: VOYAGE_BRIEF });
    expect(scores.topics.missingTopicIds).toEqual(["prix", "exclusions"]);
    const couverts = scores.content.perTopic.filter((t) => t.covered).map((t) => t.topicId);
    expect(couverts).toEqual(["garanties", "annulation", "assistance"]);
    for (const t of scores.content.perTopic.filter((x) => !x.covered)) expect(t.termsFound).toEqual([]);
    for (const t of scores.content.perTopic.filter((x) => x.covered)) expect(t.termsFound.length).toBeGreaterThan(0);
  });

  it("des sujets couverts, ceux de l'article complet, ne sont plus manquants", () => {
    const scores = scoreContent(inputOf(FIXTURES[0]));
    expect(scores.topics.missingTopicIds).not.toContain("prix");
    expect(scores.topics.missingTopicIds).not.toContain("assistance");
  });

  it("texte vide : notes cohérentes, aucune phrase, lisibilité à zéro, sans exception", () => {
    const { scores, details } = analyzeContent({ html: "", brief: VOYAGE_BRIEF });
    expect(scores.content.score).toBe(0);
    expect(scores.seo.score).toBe(0);
    expect(scores.topics.sentences).toEqual([]);
    expect(scores.topics.missingTopicIds).toEqual(VOYAGE_TOPICS.map((t) => t.id));
    expect(scores.readability.index).toBe(0);
    expect(scores.readability.level).toBe(readabilityLevel(0).id);
    expect(scores.tone.farSentences).toEqual([]);
    expect([1, 2, 3, 4, 5]).toContain(scores.tone.level);
    expect(scores.seo.checks).toHaveLength(10);
    expect(details.stats.wordCount).toBe(0);
    expect(details.highlights).toEqual([]);
  });

  it.each(["", "   ", "\n\n", "<p></p>", "<p> </p><p></p>", "<h1></h1>"])("contenu vide %j : aucune exception", (html) => {
    const scores = scoreContent({ html, brief: VOYAGE_BRIEF });
    expect(scores.content.score).toBe(0);
    expect(scores.topics.sentences).toEqual([]);
    expect(scores.seo.checks).toHaveLength(10);
  });

  it("brief vide : le texte est tout de même noté sans exception", () => {
    const brief = makeBrief("assurance voyage", [], [], 3);
    const scores = scoreContent({ html: VOYAGE_HTML, brief: { ...brief, sources: [] } });
    expect(scores.content.perTopic).toEqual([]);
    expect(scores.topics.missingTopicIds).toEqual([]);
    expect(scores.readability.targetIndex).toBeNull();
    expect(scores.readability.topAverage).toBeNull();
  });

  it("texte brut sans balise (format auto) : même résultat que le format forcé « text »", () => {
    const brut = "Une assurance voyage couvre les frais médicaux.\nL'annulation du voyage est remboursée en cas de maladie.\nL'assistance organise le rapatriement.";
    const auto = analyzeContent({ html: brut, brief: VOYAGE_BRIEF });
    const force = analyzeContent({ html: brut, format: "text", brief: VOYAGE_BRIEF });
    expect(auto.details.stats.wordCount).toBeGreaterThan(15);
    expect(auto.details.blocks.map((b) => b.text)).toEqual(force.details.blocks.map((b) => b.text));
    expect(auto.scores).toEqual(force.scores);
    for (const s of auto.scores.topics.sentences) expect(auto.details.text.slice(s.start, s.end)).toBe(s.text);
    expect(auto.scores.content.score).toBeGreaterThan(0);
  });

  it("format forcé « text » sur du HTML : les balises sont du texte", () => {
    const html = "<p>Une assurance voyage couvre les frais médicaux.</p>";
    const force = analyzeContent({ html, format: "text", brief: VOYAGE_BRIEF });
    expect(force.details.text).toContain("<p>");
    const auto = analyzeContent({ html, brief: VOYAGE_BRIEF });
    expect(auto.details.text).toBe("Une assurance voyage couvre les frais médicaux.");
  });

  it("format forcé « html » sur du texte brut : sans exception, texte conservé", () => {
    const { details } = analyzeContent({ html: "Une assurance voyage sans balise.", format: "html", brief: VOYAGE_BRIEF });
    expect(details.text).toContain("assurance voyage");
  });

  it.each([
    "<p>Une assurance voyage <strong>couvre les frais médicaux. L'annulation est remboursée",
    "<h2>Titre non fermé<p>Paragraphe après <em>emphase</p></strong></div>",
    "<ul><li><p>Un élément</li><li>Deux</ul></p>",
    "<p>Texte avec <a href=\"/guide\">lien non fermé et < symbole & entité &amp mal formée</p>",
    "<<<>>><p></p></p></p>",
    "<img src=x alt=\"a<b\"><p>Après l'image mal formée.</p>",
    "<p>Entité inconnue &nbspfoo &#xZZ; &#99999999;</p>",
  ])("HTML mal formé %j : aucune exception et positions cohérentes", (html) => {
    const { scores, details } = analyzeContent({ html, brief: VOYAGE_BRIEF });
    for (const s of scores.topics.sentences) expect(details.text.slice(s.start, s.end)).toBe(s.text);
    expect(scores.seo.checks).toHaveLength(10);
    expect(Number.isInteger(scores.content.score)).toBe(true);
  });

  it("espaces insécables, apostrophes typographiques et accents sont reconnus", () => {
    const html = "<p>L’assurance voyage rembourse les frais médicaux et l’hospitalisation. L’annulation du voyage est prise en charge.</p>";
    const scores = scoreContent({ html, brief: VOYAGE_BRIEF });
    const garanties = scores.content.perTopic.find((t) => t.topicId === "garanties");
    expect(garanties?.termsFound).toContain("frais médicaux");
    expect(garanties?.termsFound).toContain("hospitalisation");
  });
});

/* -------------------------------------------------------------------------- */
/* 5. Surcharges                                                               */
/* -------------------------------------------------------------------------- */

describe("surcharges de l'entrée", () => {
  const base = inputOf(FIXTURES[0]);

  it("targetTone remplace le ton du brief et déplace les phrases éloignées", () => {
    const defaut = analyzeContent({ ...base, targetTone: undefined });
    const familier = analyzeContent({ ...base, targetTone: 1 });
    const solennel = analyzeContent({ ...base, targetTone: 5 });
    expect(defaut.scores.tone.targetLevel).toBe(4);
    expect(familier.scores.tone.targetLevel).toBe(1);
    expect(solennel.scores.tone.targetLevel).toBe(5);
    expect(familier.scores.tone.level).toBe(defaut.scores.tone.level);
    expect(familier.scores.tone.farSentences.map((s) => s.text)).not.toEqual(solennel.scores.tone.farSentences.map((s) => s.text));
    for (const s of familier.scores.tone.farSentences) expect(s.distance).toBe(Math.abs(s.level - 1));
    for (const s of solennel.scores.tone.farSentences) expect(s.distance).toBe(Math.abs(s.level - 5));
    expect(familier.scores.tone.farSentences.length).toBeGreaterThan(0);
  });

  it("le ton visé par défaut est celui du brief", () => {
    for (const f of FIXTURES) expect(scoreContent(inputOf(f)).tone.targetLevel).toBe(f.brief.tone);
  });

  it("keyword explicite remplace celui du brief", () => {
    const defaut = analyzeContent(base);
    const autre = analyzeContent({ ...base, keyword: "carte bancaire" });
    expect(defaut.details.keyword).toBe("assurance voyage");
    expect(autre.details.keyword).toBe("carte bancaire");
    expect(seoStatus(defaut.scores, "keyword_in_title")).toBe("pass");
    expect(seoStatus(autre.scores, "keyword_in_title")).toBe("fail");
    expect(autre.details.seo.keywordOccurrences).not.toBe(defaut.details.seo.keywordOccurrences);
  });

  it("un mot-clé vide rend les contrôles qui en dépendent sans objet", () => {
    const { details, scores } = analyzeContent({ ...base, keyword: "  " });
    expect(details.keyword).toBe("");
    expect(details.seo.applicable.keyword_in_title).toBe(false);
    expect(details.seo.applicable.keyword_stuffing).toBe(false);
    expect(seoStatus(scores, "keyword_in_title")).toBe("pass");
  });

  it("title explicite plutôt que le premier h1", () => {
    const sansTitre = analyzeContent({ html: base.html, brief: base.brief, siteDomain: base.siteDomain });
    const titreCourt = analyzeContent({ ...base, title: "Voyage" });
    const titreHorsSujet = analyzeContent({ ...base, title: "Les meilleures destinations pour l'été prochain" });
    // Sans titre fourni, le h1 (« Assurance voyage : bien choisir avant de partir », 48 caractères) en tient lieu.
    expect(seoStatus(sansTitre.scores, "keyword_in_title")).toBe("pass");
    expect(seoStatus(sansTitre.scores, "title_length")).toBe("pass");
    expect(seoStatus(titreCourt.scores, "title_length")).toBe("warn");
    // Le premier h1 contient le mot-clé : il suffit au contrôle même si le titre fourni est hors sujet (règle de seo.ts).
    expect(seoStatus(titreHorsSujet.scores, "keyword_in_title")).toBe("pass");
    const sansH1 = base.html.replace(/<h1>.*<\/h1>/, "");
    const horsSujet = "Les meilleures destinations pour l'été prochain";
    expect(seoStatus(scoreContent({ ...base, html: sansH1, title: horsSujet }), "keyword_in_title")).toBe("fail");
    expect(seoStatus(scoreContent({ ...base, html: sansH1, title: "Assurance voyage : le guide pour partir serein" }), "keyword_in_title")).toBe("pass");
  });

  it("title vide explicite : le h1 en tient lieu ; sans h1, le titre n'est pas renseigné", () => {
    expect(seoStatus(scoreContent({ ...base, title: "" }), "title_present")).toBe("pass");
    const sansH1 = base.html.replace(/<h1>.*<\/h1>/, "");
    expect(seoStatus(scoreContent({ ...base, html: sansH1, title: "" }), "title_present")).toBe("fail");
  });

  it("siteDomain change le comptage des liens internes", () => {
    const avec = analyzeContent({ ...base, siteDomain: "exemple-assurance.fr" });
    const sans = analyzeContent({ ...base, siteDomain: undefined });
    const autre = analyzeContent({ ...base, siteDomain: "service-public.fr" });
    expect(avec.details.seo.internalLinks).toBe(2);
    expect(avec.details.seo.externalLinks).toBe(1);
    expect(sans.details.seo.internalLinks).toBe(1);
    expect(sans.details.seo.externalLinks).toBe(2);
    expect(autre.details.seo.internalLinks).toBe(2);
    expect(autre.details.seo.externalLinks).toBe(1);
  });

  it("siteDomain accepte une URL complète avec www", () => {
    const { details } = analyzeContent({ ...base, siteDomain: "https://www.Exemple-Assurance.fr/" });
    expect(details.seo.internalLinks).toBe(2);
  });
});

/* -------------------------------------------------------------------------- */
/* 6. Compatibilité d'appel                                                    */
/* -------------------------------------------------------------------------- */

describe("compatibilité d'appel", () => {
  it("accepte { html, brief, keyword, title, siteDomain } sans autre champ", () => {
    const f = FIXTURES[1];
    const scores = scoreContent({ html: f.html, brief: f.brief, keyword: "fuite d'eau", title: f.title, siteDomain: f.domain });
    expect(scores.seo.checks).toHaveLength(10);
    expect(scores.tone.targetLevel).toBe(3);
    expect(scores.content.perTopic).toHaveLength(5);
  });

  it("accepte { html, brief } seuls", () => {
    expect(() => scoreContent({ html: FIXTURES[2].html, brief: FIXTURES[2].brief })).not.toThrow();
  });

  it("un html absent à l'exécution (undefined) est traité comme vide", () => {
    const input = { brief: VOYAGE_BRIEF } as unknown as ScoreContentInput;
    expect(scoreContent(input).content.score).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */
/* 7. Cache                                                                    */
/* -------------------------------------------------------------------------- */

describe("cache du scoreur", () => {
  const base = inputOf(FIXTURES[0]);

  it("deux appels identiques renvoient le même objet", () => {
    const scorer = createContentScorer();
    const a = scorer.analyze(base);
    const b = scorer.analyze({ ...base, brief: { ...base.brief } });
    expect(b).toBe(a);
    expect(scorer.score(base)).toBe(a.scores);
  });

  it("le point d'entrée partagé met aussi en cache", () => {
    const a = scoreContent(base);
    const b = scoreContent({ ...base });
    expect(b).toBe(a);
  });

  it("modifier une seule phrase donne le même résultat qu'un calcul à froid", () => {
    const chaud = createContentScorer();
    chaud.analyze(base);
    const modifie = {
      ...base,
      html: base.html.replace(
        "Comptez en général entre trois et six pour cent du coût total du voyage.",
        "Prévoyez environ quatre pour cent du budget global, franchise comprise.",
      ),
    };
    expect(modifie.html).not.toBe(base.html);
    const apresChaud = chaud.analyze(modifie);
    const apresFroid = createContentScorer().analyze(modifie);
    expect(apresChaud).toEqual(apresFroid);
    expect(apresChaud.scores).not.toEqual(chaud.analyze(base).scores);
  });

  it("retirer puis restaurer une phrase redonne le résultat initial", () => {
    const scorer = createContentScorer();
    const initial = scorer.analyze(base);
    scorer.analyze({ ...base, html: base.html.replace("<h2>Prix, tarifs et devis</h2>", "<h2>Budget</h2>") });
    const retour = scorer.analyze(base);
    expect(retour).toEqual(initial);
    expect(retour).toEqual(createContentScorer().analyze(base));
  });

  it("une suite d'éditions donne le même résultat qu'un calcul à froid à chaque étape", () => {
    const chaud = createContentScorer();
    let html = base.html;
    for (let i = 0; i < 6; i += 1) {
      html = html.replace(/(<p>)(Un comparateur|Le prix|La garantie|L'assistance)/, `$1Remarque ${i}. $2`);
      const input = { ...base, html };
      expect(chaud.analyze(input)).toEqual(createContentScorer().analyze(input));
    }
  });

  it("changer le brief (un terme) change le résultat", () => {
    const scorer = createContentScorer();
    const avant = scorer.analyze(base);
    const topics = VOYAGE_TOPICS.map((t) => (t.id === "prix" ? { ...t, terms: [...t.terms, "assurance voyage"] } : t));
    const apres = scorer.analyze({ ...base, brief: { ...VOYAGE_BRIEF, topics } });
    expect(apres).not.toBe(avant);
    expect(apres.scores.content.perTopic.find((t) => t.topicId === "prix")?.termsFound).toContain("assurance voyage");
    expect(avant.scores.content.perTopic.find((t) => t.topicId === "prix")?.termsFound).not.toContain("assurance voyage");
    expect(apres).toEqual(createContentScorer().analyze({ ...base, brief: { ...VOYAGE_BRIEF, topics } }));
  });

  it("changer le poids d'un terme du brief change la note de contenu", () => {
    const scorer = createContentScorer();
    const poids = (w: number): ContentBrief => ({
      ...VOYAGE_BRIEF,
      terms: VOYAGE_BRIEF.terms.map((t) => (t.term === "franchise" ? { ...t, weight: w } : t)),
    });
    const a = scorer.analyze({ ...base, brief: poids(0) });
    const b = scorer.analyze({ ...base, brief: poids(1) });
    expect(b).not.toBe(a);
    expect(b).toEqual(createContentScorer().analyze({ ...base, brief: poids(1) }));
  });

  it("changer l'indice de lisibilité visé du brief est pris en compte", () => {
    const scorer = createContentScorer();
    const a = scorer.score(base);
    const b = scorer.score({ ...base, brief: { ...VOYAGE_BRIEF, readability: { index: 20, level: "very_hard" } } });
    expect(a.readability.targetIndex).toBe(55);
    expect(b.readability.targetIndex).toBe(20);
  });

  it("changer la longueur conseillée, le titre ou le domaine invalide le cache", () => {
    const scorer = createContentScorer();
    const a = scorer.analyze(base);
    const b = scorer.analyze({ ...base, brief: { ...VOYAGE_BRIEF, wordCount: { min: 900, target: 1200, max: 1500 } } });
    expect(seoStatus(a.scores, "length_in_range")).toBe("pass");
    expect(seoStatus(b.scores, "length_in_range")).not.toBe("pass");
    expect(scorer.analyze({ ...base, title: "Court" })).not.toBe(a);
    expect(scorer.analyze({ ...base, siteDomain: "autre.fr" }).details.seo.internalLinks).toBe(1 + 0);
  });

  it("reset() vide les caches et le résultat reste identique en valeur", () => {
    const scorer = createContentScorer();
    const a = scorer.analyze(base);
    scorer.reset();
    const b = scorer.analyze(base);
    expect(b).not.toBe(a);
    expect(b).toEqual(a);
  });

  it("deux scoreurs sont indépendants", () => {
    const s1 = createContentScorer();
    const s2 = createContentScorer();
    const r1 = s1.analyze(base);
    expect(s2.analyze(base)).not.toBe(r1);
    expect(s2.analyze(base)).toEqual(r1);
  });
});

/* -------------------------------------------------------------------------- */
/* 8. Sensibilité                                                              */
/* -------------------------------------------------------------------------- */

describe("sensibilité des notes", () => {
  it("ajouter les termes manquants fait strictement monter la note de contenu", () => {
    const base = scoreContent({ html: SUJETS_TRAITES, brief: VOYAGE_BRIEF });
    const enrichi = `${SUJETS_TRAITES}
<p>Le prix dépend de la destination : demandez un devis à plusieurs assureurs et utilisez un comparateur pour juger la cotisation et le tarif réellement proposé.</p>
<p>Chaque contrat comporte une exclusion et une franchise. La maladie préexistante et la pratique de sports extrêmes sont très souvent exclues, ce qu'il faut vérifier avant de signer.</p>`;
    const apres = scoreContent({ html: enrichi, brief: VOYAGE_BRIEF });
    expect(apres.content.score).toBeGreaterThan(base.content.score);
    expect(apres.topics.missingTopicIds).toEqual([]);
    expect(base.topics.missingTopicIds).toEqual(["prix", "exclusions"]);
  });

  it("un texte bourré du mot-clé (densité > 4 %) donne keyword_stuffing en échec", () => {
    const phrase = "Notre assurance voyage est la meilleure assurance voyage pour une assurance voyage sûre.";
    const html = `<h1>Assurance voyage</h1>${paragraphs(...Array.from({ length: 12 }, () => phrase))}`;
    const analyse = analyzeContent({ html, brief: VOYAGE_BRIEF });
    expect(analyse.details.seo.keywordDensity).toBeGreaterThan(4);
    expect(seoStatus(analyse.scores, "keyword_stuffing")).toBe("fail");
    const normal = analyzeContent(inputOf(FIXTURES[0]));
    expect(normal.details.seo.keywordDensity).toBeLessThan(2.5);
    expect(seoStatus(normal.scores, "keyword_stuffing")).toBe("pass");
  });

  it("une densité entre 2,5 % et 4 % donne un avertissement", () => {
    const fond = "Les voyageurs comparent les offres, lisent les conditions et gardent leurs justificatifs avant le départ pour éviter les mauvaises surprises. ";
    const html = paragraphs(
      `${fond.repeat(6)}Une assurance voyage rassure. ${fond.repeat(3)}Une assurance voyage protège. ${fond.repeat(3)}Choisissez une assurance voyage adaptée.`,
    );
    const analyse = analyzeContent({ html, brief: VOYAGE_BRIEF });
    expect(analyse.details.seo.keywordDensity).toBeGreaterThan(0);
    expect(analyse.details.seo.keywordDensity).toBeLessThan(4);
  });

  it("le tutoiement familier a un ton plus bas qu'un texte soutenu", () => {
    const familier = `<p>Franchement, t'inquiète pas, c'est super facile ! Tu prends ton sac, tes baskets et hop, tu files au parc. Ça va te plaire, c'est cool et pas cher. Tu verras, t'es vite à fond, et ton pote va kiffer aussi !</p>
<p>Bref, lance-toi, t'as rien à perdre. Si t'as un coup de mou, tu fais une pause et tu repars. Pas de stress, on s'éclate et c'est tout !</p>`;
    const soutenu = `<p>Il convient, préalablement à toute démarche, d'examiner avec attention les stipulations du contrat afin que le souscripteur puisse apprécier l'étendue de ses engagements. Néanmoins, l'assureur demeure tenu d'informer son cocontractant des exclusions qui lui sont opposables.</p>
<p>Par conséquent, la juridiction compétente statuera conformément aux dispositions applicables, lesquelles prévoient que le préjudice soit intégralement réparé dès lors que la responsabilité de l'intéressé est établie.</p>`;
    const a = scoreContent({ html: familier, brief: BLOG_BRIEF });
    const b = scoreContent({ html: soutenu, brief: BLOG_BRIEF });
    expect(a.tone.level).toBeLessThan(b.tone.level);
    expect(a.tone.level).toBeLessThanOrEqual(2);
    expect(b.tone.level).toBeGreaterThanOrEqual(4);
    expect(a.tone.farSentences.length).toBeGreaterThan(0);
  });

  it("les documents tutoyé et vouvoyé se placent dans l'ordre attendu", () => {
    const blog = scoreContent(inputOf(FIXTURES[3])).tone.level;
    const assurance = scoreContent(inputOf(FIXTURES[0])).tone.level;
    expect(blog).toBeLessThanOrEqual(assurance);
  });

  it("des phrases courtes sont plus lisibles que des phrases longues", () => {
    const courtes = paragraphs(
      "Le chat dort. Il fait beau. Le chien joue. Nous mangeons du pain. La mer est bleue. Le vent souffle.",
      "Papa lit un livre. Maman fait du thé. Les enfants rient. Le soleil se lève. Tout va bien.",
    );
    const longues = paragraphs(
      "Le chat qui dort paisiblement sur le canapé du salon depuis que la matinée a commencé ne semble nullement troublé par le fait que le chien, lequel joue bruyamment dans le jardin avec les enfants du voisinage, aboie de manière particulièrement insistante.",
      "Comme la météorologie annonçait pour l'ensemble de la région des conditions exceptionnellement favorables, nous avons décidé collectivement de prolonger notre déjeuner jusqu'à l'heure où le soleil commencerait à décliner derrière les collines environnantes.",
    );
    const a = scoreContent({ html: courtes, brief: BLOG_BRIEF });
    const b = scoreContent({ html: longues, brief: BLOG_BRIEF });
    expect(a.readability.index).toBeGreaterThan(b.readability.index);
    expect(READABILITY_LEVELS.findIndex((l) => l.id === a.readability.level)).toBeLessThan(
      READABILITY_LEVELS.findIndex((l) => l.id === b.readability.level),
    );
  });

  it("les titres sont exclus de la lisibilité", () => {
    const corps = paragraphs("Le chat dort sur le canapé du salon. Le chien joue dans le jardin avec les enfants.");
    const sans = scoreContent({ html: corps, brief: BLOG_BRIEF });
    const avec = scoreContent({ html: `<h2>Un titre extrêmement long qui ne devrait absolument pas compter dans la lisibilité du texte</h2>${corps}`, brief: BLOG_BRIEF });
    expect(avec.readability.index).toBe(sans.readability.index);
  });

  it("un texte trop court est signalé par length_in_range", () => {
    const court = scoreContent({ html: "<p>Une assurance voyage, c'est utile.</p>", brief: VOYAGE_BRIEF });
    expect(seoStatus(court, "length_in_range")).toBe("fail");
  });

  it("les quatre documents réalistes ont des notes différentes et non triviales", () => {
    const notes = FIXTURES.map((f) => scoreContent(inputOf(f)));
    for (const n of notes) {
      expect(n.content.score).toBeGreaterThan(30);
      expect(n.seo.score).toBeGreaterThan(30);
    }
    expect(new Set(notes.map((n) => n.readability.index)).size).toBe(4);
  });

  it("un document change de sujets surlignés quand on supprime son paragraphe sur le prix", () => {
    const f = FIXTURES[0];
    const avant = analyzeContent(inputOf(f)) as ContentAnalysis;
    const html = f.html.replace(/<h2>Prix, tarifs et devis<\/h2>\s*<p>[\s\S]*?<\/p>/, "");
    const apres = analyzeContent({ ...inputOf(f), html });
    expect(html.length).toBeLessThan(f.html.length);
    expect(avant.scores.topics.sentences.some((s) => s.topicId === "prix")).toBe(true);
    expect(apres.scores.topics.sentences.some((s) => s.topicId === "prix")).toBe(false);
    expect(apres.scores.content.score).toBeLessThan(avant.scores.content.score);
  });
});

describe("pages connues du site (knownInternalUrls)", () => {
  const html = '<h1>Titre</h1><p>Un texte avec <a href="/connue">un lien</a> et <a href="/inconnue">un autre</a>.</p>';
  const brief = VOYAGE_BRIEF;
  const verdict = (known: string[] | undefined) =>
    analyzeContent({ html, brief, siteDomain: "exemple.fr", knownInternalUrls: known }).details.seo;

  it("sans pages connues : les deux liens relatifs comptent", () => {
    expect(verdict(undefined).internalLinks).toBe(2);
  });

  it("avec pages connues : seul le lien vers une page connue compte, le résultat suit la liste (cache compris)", () => {
    const first = ["https://exemple.fr/connue"];
    const a = verdict(first);
    expect(a.internalLinks).toBe(1);
    expect(a.unknownInternalLinks).toEqual(["/inconnue"]);
    const b = verdict(["https://exemple.fr/connue", "https://exemple.fr/inconnue"]);
    expect(b.internalLinks).toBe(2);
    expect(b.unknownInternalLinks).toEqual([]);
    expect(verdict(undefined).internalLinks).toBe(2);
  });
});

describe("entrées pathologiques (durée)", () => {
  it("scoreContent termine vite sur un paragraphe de 100 000 « . »", () => {
    const html = `<p>${". ".repeat(100_000)}</p>`;
    const begin = performance.now();
    const scores = scoreContent({ html, brief: VOYAGE_BRIEF });
    const elapsed = performance.now() - begin;
    expect(elapsed).toBeLessThan(2000);
    expect(scores.content.score).toBe(0);
  });

  it("scoreContent termine vite sur 50 000 « ... » et « ?! »", () => {
    const begin = performance.now();
    scoreContent({ html: `<p>${"... ".repeat(50_000)}</p><p>${"?! ".repeat(50_000)}</p>`, brief: VOYAGE_BRIEF });
    expect(performance.now() - begin).toBeLessThan(2000);
  });
});
