# Cadrage et Feuille de Route du Pilote SEO : CliniquePro

**Date de cadrage :** 6 novembre 2026  
**Site pilote retenu :** **CliniquePro** (`cliniquepro-web.allianceconsultants.net`)  
**Justification du choix :** L'identité produit est claire (logiciel de gestion clinique/médicale pour la Côte d'Ivoire et l'Afrique de l'Ouest), des pages commerciales ciblées existent déjà, et le volume initial permet de tester un cycle complet de mesure sans risque de saturation ni confusion avec d'autres branches d'activité.

---

## 1. Référence Initiale (Baseline au 06/11/2026)

Données réelles extraites de la base de production :
- **Clics GSC (28 jours) :** 2 à 4 clics
- **Impressions GSC (28 jours) :** 152 impressions
- **Mots-clés suivis :** 10 mots-clés suivis (`TRACKED`), 9 proposés (`PROPOSED`)
- **Mots-clés dans le top 100 :** 0 (d'où la position affichée de 100,0)
- **Santé technique de laboratoire :** 100 / 100 (30 avertissements, 7 remarques, 0 erreur bloquante)
- **Trafic GA4 :** 1 session enregistrée (collecte GA4 à stabiliser)

---

## 2. Pages Commerciales Cibles et Intentions

Deux pages prioritaires retenues pour les actions ciblées (aucun article de blog générique superflu) :

### Page Pilote 1 : L'Accueil Commercial Local
- **URL :** `https://cliniquepro-web.allianceconsultants.net/logiciel-gestion-clinique-cote-ivoire`
- **Intention de recherche :** Transactionnelle / Décisionnelle locale.
- **Requêtes cibles :**
  - *logiciel gestion clinique côte d'ivoire*
  - *logiciel cabinet médical abidjan*
  - *logiciel médical clinique privée abidjan*
- **Action éditoriale et technique :**
  1. Intégrer des captures d'écran réelles du logiciel (avec données fictives anonymisées).
  2. Illustrer le parcours opérationnel : Accueil patient → Dossier médical informatisé → Facturation assurances → Caisse journalière.
  3. Ajouter un bloc de réassurance sur les sauvegardes locales et expliciter les limites du mode hors connexion (sans fausse promesse d'indépendance totale au réseau).
  4. Balisage Schema.org `SoftwareApplication` complet avec devises en FCFA.

### Page Pilote 2 : Gestion des Assurances et Tiers-Payant
- **URL :** `https://cliniquepro-web.allianceconsultants.net/fonctionnalites` (ou section dédiée à la facturation assurance)
- **Intention de recherche :** Spécifique / Fonctionnelle B2B.
- **Requêtes cibles :**
  - *facturation assurance tiers payant clinique*
  - *gestion des prises en charge médicale côte d'ivoire*
- **Action :**
  1. Démontrer la gestion des conventions d'assurances (MUGEF-CI, CNAM, assurances privées ivoiriennes).
  2. Ajouter une FAQ structurée répondant aux questions des directeurs administratifs et financiers de cliniques.

---

## 3. Plan de Mesure des Conversions (Privacy-First)

Pour transformer les impressions en résultats commerciaux réels :
1. **Événements à instrumenter :**
   - Clic vers contact WhatsApp (`cta_whatsapp_click`)
   - Clic vers appel téléphonique (`cta_phone_click`)
   - Soumission validée du formulaire de demande de démonstration (`form_demo_submitted`)
2. **Règles de confidentialité strictes :**
   - **Aucune donnée patient ni médicale** n'est transmise aux traceurs analytics.
   - Aucun nom, email ou numéro de téléphone personnel dans les événements analytiques.
   - Déduplication côté client des clics répétés (anti-rebond de 2 secondes).

---

## 4. Routine Hebdomadaire du Propriétaire (45 min)

Chaque lundi matin :
1. **Vérifier la fraîcheur des données :**
   - Contrôler `/api/health` et vérifier que le worker tourne.
   - S'assurer que les dates Search Console couvrent la semaine précédente sans trou.
2. **Analyser les impressions réelles :**
   - Regarder dans Search Console les requêtes émergentes (même avec 5 ou 10 impressions).
   - Suivre les requêtes locales à fort potentiel commercial.
3. **Valider les propositions :**
   - Examiner les 2 recommandations prioritaires suggérées par Mission Control.
   - Valider la précision des mentions légales, médicales et tarifaires.
4. **Observer le déploiement réel :**
   - Vérifier la mise en ligne effective (SHA du commit sur le site vitrine).
5. **Jalons d'évaluation :**
   - **J+14 :** Vérifier l'exploration et l'indexation de la page enrichie dans Google Search Console.
   - **J+28 :** Observer les premières impressions sur les requêtes locales et le CTR.
   - **J+56 & J+90 :** Comparer les volumes de demandes de démonstration qualifiées reçues.
