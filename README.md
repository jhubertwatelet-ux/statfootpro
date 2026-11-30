# PronoFoot — version gratuite

App web installable (téléphone) + extension Chrome (ordinateur). **0 € par mois.**

- **Données** : ESPN (matchs, résultats, classements, compos, blessés — source gratuite non officielle) et The Odds API (cotes Winamax, Unibet, Betclic, PMU, NetBet — 500 crédits/mois gratuits, répartis automatiquement sur le mois).
- **Mise à jour automatique** toutes les 20 min par GitHub Actions (gratuit), publication sur GitHub Pages (gratuit).
- **Modèle de Poisson**, probabilités du marché sans marge, écart, fiabilité, analyse courte, historique et taux de réussite.
- **Journal de paris** et limite mensuelle, stockés sur ton appareil (pense à les exporter dans Réglages).
- **Compétitions** : Ligue des champions, Ligue Europa, Conference League, Premier League, LaLiga, Bundesliga, Serie A, Turquie, Ligue 1.
- **Compos** (≈ 1 h avant) avec les **titulaires habituels absents** signalés, et **blessés** quand ESPN les publie.

## Mise en route (une seule fois)
1. **Clés gratuites**
   - https://www.football-data.org/client/register
   - https://the-odds-api.com (offre gratuite *Starter*)
2. **Dans ce dépôt GitHub**, va dans *Settings → Secrets and variables → Actions → New repository secret* et ajoute :
   - `FOOTBALL_DATA_KEY`
   - `ODDS_API_KEY`
3. Dans *Settings → Pages*, choisis **Source : GitHub Actions**.
4. Dans l'onglet *Actions*, ouvre « Mise à jour et publication », puis clique sur **Run workflow**.
5. L'app est en ligne sur **https://jhubertwatelet-ux.github.io/statfootpro/**.

## Installer
- **iPhone** : ouvre l'adresse dans Safari, puis *Partager → Sur l'écran d'accueil*.
- **Android** : ouvre l'adresse dans Chrome, puis *⋮ → Installer l'application*.
- **Extension Chrome (ordinateur)** :
  1. Télécharge le dossier `extension`.
  2. Ouvre `chrome://extensions` et active le *Mode développeur*.
  3. Clique sur *Charger l'extension non empaquetée* et choisis le dossier `extension`.
  4. Colle l'adresse de l'app dans l'extension.

## Budget des crédits de cotes (500 par mois en gratuit)
- La liste des cotes (1N2 et plus/moins) est relevée toutes les 8 h : environ 180 crédits par mois.
- Les cotes détaillées (avec « les deux équipes marquent », double chance, remboursé si nul) sont relevées une fois par match, 24 h avant : environ 200 crédits par mois.
- Sous 30 crédits restants, l'app arrête d'en dépenser et garde les dernières cotes connues.

Pour ajouter des championnats : *Settings → Secrets and variables → Actions → Variables*, variable `LEAGUES` = `FL1,PL,PD,SA,BL1,CL`. Plus il y a de championnats, plus les crédits partent vite.

Jeu responsable : Joueurs Info Service, 09 74 75 13 13.
