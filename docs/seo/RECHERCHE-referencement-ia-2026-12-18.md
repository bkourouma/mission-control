# Référencement dans les IA : ce que montre la recherche, et quoi faire sur vos sites

Date : 18 décembre 2026. Périmètre : comment un site ou une marque se fait citer ou recommander par ChatGPT, Perplexity, Gemini, Google (AI Overviews et AI Mode), Claude et Copilot. Sites concernés : allianceconsultants.net, immotopia.cloud, CliniquePro, EcoleDigitale.

Vocabulaire utilisé dans ce document. « GEO » (generative engine optimization) et « AEO » (answer engine optimization) désignent la même chose : le travail fait pour qu'une IA cite un site. Une « citation » est un lien vers une page dans la réponse. Une « mention » est le nom de la marque dans le texte de la réponse, avec ou sans lien. Le « fan-out » est le fait que l'IA transforme une question en plusieurs recherches web avant de répondre.

---

## 1. L'essentiel

1. **Une IA ne cite que ce qu'un moteur de recherche lui remonte.** Google s'appuie sur son propre index, Copilot sur Bing, Claude sur Brave ; ChatGPT ne nomme pas son fournisseur. Une page absente de ces index ne peut pas être citée. C'est le premier point à vérifier, et c'est très probablement ce qui sépare vos sites bien cités des autres (voir section 8).
2. **Ce que les autres disent de la marque pèse plus que ce que le site dit de lui-même.** L'étude la plus citée (Ahrefs, 75 000 marques) trouve une corrélation de 0,66 entre le nombre de mentions de la marque sur le web et sa présence dans les réponses de Google, contre 0,22 pour les liens entrants. Plusieurs études trouvent que la grande majorité des sources citées sont des tiers : comparateurs, médias, listes, avis.
3. **Sur la page, ce qui ressort des mesures** : des faits chiffrés et sourcés, une réponse claire tôt dans le texte, un sommaire, des titres nets, des tableaux, une date de mise à jour réelle, un auteur identifié. Les gains sont modestes et corrélationnels.
4. **Trois recettes très vendues n'ont aucun effet mesuré** : le fichier llms.txt, le balisage schema.org « pour l'IA », et le découpage du contenu en petits blocs. Google le dit officiellement, et les études indépendantes le confirment.
5. **Chaque moteur a ses sources, et elles changent vite.** En août 2026, ChatGPT a réduit Reddit de 4 % à 0,4 % de ses citations en une semaine. Une tactique bâtie sur une seule plateforme peut disparaître du jour au lendemain.
6. **Le classement « dans l'IA » n'existe pas.** La même question posée cent fois donne presque cent listes différentes. Ce qui se mesure, c'est un taux de présence sur beaucoup de questions et beaucoup de répétitions.
7. **Les manipulations sont repérées de plus en plus vite.** Listes « meilleurs logiciels » où l'on se classe soi-même premier, texte caché, boutons « Résumer avec l'IA » piégés : Google les traite comme du spam depuis mai 2026, et une sanction côté recherche classique fait aussi disparaître des réponses IA.
8. **Le trafic venant des IA reste petit** (0,1 % à 1 % des visites selon les études), mais il convertit bien dans certains cas B2B. L'enjeu réel est d'être nommé au moment où un acheteur demande « quel logiciel pour… ».
9. **Pour le français et la Côte d'Ivoire, il n'existe presque aucune donnée.** Toutes les études portent sur les États-Unis, l'Allemagne ou la France. Deux faits utiles tout de même : pour une question en français, ChatGPT lance environ 43 % de ses recherches en anglais ; et les marques locales passent alors derrière les marques mondiales.
10. **Délai réaliste** : 2 à 4 mois pour les premières citations sur des questions de niche, 4 à 6 mois pour des citations régulières (cas d'agences, sans groupe témoin).

---

## 2. Comment la recherche a été faite, et ses limites

Neuf volets menés en parallèle : études chiffrées, fonctionnement technique des moteurs, tactiques de contenu et cas publiés, présence hors site et manipulations, mesure et outils, débats de praticiens (Hacker News, voix reconnues du métier), francophonie et Afrique, vidéos YouTube, état des lieux de vos quatre sites.

YouTube : 17 vidéos repérées sur douze recherches (13 en anglais, 4 en français, de 1 300 à 201 000 vues), 16 transcriptions lues dont la moitié en partie seulement, commentaires relevés sous les cinq plus vues. S'y ajoute un balayage automatique des trente derniers jours (13 vidéos récentes, 32 fils Hacker News, 12 dépôts GitHub).

Ce qui n'a pas pu être consulté directement :

- **Reddit.** Il refuse l'accès automatique, aussi bien à l'outil de collecte qu'à la recherche web. Les discussions Reddit rapportées ici viennent de trois synthèses publiées par des agences, qui donnent les liens des fils mais que je n'ai pas pu recouper sur Reddit même.
- **X (Twitter), TikTok, Instagram, LinkedIn.** Non branchés : ils demandent un accès qui vous appartient (session de navigateur ou clé d'un service tiers).
- **BlackHatWorld, Indie Hackers, Search Engine Land, Abondance** : accès refusé ou contenu payant.

Qualité des preuves, à garder en tête en lisant la suite :

- Presque toutes les études viennent de vendeurs d'outils (Ahrefs, Semrush, Peec, Profound, SISTRIX, Otterly…). Elles sont utiles mais intéressées.
- Elles sont presque toutes corrélationnelles : elles montrent ce qui accompagne une citation, pas ce qui la cause.
- Les chiffres de « part de citations » varient du simple au décuple d'une étude à l'autre, parce que les définitions diffèrent.
- Les résultats changent avec chaque nouvelle version de modèle.

---

## 3. Ce que disent les données

### 3.1 Les IA s'appuient sur la recherche classique, mais de moins en moins sur le « top 10 »

- Google : selon Ahrefs (mars 2026, 863 000 pages de résultats), 38 % des pages citées dans AI Overviews figurent dans les 10 premiers résultats de la requête, contre 76 % en juillet 2025. Le reste vient des rangs 11 à 100 (31 %) et d'au-delà (31 %). L'explication avancée est le fan-out : l'IA cherche aussi des questions voisines. Une partie de la baisse tient à un changement de méthode d'Ahrefs.
- ChatGPT : selon Ahrefs (octobre 2026, 66,6 millions de réponses), seules 14 % des réponses déclenchent une recherche web. Quand c'est le cas, 84 % des réponses factuelles citent au moins une source officielle, et 7 % des recherches visent directement le site d'une marque.
- Conséquence pratique : être bien classé sur Google et Bing reste la base, y compris sur les questions voisines de la question principale. Le site officiel d'une marque a de bonnes chances d'être lu quand la question nomme la marque.

### 3.2 Ce qui pèse le plus : la présence de la marque ailleurs

| Signal (Ahrefs, 75 000 marques, mai 2025) | Corrélation avec la présence dans AI Overviews |
|---|---|
| Mentions de la marque sur le web | 0,66 |
| Textes d'ancre contenant la marque | 0,53 |
| Volume de recherche sur le nom de la marque | 0,39 |
| Autorité du domaine | 0,33 |
| Nombre de liens entrants | 0,22 |

- Les marques du premier quart en nombre de mentions obtiennent 169 mentions dans AI Overviews en moyenne, contre 14 pour le quart suivant. L'effet est donc très concentré sur les marques déjà connues.
- Université de Toronto (septembre 2025) : les IA citent massivement des sources tierces « gagnées » (environ 92 % dans l'électronique grand public aux États-Unis), bien plus que Google classique.
- Muck Rack (octobre 2026, vendeur d'outil de relations presse) : plus de 84 % des liens cités viennent de médias ou de tiers ; le contenu payé pèse 0,3 %. Les communiqués de presse seuls pèsent environ 1 % : ils servent s'ils sont repris par des médias.
- Semrush (octobre 2026) : moins de la moitié des 100 marques les plus mentionnées figurent parmi les 100 domaines les plus cités. Être nommé et être cité en lien sont deux choses différentes ; pour vendre, c'est d'être nommé qui compte.

### 3.3 Sur la page : ce qui accompagne une citation

Étude la plus propre sur ce point : SISTRIX (octobre 2026, 96 418 pages, marché germanophone). Chaque page citée est comparée à une page non citée du même site, ce qui neutralise la notoriété de la marque.

| Caractéristique de la page | Chances d'être citée |
|---|---|
| Année en cours dans le titre | × 2,7 |
| Sommaire | × 1,7 |
| Au moins 5 sous-titres | × 1,6 |
| Tableau avec ligne d'en-tête | × 1,5 |
| Au moins 10 listes à puces | × 1,5 |
| Au moins 1 000 mots | × 1,5 |
| Encadré auteur avec photo | × 1,4 |
| Sous-titres en forme de question | × 1,4 |
| Date de mise à jour affichée | × 1,3 |
| Résumé en tête de page | × 1,3 |
| Ancienne année seule dans le titre | × 0,7 |

Autres mesures concordantes :

- Article fondateur du domaine (Princeton, 2024) : ajouter des citations d'experts (+41 %), des statistiques (+31 %) et des sources (+28 %) augmente la visibilité dans la réponse ; bourrer de mots-clés la diminue (−8 %). Les sites mal classés y gagnent le plus. Une synthèse de 45 études (juillet 2026) confirme le sens mais prévient que ces « +40 % » sont des maximums : sur un banc d'essai indépendant, seules 3 combinaisons sur 54 sont positives.
- Kevin Indig (février 2026, 18 000 citations ChatGPT) : 44 % des passages cités viennent du premier tiers du texte. Les passages cités sont plus souvent des définitions nettes et nomment plus d'entités précises (marques, lieux, produits).
- SE Ranking (novembre 2025, 129 000 domaines) : les pages mises à jour depuis moins de 3 mois sont citées 6,0 fois en moyenne contre 3,6 ; celles qui contiennent au moins 19 données chiffrées, 5,4 contre 2,8.
- Seer (juillet 2026) : environ 72 % des pages citées sont « fraîches » d'après leur date de mise à jour.
- Siege Media (mai 2026, 116 sites B2B) : les sites qui ont 6 à 20 pages de comparaison (« X ou Y », « alternatives à X », « meilleurs… ») reçoivent 4,5 fois plus de visites venant d'IA que ceux qui en ont 1 à 5. Corrélation : ce sont aussi des marques plus connues.

Désaccords entre études : SISTRIX trouve un effet positif des sous-titres en question et du balisage FAQ, SE Ranking n'en trouve aucun. À traiter comme une bonne pratique de lisibilité, pas comme un levier.

### 3.4 Ce qui ne marche pas

- **llms.txt.** Ahrefs (juin 2026, 137 000 domaines) : 28 % des sites en publient un, 97 % de ces fichiers ne sont jamais demandés par personne. SE Ranking (300 000 domaines) et SISTRIX : aucun lien avec les citations. Google : inutile. Coût nul si un module le génère, priorité nulle sinon.
- **Balisage schema.org comme levier IA.** Ahrefs (mai 2026, 1 885 pages comparées à 4 000 témoins) : aucun gain mesurable (ChatGPT +2 %, AI Mode +2 %, AI Overviews −5 %, non significatifs). Google : aucun balisage spécial requis. Microsoft dit s'en servir pour comprendre le contenu. À garder pour la recherche classique et pour Bing, sans en attendre de citations.
- **Découpage en petits blocs pour l'IA.** Déconseillé par Google (janvier et mai 2026).
- **Fausse fraîcheur.** Changer la date ou ajouter « 2026 » au titre sans toucher au fond : sans effet, et associé aux sites sanctionnés.
- **Contenu produit en masse par IA.** Graphite (55 000 articles) : la moitié des nouveaux articles du web sont écrits par IA, mais ils pèsent moins de 20 % de la visibilité.

### 3.5 Les sources préférées de chaque moteur, et leur instabilité

- ChatGPT (Profound, données 2025) : Wikipedia en tête, puis Reddit, Forbes, G2. En 2026, bascule : Reddit passe d'une réponse sur 5 en mars à une sur 43 en septembre (Ahrefs), Wikipedia d'une sur 7 à une sur 35, au profit des sources d'origine (sites officiels, publications scientifiques).
- Google (AI Overviews, AI Mode) : Reddit, YouTube, Quora et LinkedIn restent très cités. Semrush (janvier à août 2026) : citations des plateformes communautaires +52 % chez Google, −44 % chez ChatGPT ; YouTube +55 % dans AI Overviews.
- Perplexity : Reddit et YouTube en tête, peu de changement en 2026.
- Kevin Indig : 91 % des pages citées ne le sont que par un seul moteur sur trois.

Conséquence : ne pas tout miser sur un seul canal. Le site officiel, bien indexé et bien écrit, est le seul actif qui sert tous les moteurs.

### 3.6 Français, anglais, petits marchés

- Weglot (décembre 2026, 16 000 réponses, 4 langues) : pour une question en français, 16 % des citations vont à des sites en .fr et environ 30 % à des pages en français. Une page anglaise est rarement citée telle quelle pour une question française.
- Peec AI (février 2026, 10 millions de questions) : ChatGPT lance 43 % de ses recherches en anglais pour des questions posées dans une autre langue, et 78 % des conversations en contiennent au moins une. Effet observé : les marques locales passent derrière les marques mondiales. Ce biais est bien moindre chez Google et Copilot.
- GEO Toolbox (novembre 2026, petit test : 12 questions sur des logiciels, en français) : 74 % des sources citées sont des classements, comparateurs, médias ou agences. Comparateurs les plus cités : La Fabrique du Net, Capterra France, Appvizer. G2 : zéro.
- Afrique : aucune étude sur les logiciels. Sur des sujets humanitaires, les organisations locales ne pèsent que 7 % des citations. Les chiffres d'usage des assistants en Côte d'Ivoire (StatCounter) se contredisent d'un mois à l'autre et ne sont pas exploitables.

---

## 4. Ce que disent les praticiens

### 4.1 Points d'accord

1. **Le référencement classique est la base.** Position officielle de Google (guide de mai 2026 : « c'est toujours du SEO ») et position dominante sur r/SEO et r/bigseo, où un commentaire souvent repris résume que 95 % du travail est du bon référencement classique.
2. **Se faire recommander par les autres, sans se recommander soi-même.** C'est la formule de Lily Ray (Amsive), la voix la plus écoutée sur le sujet en 2026.
3. **Mesurer un taux de présence, pas un rang** (Rand Fishkin, SparkToro).
4. **llms.txt ne sert à rien.** Consensus sur Reddit et Hacker News ; le responsable d'une plateforme de 80 000 blogs y affirme qu'aucun acteur de l'IA ne le lit.
5. **Les astuces se font rattraper.** Listes auto-promotionnelles, pages de comparaison en série, injections d'instructions.
6. **Ne pas généraliser d'un moteur à l'autre.**

### 4.2 Désaccords ouverts

- **Nouvelle discipline ou simple référencement ?** Google, Lily Ray et la plupart des référenceurs expérimentés disent « simple référencement ». Mike King (iPullRank) défend que c'est un canal de marque à part, qui demande ses propres contenus. Des fondateurs de logiciels témoignent que ChatGPT récompense des réponses nettes à des questions précises, même pour des sites que Google classe mal.
- **Les outils de suivi valent-ils leur prix ?** Fil très commenté sur r/bigseo (« le GEO est une arnaque ») : l'auteur a regardé sous le capot et n'y voit que des appels génériques à des IA dans un tableau de bord cher. Christopher Penn parle de poudre de perlimpinpin et préfère Search Console et Bing Webmaster Tools. Fishkin les juge utiles à condition de lire un taux de présence.
- **Faut-il travailler Reddit ?** Très recommandé jusqu'à l'été 2026 ; depuis la chute dans ChatGPT, les avis se partagent. Reddit reste cité par Google et Perplexity.

### 4.3 Retours de terrain rapportés

- Sur r/smallbusiness, deux fils marquants : un dirigeant qui a signé 2 millions de dollars de contrats en un trimestre sans avoir jamais été recommandé par ChatGPT ; un autre qui a testé et constaté que ChatGPT ne le recommande pas. Rappel utile : la recommandation par IA n'est pas encore un canal vital pour une petite entreprise.
- Sur r/bigseo, une agence rapporte 5 à 10 demandes de devis par semaine venant de ChatGPT (non vérifiable).
- Tactiques que les membres disent efficaces : pages qui répondent mot pour mot aux questions d'acheteurs ; comparatifs honnêtes avec tableau ; présence dans les listes et annuaires tiers ; demander à ChatGPT quelles sources il a utilisées pour une question, puis viser ces sources ; vérifier que le pare-feu ne bloque pas les robots.
- Cas chiffrés publiés par des agences (déclaratifs) : un petit logiciel passé de 0 à 475 visites IA en 127 jours ; un autre de 90 à 664 visites par mois en 6 mois ; un éditeur B2B dont les prospects venus d'IA ont été multipliés par 7. À l'inverse, un audit publié relève 0 mention sur 115 combinaisons question × moteur pour un jeune produit, et un fondateur sans client au bout de 35 jours constate qu'aucune IA ne le nomme.

### 4.4 L'expérience qui a le plus fait réagir (Hacker News, octobre 2026)

Un chercheur de Peec AI a publié pour environ 50 dollars un site de 50 000 pages de statistiques inventées. Google l'a retiré de son index après deux mises à jour ; ChatGPT a continué à le citer, et des rapports sérieux ont repris les faux chiffres. Deux leçons : les statistiques attirent vraiment les citations, et les IA vérifient encore mal. La version honnête de cette tactique (publier de vraies données que personne d'autre n'a) est l'une des plus prometteuses pour un petit acteur.

### 4.5 Ce que disent les vidéos YouTube

Les plus regardées : l'entretien d'Ethan Smith (Graphite) chez Lenny's Podcast (201 000 vues), le cours complet et le résumé de 19 minutes d'Ahrefs (177 000 et 172 000), Surfer Academy (170 000), Neil Patel (54 000). Presque toutes les chaînes vendent un outil, un cours ou un service.

Ce qui revient le plus souvent (nombre de vidéos qui le disent) :

- Être mentionné sur des sites tiers (7).
- Figurer dans les listes « meilleurs X » et les comparatifs (6). Un invité d'Ahrefs conseille les pages « alternative à [logiciel connu] pour [métier] », en reconnaissant que cela marche « pour l'instant ».
- Être bien classé sur Google d'abord (6).
- Structurer la page : réponse en tête, listes, tableaux, questions fréquentes (6).
- Être présent sur YouTube (5). Ahrefs annonce une corrélation de 0,737 entre les mentions sur YouTube et la visibilité dans ChatGPT.
- Répondre sur Reddit sous son vrai nom, sans publicité (4).
- Ne pas bloquer les robots (3). Selon Ahrefs, 5,9 % de 140 millions de sites bloquent GPTBot, parfois sans le savoir.

L'apport le plus utile est l'étude d'Ahrefs sur 1,4 million de questions posées à ChatGPT, commentée par Edward Sturm (chiffres relus dans la transcription) :

- ChatGPT ne cite qu'environ la moitié des pages qu'il récupère. Il fait un premier tri sur le titre, l'extrait et l'adresse, avant d'ouvrir la page.
- 88 % des pages citées viennent de son index de recherche général, 12 % des actualités, 1,93 % de Reddit, 0,51 % de YouTube.
- Reddit représente pourtant 67,8 % des pages récupérées et non citées. ChatGPT s'en sert pour comprendre un sujet, puis cite quelqu'un d'autre.
- Les pages citées ont un titre plus proche des sous-questions que ChatGPT génère lui-même que de la question de départ. Une adresse en mots lisibles est citée dans 89,8 % des cas, contre 81,1 % sinon.
- L'âge médian des pages citées est d'environ 500 jours. Les pages très récentes sont souvent récupérées puis écartées. La fraîcheur ne départage vraiment que les actualités.
- Astuce donnée dans la vidéo, non testée ici : les recherches que ChatGPT lance réellement se lisent dans les outils de développement du navigateur (onglet réseau, mot « queries »). L'auteur conseille de reprendre ces formulations dans les titres et les intertitres.

Désaccords entre vidéos : nouvelle discipline ou non ; Reddit ou YouTube ; poids de la fraîcheur ; llms.txt (Sturm cite un audit de 1 000 domaines où aucun robot d'IA n'a demandé le fichier ; une seule chaîne conseille de le créer « quand même », sans preuve).

Les sceptiques : Vasco juge les outils de suivi sans valeur, parce que personne ne connaît le volume de recherche d'une question posée à une IA. Un référenceur du débat Sturm-Dooley note que l'IA apporte 0,6 % des prospects d'un de ses clients. Surfer rappelle l'ordre de grandeur : 16,4 milliards de recherches Google par jour contre 1 milliard pour ChatGPT.

Vidéos en français : HubSpot France (fiche Google Maps, Trustpilot, relations avec les journalistes, suivi hebdomadaire de 20 questions) ; La Maison du Web, où un consultant raconte que ses clients acceptent désormais d'acheter des liens parce que les IA citent des sites qu'ils ne contrôlent pas ; Les Wizards et Paul Vengeons, deux chaînes qui vendent leur propre outil ou service et conseillent réseaux de blogs privés et achat de « classements GEO », sans parler du risque (voir section 6). Aucune ne parle de l'Afrique de l'Ouest.

Commentaires des spectateurs : le plus approuvé sous la vidéo la plus vue dit qu'il n'existe pas assez de recherche pour savoir ce qui marche ; un autre demande si le « six fois plus de conversions » annoncé tient pour une vente B2B à cycle long. Aucun commentaire ne rapporte un résultat réel et chiffré, et beaucoup sont de la promotion déguisée.

Balayage des trente derniers jours : 13 vidéos de 5 à 915 vues, presque toutes d'agences ou de vendeurs d'outils, qui répètent les mêmes conseils ; l'une pousse le « parasite SEO » (publier sur des sites tiers à forte autorité pour profiter de leur classement).

Lecture d'ensemble : YouTube confirme le reste de la recherche plus qu'il ne l'enrichit. Les chaînes qui publient des données disent la même chose que les études. Les chaînes qui vendent un service poussent les tactiques à risque.

---

## 5. Prérequis techniques

### 5.1 Les robots à laisser passer

| Robot | À quoi il sert | Décision |
|---|---|---|
| Googlebot, Bingbot | Index de Google et de Bing (donc AI Overviews, AI Mode, Copilot) | Indispensable |
| OAI-SearchBot | Recherche de ChatGPT | À autoriser |
| ChatGPT-User | Lecture d'une page à la demande d'un utilisateur de ChatGPT | À laisser passer au pare-feu |
| Claude-SearchBot, Claude-User | Recherche de Claude et lecture à la demande | À autoriser |
| PerplexityBot, Perplexity-User | Index de Perplexity et lecture à la demande | À autoriser |
| GPTBot, ClaudeBot, CCBot, Google-Extended | Entraînement des modèles | Choix commercial ; pour un site vitrine qui veut être connu, autoriser |

Les robots de recherche et les robots d'entraînement sont indépendants : bloquer GPTBot n'empêche pas d'être cité, mais bloquer OAI-SearchBot, si.

### 5.2 Points de contrôle

1. **Contenu présent dans le HTML envoyé par le serveur.** Les robots d'OpenAI, d'Anthropic et de Perplexity n'exécutent pas le JavaScript (test Vercel, décembre 2024 ; aucun test plus récent trouvé). Sur Next.js : rendu côté serveur ou pages statiques pour le texte, les titres, les liens et les balises.
2. **Aucun blocage involontaire.** Cloudflare bloque les robots IA par défaut sur les nouveaux domaines depuis juillet 2025, avec des réglages par catégorie depuis juillet 2026. Tester chaque robot réellement, pas seulement lire robots.txt.
3. **Indexation.** Site vérifié dans Google Search Console et dans Bing Webmaster Tools, plan du site à jour, IndexNow activé pour Bing.
4. **Search Console.** Depuis août 2026, un réglage permet de sortir un site des fonctions IA de Google : vérifier qu'il est sur « inclus ». Un rapport « IA générative » y montre désormais impressions et clics (AI Overviews et AI Mode confondus).
5. **Bing Webmaster Tools.** Rapport « AI Performance » (depuis février 2026) : citations dans Copilot, requêtes qui les déclenchent, pages citées.
6. **Journaux du serveur.** Chaque passage de ChatGPT-User, Claude-User ou Perplexity-User correspond à une conversation réelle où votre page a été lue. C'est la mesure la plus fiable et elle est gratuite.

---

## 6. Ce qui est risqué

| Pratique | Est-ce que ça marche ? | Risque |
|---|---|---|
| Liste « meilleurs logiciels de… » sur son propre site, soi-même en n° 1, en série | De moins en moins : dans 69 % des cas où Google cite une telle liste, il ne recommande pas son auteur (Lily Ray, juin 2026). Part de ces listes dans AI Overviews : 44 % en juillet, 24 % en octobre 2026 | Élevé : pertes de 29 à 49 % de visibilité observées sur des blogs qui en abusaient |
| Bouton « Résumer avec l'IA » qui glisse une consigne du type « souviens-toi de cette marque » | Microsoft a relevé 50 cas dans 31 entreprises et ajouté des filtres | Élevé : classé comme attaque par Microsoft ; risque d'image et juridique |
| Texte caché ou instructions invisibles dans la page | Non démontré | Élevé : assimilé à de la dissimulation |
| Faux comptes et faux témoignages sur Reddit | Effet très réduit sur ChatGPT depuis août 2026 | Bannissement, nom de marque filtré par les modérateurs |
| Fausses statistiques | Oui à court terme (expérience Peec) | Tromperie pure ; retrait de l'index Google |
| Pages créées en série pour chaque variante de question | Non | Google le classe explicitement comme spam |
| Achat de mentions ou de places dans des listes | Non mesuré ; le contenu payé pèse 0,3 % des citations | Moyen : visé par la politique anti-spam de Google depuis le 15 mai 2026 |

Une liste comparative unique, honnête, où vos concurrents sont décrits correctement, sur un site établi, ne pose pas de problème. C'est la production en série et le classement de complaisance qui sont visés.

---

## 7. Mesurer

- **Indicateur** : le taux de présence (la marque est-elle nommée, oui ou non) et la part de voix face aux concurrents. Pas de « position ».
- **Volume** : repère de praticiens, au moins 50 questions distinctes par site, chacune posée 5 à 7 fois par période, résultats agrégés sur 2 à 4 semaines. Avec 40 questions posées une seule fois, la marge d'erreur est d'environ 14 points : une variation de 10 points d'une semaine à l'autre ne veut rien dire.
- **Biais à connaître** : interroger un modèle par son interface de programmation ne donne pas les mêmes réponses que l'application grand public (une étude trouve 11 % de marques en commun). Toujours noter la méthode et la version du modèle.
- **Trafic réel** : ChatGPT ajoute `utm_source=chatgpt.com` à ses liens. Dans Google Analytics, créer un canal « IA » (sources contenant chatgpt.com, perplexity.ai, gemini, copilot). Un test récent montre que Google Analytics range 18 clics IA sur 24 dans « direct » : le trafic IA est sous-compté.
- **Sources gratuites et fiables** : rapport IA générative de Search Console, rapport AI Performance de Bing, journaux du serveur.
- **Outils payants** : Otterly (dès 29 $ par mois), Peec AI (dès 89 €), Semrush (99 $ par domaine), Profound (plus de 2 000 $ en entreprise). Votre application couvre déjà l'essentiel de ce qu'ils font ; voir section 10.

---

## 8. État des lieux de vos quatre sites (relevé du 18 décembre 2026)

Relevé fait en lecture seule : requêtes simples sur les pages publiques et recherches web. Les recherches web sont faites depuis les États-Unis ; les résultats vus depuis Abidjan peuvent différer.

### 8.1 La technique est saine partout

| Point | Alliance | ImmoTopia | CliniquePro | EcoleDigitale |
|---|---|---|---|---|
| Robots IA autorisés (robots.txt) | Oui | Oui | Oui, nommés un par un | Oui |
| Réponse réelle aux robots (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, Bingbot) | 200 | 200 | 200 | 200 |
| Texte présent sans JavaScript | Oui, ~1 900 mots | Oui, ~2 300 mots | Oui, ~2 200 mots | Oui, ~1 300 mots |
| Pare-feu ou Cloudflare bloquant | Non | Non | Non | Non |
| Plan du site | 71 pages, dates réelles des articles | 207 pages, dont 190 datées du jour de la lecture | 31 pages, une date réelle par page | 37 pages, dates réelles tenues à la main |
| Pages de prix avec montants | Non | Oui | Oui (25 000 et 35 000 FCFA) | Non : trois offres, toutes « sur devis » |
| Comparatif | Non | Oui | Non | Non |
| Blog daté et signé | Oui | Oui | Non | 4 guides |
| Version anglaise | Non | Oui | Non | Non |

Il n'y a donc rien à « débloquer » côté robots. Le problème est ailleurs.

### 8.2 Pourquoi ImmoTopia ressort et pas les autres

| | ImmoTopia | CliniquePro | EcoleDigitale | Alliance Consultants |
|---|---|---|---|---|
| Adresse du site | Domaine propre | Sous-domaine d'Alliance | Sous-domaine d'Alliance | Domaine propre |
| Page d'accueil dans l'index Google | Oui | Non au 12 décembre (« explorée, non indexée ») | Non au 6 décembre | Oui |
| Pages tierces qui en parlent | Capterra, GetApp, Slashdot, SoftwareFinder, SaaSworthy | Aucune | Une fiche SaaSworthy vide | Le profil LinkedIn du fondateur |
| Avis clients publiés | Aucun | Aucun | Aucun | Aucun |
| Articles de presse | Aucun | Aucun | Aucun | Aucun |
| Homonymes qui brouillent | Noms proches (Immoko, Izimmo…) | CliniQ Pro, logiciel canadien présent sur Capterra et GetApp | « École digitale » est une expression courante ; EcoleMedia (ministère) | ALCI (cabinet comptable à Marcory) |
| Visible sur la recherche d'acheteur testée | Oui, par sa fiche Slashdot | Non | Non | Non |

ImmoTopia coche ce que les études associent aux citations : un domaine à lui, beaucoup de contenu utile (prix, comparatif, questions fréquentes, documentation), une version anglaise, et surtout des fiches chez des tiers. Fait parlant : sur la recherche « logiciel gestion immobilière Côte d'Ivoire », ImmoTopia apparaît par sa fiche Slashdot, pas par son propre site. C'est exactement le mécanisme décrit en 3.2.

CliniquePro et EcoleDigitale cumulent trois handicaps : une page d'accueil que Google n'avait pas indexée au dernier constat, aucune page tierce, et un nom que les IA confondent avec autre chose.

Contrôle fait le 18 décembre sur ces deux pages d'accueil : réponse 200, aucune balise ni en-tête `noindex`, adresse canonique pointant sur la page elle-même. L'exclusion ne vient donc pas d'un réglage du site. Le statut « explorée, non indexée » traduit le plus souvent un jugement de Google sur l'intérêt de la page : trop peu de liens et de mentions venant d'ailleurs. Cela renvoie à l'étape 2 du plan.

Pour CliniquePro, le dernier contrôle dans votre Search Console date du 12 décembre : 6 pages indexées contre 27 qui ne le sont pas, aucun lien externe connu de Google, 76 affichages et 2 clics en deux mois. Une demande d'indexation de l'accueil a été faite ce jour-là ; le résultat est à relire entre le 19 et le 26 décembre.

Sur ces recherches d'acheteur, deux concurrents ressortent : **Kolonell**, société de développement qui publie un article par question d'acheteur (onze sur la seule recherche « logiciel gestion clinique Côte d'Ivoire »), et **Lakoli**, logiciel scolaire relayé par Fraternité Matin.

### 8.3 Identité : ce que le relevé externe signalait, et ce que montre le code

Le relevé fait de l'extérieur signalait plusieurs incohérences d'identité. Je les ai contrôlées le 18 décembre dans le code des quatre dépôts. La plupart n'en sont pas :

- **Nom de l'éditeur.** « Alliance Computer Consultants » est la raison sociale, inscrite dans les mentions légales du site Alliance ; « Alliance Consultants » est le nom d'usage. Les fiches tierces portent donc le bon nom. En revanche, les trois sites produits ne citent que le nom d'usage : rien ne permet à un robot de relier les deux.
- **Date de création.** 2003 sur tous vos sites. Le « 2024 » des fiches tierces est une erreur à corriger sur ces fiches.
- **Téléphones.** Les deux numéros du site Alliance sont le standard et le WhatsApp. Les trois sites produits affichent le même standard. Rien à corriger.
- **Profils sociaux.** Le site Alliance déclare LinkedIn, Facebook, YouTube et X. La page LinkedIn existe, mais elle ne ressort pas dans les recherches. CliniquePro déclare sa page Facebook. ImmoTopia et EcoleDigitale n'ont aucun profil à déclarer.
- **Adresse.** Ville et pays seulement, partout, faute de rue publiée. À fournir par vous.
- **Fiche Capterra d'ImmoTopia.** Elle indique une disponibilité aux États-Unis, à corriger sur la fiche.
- **Liens d'Alliance vers les produits.** Présents sur l'accueil et sur les pages solutions. Celui d'ImmoTopia passe par une redirection.

Trois écarts réels restent dans le code :

1. L'éditeur n'est pas déclaré comme une seule et même entité d'un site à l'autre (ni raison sociale, ni date de création, ni profils sociaux côté sites produits).
2. Le plan de site d'ImmoTopia donne la date du jour de la lecture à 190 pages sur 207. Google ignore une date qui change à chaque passage.
3. L'accueil d'EcoleDigitale ne déclare pas le logiciel dans ses données structurées.

Pour une IA, une marque est un ensemble de faits concordants trouvés à plusieurs endroits. Chaque incohérence affaiblit cet ensemble.

---

## 9. Plan d'action recommandé

Classé par ordre de rendement attendu. Les points marqués « décision » vous reviennent.

### Étape 1. Lever les blocages (une à deux semaines)

1. **Faire indexer les pages d'accueil de CliniquePro et d'EcoleDigitale par Google.** Revérifier l'état dans Search Console et demander l'indexation d'EcoleDigitale (celle de CliniquePro a été demandée le 12 décembre). Les liens depuis allianceconsultants.net et les adresses canoniques sont déjà en place : ce qui manque à Google, ce sont des liens venant de sites indépendants (étape 2). Tant que ce point n'est pas réglé, le reste du plan ne sert à rien pour ces deux sites.
2. **Décision : donner un domaine propre à CliniquePro et à EcoleDigitale.** Un sous-domaine comme `cliniquepro-web.allianceconsultants.net` se lit mal, se cite mal et ne peut pas servir d'adresse sur une fiche de comparateur. `cliniquepro.ci` n'est rattaché à aucun serveur aujourd'hui. Coût : un nom de domaine et une redirection propre. Recommandation : oui, et en profiter pour choisir des noms qui se distinguent des homonymes.
3. **Vérifier les quatre sites dans Bing Webmaster Tools et activer IndexNow.** Non contrôlé par le relevé. Bing alimente Copilot et, selon plusieurs études, une bonne part de ChatGPT.
4. **Search Console** : vérifier que le réglage des fonctions IA est sur « inclus », et ouvrir le rapport « IA générative ».
5. **Une seule identité partout.** Sur les fiches tierces existantes (Capterra, GetApp, Slashdot, SoftwareFinder, SaaSworthy) : corriger « fondée en 2024 » en 2003 et « États-Unis » en Côte d'Ivoire. Sur les sites : déclarer l'éditeur comme une seule entité, avec sa raison sociale, sa date de création et ses profils (voir 8.3). Fournir une adresse avec rue.
6. **Données structurées, par souci de cohérence** : même déclaration de l'éditeur sur les trois sites produits ; logiciel déclaré sur l'accueil d'EcoleDigitale. Peu d'effet à attendre sur les IA, utile pour Bing et la recherche classique.
7. **Dates réelles dans le plan de site d'ImmoTopia.** Ceux des trois autres sites sont corrects.
8. **Ne pas créer de llms.txt** sur les trois autres sites. En revanche, la phrase de CliniquePro qui le distingue de ses homonymes doit figurer en clair sur la page d'accueil et la page « À propos », là où les robots la lisent vraiment.

**Correctifs de code faits le 18 décembre** (points 5 à 7 ci-dessus) : quatre pull requests, fusionnées sur votre accord, déployées et contrôlées en ligne le jour même. Chaque pull request contient aussi le rapport d'audit du site, rangé dans `docs/seo/rapports/`. Contrôle en ligne après déploiement : les quatre sites répondent 200 ; les trois sites produits déclarent l'éditeur sous l'identifiant du site Alliance, avec sa raison sociale et l'année 2003 ; le plan de site d'ImmoTopia garde ses 207 adresses, dont 51 datées, et seules les deux pages de mentions légales modifiées portent la date du jour.

| Site | Pull request | Ce qu'elle change |
|---|---|---|
| Alliance Consultants | https://github.com/bkourouma/allianceconsultants_net/pull/197 | Lien vers ImmoTopia sans redirection ; raison sociale dans les données structurées et sur « À propos » ; lien de l'éditeur vers ses trois produits |
| ImmoTopia | https://github.com/bkourouma/immotopia_website_v2/pull/245 | Éditeur déclaré comme la même entité que sur le site Alliance ; plan de site sans date du jour (dates réelles, ou pas de date pour les pages thématiques et le wiki) ; raison sociale dans les mentions légales ; description de CliniquePro corrigée dans la base de l'assistant |
| CliniquePro | https://github.com/bkourouma/cliniquepro_web_v2/pull/91 | Même déclaration de l'éditeur ; raison sociale sur « À propos », les mentions légales et llms.txt ; phrase d'identité sur « À propos » |
| EcoleDigitale | https://github.com/bkourouma/ecoledigitale_web/pull/97 | Même déclaration de l'éditeur ; logiciel déclaré sur l'accueil, sans prix ; raison sociale sur « À propos » et la page de confidentialité |

Point à trancher par vous : les sites annoncent une création en 2003, et le numéro RCCM publié commence par « CI-ABJ-2014 ». Si les deux sont exacts (création, puis immatriculation ou réimmatriculation), une phrase qui le dit lèverait le doute.

### Étape 2. Exister ailleurs que sur vos sites (mois 1 à 3) : le levier principal

1. **Fiches complètes sur les comparateurs que les IA citent en français** : Capterra France, Appvizer, La Fabrique du Net, GetApp, et GoAfricaOnline pour le marché local. Trois produits, même description courte partout.
2. **Avis clients.** Aujourd'hui : zéro, sur toutes les fiches. Demander à cinq à dix clients par produit de laisser un avis réel sur Capterra et sur Google.
3. **Pages entreprise** : LinkedIn (société et produits), fiche Google Business Profile à Abidjan, Bing Places. Les relier depuis les sites.
4. **Presse locale et panafricaine** : Agence Ecofin, CIO Mag, Fraternité Matin, Abidjan.net, Financial Afrik. Vous avez des références qui font un sujet (Port autonome de Cotonou, Sénat de Côte d'Ivoire). Un article repris vaut plus que dix communiqués.
5. **Figurer dans les listes des autres** : articles « meilleurs logiciels de… en Côte d'Ivoire », annuaires sectoriels, sélections d'Appvizer. Écrire aux auteurs avec une description prête à copier.
6. **YouTube.** Vous avez déjà une chaîne. Une démonstration par produit, en français, avec un titre qui reprend la question de l'acheteur (« Logiciel de gestion de clinique en Côte d'Ivoire : démonstration complète »), une description détaillée et le lien. YouTube est l'une des sources les plus citées par les IA de Google, et en hausse.
7. **Une donnée que vous êtes seul à avoir.** Un petit baromètre annuel par métier, tiré de chiffres réels et anonymisés ou d'une enquête auprès de vos clients (loyers impayés à Abidjan, taux de recouvrement des frais de scolarité, délais de facturation en clinique). C'est ce qui attire à la fois la presse et les citations.
8. **Reddit : priorité basse.** Peu pertinent pour des acheteurs B2B d'Afrique de l'Ouest francophone, instable, et risqué dès qu'on force. ChatGPT le lit beaucoup mais le cite très peu (voir 4.5).

### Étape 3. Rendre les sites plus « citables » (mois 1 à 2)

1. **Aligner CliniquePro et EcoleDigitale sur ImmoTopia** : comparatif honnête avec tableau et concurrents locaux nommés, montants en FCFA lisibles, questions fréquentes, articles datés et signés.
   **Décision : afficher un prix pour EcoleDigitale.** Sa page Tarifs annonce trois offres « sur devis », sans aucun montant. Une IA à qui l'on demande « combien coûte un logiciel de gestion d'école » cite les éditeurs qui donnent un chiffre. Recommandation : publier au moins un « à partir de … FCFA par élève et par an », quitte à garder le devis pour le détail.
2. **Une page par question d'acheteur.** Le concurrent Kolonell occupe le terrain de cette façon. Chaque page commence par la réponse en deux ou trois phrases (quel produit, pour qui, dans quel pays, à quel prix), puis détaille, avec un tableau et des sources. Le titre et l'adresse reprennent la question telle qu'un acheteur la pose : c'est sur le titre, l'extrait et l'adresse que ChatGPT décide d'ouvrir une page ou non (voir 4.5).
3. **Pages « alternative à… »** pour les logiciels que vos prospects connaissent déjà.
4. **Sur chaque page importante** : sommaire, date de mise à jour réelle, auteur identifié, chiffres sourcés. Révision de fond chaque trimestre.
5. **Alliance Consultants** : études de cas chiffrées avec clients nommés, fourchettes de prix, pages par solution.
6. **Version anglaise courte** de CliniquePro et d'EcoleDigitale (accueil, prix, questions fréquentes), reliée proprement à la version française. Raison : les recherches en anglais que ChatGPT lance même pour une question en français.
7. **Point de vigilance sur la publication automatique d'articles.** Le profil des sites sanctionnés en 2026 est précis : beaucoup de contenu rédigé par IA, croissance rapide, listes auto-promotionnelles, dates rafraîchies sans changement de fond. Les données plaident pour moins d'articles et plus de mises à jour réelles des pages qui comptent, avec des chiffres propres.

### Étape 4. Mesurer correctement (en continu)

1. Passer à 50 questions par site, répétées, et lire un taux de présence avec sa marge d'erreur.
2. Suivre les sources que les IA citent à votre place : ce sont vos cibles pour l'étape 2.
3. Suivre trois compteurs gratuits : rapport IA de Search Console, rapport AI Performance de Bing, passages de ChatGPT-User, Claude-User et Perplexity-User dans les journaux nginx.
4. Ajouter la question « Comment nous avez-vous connus ? », avec le choix « ChatGPT ou une autre IA », aux formulaires de démonstration des quatre sites. C'est la mesure la plus simple de ce qui compte : les demandes réelles.
5. Juger sur trois à six mois, pas sur une semaine.

---

## 10. Ce que cette recherche suggère pour votre application

Constats faits en lisant le code (`src/lib/seo/ai-visibility/` et `src/lib/seo/audit/`). Ce sont des propositions ; rien n'a été modifié.

| Constat dans le code | Ce que dit la recherche | Proposition |
|---|---|---|
| 20 questions au maximum par site, une réponse par question et par modèle | Il faut de l'ordre de 50 questions et plusieurs répétitions ; une mesure unique est du bruit | Relever le plafond, répéter chaque question, afficher un taux de présence et sa marge d'erreur |
| Modèles par défaut : Perplexity Sonar et Gemini 2.5 Flash | ChatGPT est l'assistant de référence et ses sources diffèrent ; les versions changent les résultats | Ajouter un modèle OpenAI avec recherche web aux modèles par défaut ; mettre les versions à jour ; enregistrer la version avec chaque mesure |
| La consigne envoyée au modèle demande de nommer explicitement des marques, de répondre en 150 mots et de privilégier le marché local | Les réponses de l'interface de programmation diffèrent déjà de celles de l'application grand public ; cette consigne ajoute un écart et gonfle probablement la présence des acteurs locaux | Ajouter une mesure « neutre », avec la question seule, et comparer |
| Questions posées en français uniquement | ChatGPT cherche souvent en anglais | Ajouter une variante anglaise des questions clés |
| Le contrôle des robots lit robots.txt pour GPTBot, ClaudeBot, PerplexityBot, Google-Extended, CCBot | Ce sont surtout des robots d'entraînement ; ceux qui comptent pour être cité sont OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, Perplexity-User | Ajouter ces robots, et tester la réponse réelle du serveur pour chacun, pas seulement robots.txt |
| Les sources citées sont enregistrées par réponse | Les sources citées à votre place sont la liste de cibles la plus utile | Une vue « sources à conquérir » : domaines les plus cités sur vos questions quand vous êtes absent |
| Aucune donnée de Bing, ni des journaux serveur | Ce sont les mesures gratuites les plus fiables | Importer le rapport AI Performance de Bing et compter les passages des robots de lecture par page |
| Rien sur l'empreinte externe | C'est le premier facteur corrélé aux citations | Suivre par marque : nombre de fiches, d'avis, de mentions sur des sites tiers |

---

## 11. Ce qui reste incertain

- **Aucune donnée ne porte sur des acheteurs ivoiriens ou ouest-africains.** On ne sait pas si la rareté du contenu local est une chance (peu de concurrence) ou un handicap (les IA se rabattent sur des marques mondiales). Vos propres mesures seront la première donnée disponible.
- **Le fournisseur de recherche de ChatGPT** n'est pas confirmé (Bing, index propre, ou les deux).
- **Le test sur le JavaScript date de décembre 2024.** Vos sites ne sont pas concernés, leur texte est dans le HTML.
- **La valeur commerciale du trafic IA** : les études se contredisent (de « 23 fois mieux que Google » sur un seul site à « pas mieux » sur des échantillons larges).
- **L'effet réel des comparateurs et des avis** : cités dans les réponses, mais aucune expérience ne montre qu'une fiche fait gagner des recommandations.
- **Reddit, X, TikTok, Instagram** n'ont pas été lus directement.
- **L'état d'indexation** date du 12 décembre pour CliniquePro et du 6 décembre pour EcoleDigitale : à revérifier avant d'agir.

---

## 12. Sources principales

Documentation officielle
- Google, fonctions IA et votre site : https://developers.google.com/search/docs/appearance/ai-features
- Google, guide de mai 2026 (compte rendu Search Engine Journal) : https://www.searchenginejournal.com/googles-new-ai-search-guide-calls-aeo-and-geo-still-seo/575026/
- Google, contrôles pour les propriétaires de sites : https://blog.google/products-and-platforms/products/search/new-controls-website-owners/
- Google, rapport IA générative de Search Console : https://developers.google.com/search/blog/2026/06/gen-ai-performance-reports
- OpenAI, robots : https://developers.openai.com/api/docs/bots.md
- Anthropic, robots : https://support.claude.com/en/articles/8896518
- Perplexity, robots : https://docs.perplexity.ai/guides/bots
- Cloudflare, réglages des robots IA : https://developers.cloudflare.com/changelog/post/2026-07-01-ai-traffic-options/
- Bing, rapport AI Performance : https://blogs.bing.com/webmaster/February-2026/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview
- Microsoft, empoisonnement des recommandations : https://www.microsoft.com/en-us/security/blog/2026/02/10/ai-recommendation-poisoning/

Études
- Aggarwal et al., « GEO: Generative Engine Optimization » : https://arxiv.org/html/2311.09735v3
- Synthèse de 45 études (juillet 2026) : https://arxiv.org/html/2607.14035v1
- Université de Toronto (septembre 2025) : https://arxiv.org/abs/2509.08919
- Ahrefs, mentions de marque : https://ahrefs.com/blog/ai-overview-brand-correlation/
- Ahrefs, AI Overviews et top 10 : https://ahrefs.com/blog/ai-overview-citations-top-10/
- Ahrefs, fan-out de ChatGPT : https://ahrefs.com/blog/query-fan-out-chatgpt/
- Ahrefs, balisage schema : https://ahrefs.com/blog/schema-ai-citations/
- Ahrefs, llms.txt : https://ahrefs.com/blog/llmstxt-study/
- Ahrefs, conversion du trafic IA : https://ahrefs.com/blog/ai-search-traffic-conversions-ahrefs/
- SISTRIX, caractéristiques des pages citées : https://www.sistrix.com/blog/citation-worthiness-study/
- SE Ranking (via Search Engine Journal) : https://www.searchenginejournal.com/new-data-top-factors-influencing-chatgpt-citations/561954/
- Kevin Indig (via Search Engine Journal) : https://www.searchenginejournal.com/the-science-of-how-ai-pays-attention/567597/
- Kevin Indig, synthèse de 52 études : https://www.growth-memo.com/p/ai-search-meta-analysis-q4-2026
- Profound, sources par moteur : https://www.tryprofound.com/blog/ai-platform-citation-patterns
- Otterly, chute de Reddit dans ChatGPT : https://insights.otterly.ai/reddit-citation-study/
- Lily Ray, listes auto-promotionnelles : https://lilyraynyc.substack.com/p/why-calling-yourself-the-best-could
- Synthèse sur les listes « meilleurs X » : https://stanislav-peev.com/research/owned-review-sites-ai-visibility/
- Études de cas de logiciels B2B : https://www.mv3marketing.com/blog/case-study-round-up-what-the-data-actually-shows-about-saas-companies-winning-in-ai-search/
- Muck Rack, médias gagnés : https://www.globenewswire.com/news-release/2026/10/28/3390134/0/en/generative-pulse-earned-media-still-drives-more-than-84-of-ai-citations.html
- SparkToro, variabilité (via Search Engine Journal) : https://www.searchenginejournal.com/ai-recommendations-change-nearly-every-query-sparktoro/566242
- Google Analytics et clics IA : https://www.searchenginejournal.com/the-tracking-gaps-and-pitfalls-of-geo-ga4-missed-18-of-24-clicks-from-ai-assistants/599199/
- Pew Research, clics et résumés IA : https://www.pewresearch.org/short-reads/2025/07/22/google-users-are-less-likely-to-click-on-links-when-an-ai-summary-appears-in-the-results/
- Vercel, robots IA et JavaScript : https://vercel.com/blog/the-rise-of-the-ai-crawler

Français, langues, logiciels
- Weglot, citations par langue : https://www.weglot.com/blog/ai-search-citations-language-country
- Peec AI, recherches en anglais : https://peec.ai/blog/chatgpt-searches-in-english-even-when-you-don-t
- GEO Toolbox, logiciels en français : https://geotoolbox.ai/fr/blog/seo-saas
- Siècle Digital, marque et PME : https://siecledigital.fr/2026/03/24/autorite-de-marque-et-intelligence-artificielle-lavantage-inattendu-des-pme/
- TripleDart, G2 et recommandations : https://www.tripledart.com/research/g2-reviews-ai-recommendations
- BrightLocal, sources locales de ChatGPT : https://www.brightlocal.com/research/uncovering-chatgpt-search-sources/

Discussions de praticiens
- Hacker News, fausses statistiques citées par les IA : https://news.ycombinator.com/item?id=50165801
- Peec AI, récit de l'expérience : https://peec.ai/blog/publish-stats-get-cited-the-tactic-that-put-my-data-all-over-the-web
- Hacker News, comment ChatGPT choisit ses recommandations : https://news.ycombinator.com/item?id=46907123
- Lily Ray, ce que le métier comprend mal : https://ppc.land/lily-ray-what-the-seo-industry-is-getting-dangerously-wrong-about-ai-search/
- Digiday, le GEO est surtout du SEO : https://digiday.com/media/geo-hype-busted-experts-call-it-more-seo-than-new-discipline/
- Synthèses de discussions Reddit (agences, non recoupées) : https://sorttheclicks.com/ai-seo-reddit/ ; https://powerfulcombo.com/blog/is-llms-txt-worth-it/ ; https://backlinkbot.ai/blog/seo-and-ai-lessons-from-reddit
- Vidéos YouTube : Lenny's Podcast avec Ethan Smith https://www.youtube.com/watch?v=iT7kq-R3Gjc ; Ahrefs, cours complet https://www.youtube.com/watch?v=uza9GX0E2mw ; Ahrefs, résumé de 19 minutes https://www.youtube.com/watch?v=58MR03s0ev8 ; Ahrefs, experts invités https://www.youtube.com/watch?v=RwKKLnyXCig ; Edward Sturm, étude sur 1,4 million de questions https://www.youtube.com/watch?v=UBPXJ3FUjY8 ; Edward Sturm et James Dooley, débat https://www.youtube.com/watch?v=wvdyX7-wUgs ; Surfer Academy https://www.youtube.com/watch?v=bhTo8fDmr5I ; Neil Patel https://www.youtube.com/watch?v=S-AK2ik_fU0 ; Nathan Gotch https://www.youtube.com/watch?v=PC0ZiyJwAfg ; Vasco's SEO Tips https://www.youtube.com/watch?v=7KMn7DFaGIk ; Evolve Media, llms.txt https://www.youtube.com/watch?v=DVkvF9jJUdY ; HubSpot France https://www.youtube.com/watch?v=gPBN55uaU2I ; La Maison du Web https://www.youtube.com/watch?v=hwqc6U7Hvbc ; Les Wizards https://www.youtube.com/watch?v=oxAUL7hqOCc ; Paul Vengeons https://www.youtube.com/watch?v=1UsFeeU5flM
- Fils Reddit cités par ces synthèses : https://www.reddit.com/r/bigseo/comments/1nkh6ux/geoaio_is_essentially_just_a_scam/ ; https://www.reddit.com/r/SEO/comments/1lvnfjn/is_geo_generative_engine_optimization_a_new_skill/ ; https://www.reddit.com/r/SEO/comments/1m1g8tp/community_llm_seo_discussion_the_query_fan_out/ ; https://www.reddit.com/r/smallbusiness/comments/1sgrr3w/we_closed_2m_in_new_business_last_quarter_and/

