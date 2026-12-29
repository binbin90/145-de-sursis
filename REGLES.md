# 1:45 DE SURSIS — Spécification de référence (`REGLES.md`)

Ce document est la source de vérité du projet **1:45 DE SURSIS**. Toute modification dans `server.js` ou `public/index.html` doit respecter ces règles, la bible DA et les consignes anti-triche.

---

## PARTIE 1 : Règles du jeu

### 1. Architecture, capacité et admin

**Joueurs**
* **6 à 20 joueurs** au lancement, chacun sur son téléphone.
* Code de salle, actions simultanées et écrans de couverture identiques.
* Palette sombre pour éviter les reflets en soirée.
* Synchronisation par horodatage serveur (`endsAt`) et reconnexion automatique (voir partie 2, section 7).

**Menu admin (lobby)**
* Répartition sur mesure du nombre de Complices (0 à 5) et de Détectives (0 à 5) selon l'effectif.
* Interrupteur **Mode Spectateur Révélé** (ON/OFF) : autorise ou non les morts à voir les rôles et les paris secrets (via un dossier spectateur sombre repliable), sans aucun pouvoir ni interaction, pour limiter le caftage IRL.
* Interrupteur **Manche spéciale à 5 joueurs** (ON/OFF) : active ou non la manche spéciale lorsqu'il reste exactement 5 joueurs.
* Bouton d'expulsion (`✕`) pour retirer un joueur hors ligne / fantôme dans le lobby ou pendant le questionnaire.
* Lien d'invitation (`?room=CODE`) et rappel des règles.

**Questionnaire de départ (avant la manche 1)**
* Indépendant à chaque partie : 8 nouvelles questions tirées à chaque lancement (4 Déduction / IRL et 4 hors-Déduction). Aucune réponse n'est réutilisée d'une partie à l'autre.
* Double utilité :
  * alimenter la banque d'indices du Tueur (les 4 réponses hors-Déduction pour l'indice public du débat, les 4 réponses Déduction / IRL pour l'indice privé payé en Bouclier et déclenché par la Cible) ;
  * servir de base au duel 1v1 en cas d'égalité finale.
* Règle d'UX : réponses courtes et fermées pour ne pas freiner le lancement dans le lobby.

**Règle d'élimination :** un joueur mort perd tout pouvoir et passe en mode spectateur (silencieux).

**Bouclier de départ :** tous les joueurs commencent avec 1 Bouclier. Plafond strict de 3 ; tout gain qui dépasserait 3 est perdu.

### 2. Rôles, seuils et boucliers

| Élément | Règle | Seuil / plafond |
| :--- | :--- | :--- |
| **Complice** | Connaît le Tueur (et les autres Complices) et le défend ; tombe avec lui s'il est démasqué. Ne gagne jamais de Bouclier (son pari secret est une couverture sans gain). | 0 à 5, actif dès 6 joueurs (désactivé sous 6 joueurs en vie). |
| **Détective** | Scanne un joueur pendant l'ouverture pour voir son rôle (libre d'aider ou non). Éliminé si le Tueur le démasque pendant sa chasse. | 0 à 5, actif dès 6 joueurs (désactivé sous 6 joueurs en vie). |
| **Tueur (standard 6+)** | Choisit 1 Cible. Ne gagne pas de Bouclier en survivant. Exclu des paris secrets. Peut tenter une chasse au Détective pendant le verdict (réussie s'il désigne n'importe quel Détective actif). | 1 par manche, actif dès 6 joueurs. |
| **Civil** | Déduit l'identité du Tueur grâce aux indices et au débat. Peut parier en secret à la sentence pour gagner +1 Bouclier (plafonné à 3). | Joueurs restants. |
| **Tueur (manche spéciale à 5)** | Choisit 2 cibles ; les 5 joueurs vivants votent pour éliminer l'une des 2 (le Tueur et les 2 cibles votent). Le Tueur survit dans tous les cas. Débat raccourci à 45 s. Aucun Bouclier utilisable ni distribué, aucun indice. | Uniquement lorsqu'il reste 5 joueurs et si l'option admin est activée (désactivation temporaire des rôles spéciaux). |
| **Bouclier** | Visible sur le HUD de tous. Sert à la défense (0:00 → 0:15) ou à l'indice IRL privé (déclenché exclusivement par la Cible pendant le débat, puis consultable contre 1 Bouclier par les autres joueurs ; hors manche spéciale à 5). Toujours consommé dès qu'il est activé, même à vide. | Plafond 3. |

### 3. Déroulé d'une manche

**0. Révélation secrète des rôles (sans chrono — déclenché par l'hôte)**
* Avant chaque manche (juste après le questionnaire, après chaque récap et après une manche relancée par un Bouclier), un écran **Dossier confidentiel** s'affiche : la carte est masquée par défaut (appui pour révéler/masquer) et indique à chacun son rôle et ses alliés.
* L'hôte clique sur **« Lancer la manche »** quand toute la table est prête, afin que personne ne soit pris par le temps.

**1. Ouverture (20 s) : choix, scan et couverture**
* Le Tueur découvre son rôle et choisit sa Cible (ou 2 cibles lors de la manche spéciale à 5 joueurs).
* En parallèle, chaque Détective actif découvre son rôle, scanne un joueur et voit son rôle immédiatement.
* **Action obligatoire pour tous les autres :** chaque joueur sans rôle Tueur ou Détective sélectionne 1 joueur (leurre / pré-pari sans effet immédiat) pour garder la même gestuelle et masquer qui pianote.
* **Anti-spoiler :** la Cible ne sait pas encore qu'elle est visée.
* Ne jamais afficher de compteur de joueurs prêts ni terminer la phase en avance.

**2. Manche (1 min 45) : boucliers puis débat**
* **0:00 → 0:15, fenêtre Bouclier**
  * Hors manche spéciale à 5 joueurs, **action obligatoire pour tous** : chacun choisit **« Protéger »** ou **« Passer »** avec le même bouton et le même retour visuel et sonore (couverture anti-triche).
  * Tout Bouclier activé est **définitivement consommé**, même si le joueur n'était pas la Cible.
  * Verrouillage synchronisé à 0:15.
* **0:15 → 1:45, débat (1 min 30)**
  * La Cible découvre qu'elle est visée.
  * Affichage des joueurs ayant posé un Bouclier, avec un écran de suspense si la Cible est protégée.
  * **Court-circuit si la Cible est protégée :** la manche est relancée immédiatement (zéro vote, zéro pari, pas d'élimination) et **tous les rôles sont redistribués** (retour par le Dossier confidentiel, lancé par l'hôte). Les Boucliers dépensés à 0:00 → 0:15 restent consommés.
  * Hors manche spéciale à 5 joueurs : révélation publique d'1 réponse du Tueur parmi ses 4 questions hors-Déduction.
  * En manche spéciale à 5 joueurs : débat court de **45 s** (sans Boucliers ni indices).
  * **Option Bouclier → indice IRL privé (hors manche spéciale à 5 joueurs) :**
    * **Déclenchement exclusif par la Cible :** pendant le débat, seule la Cible peut dépenser 1 Bouclier pour révéler 1 réponse du Tueur dans la catégorie Déduction / IRL. L'indice s'affiche **en privé et silencieusement** sur son seul écran (zéro son global) : libre à elle de le partager, de mettre la pression ou de mentir à la table. Personne ne peut déclencher cet indice à sa place.
    * **Consultation par les autres joueurs :** **uniquement une fois l'indice déclenché par la Cible**, un bouton se débloque sur l'écran de tous les autres joueurs. Chacun peut alors dépenser à son tour 1 Bouclier pour consulter **ce même indice** en privé et en silence (zéro son global), afin de vérifier si la Cible dit la vérité ou bluffe et d'affiner son Pari Secret.
  * Bouton buzzer pour la Cible afin de couper plus tôt si elle a trouvé.
  * Montée audio dans les 15 dernières secondes.

**3. Verdict (20 s) : accusation, paris et chasse au Détective**
* **Cas standard (6 joueurs et plus)**
  * La Cible verrouille qui est le Tueur.
  * En parallèle, les civils placent leur Pari Secret sur le Tueur (**gain de +1 Bouclier uniquement**, plafonné à 3, sans immunité). Le Tueur et les Complices voient un faux écran identique avec une sélection neutre sans effet.
  * **Option risquée du Tueur :** il peut tenter de désigner un Détective. S'il vise n'importe quel Détective actif, ce Détective est éliminé ; s'il se trompe, le Tueur est éliminé **et ne gagne pas de Bouclier** même si la Cible s'est trompée.
* **Manche spéciale (5 joueurs) :** **les 5 joueurs vivants votent** entre les 2 cibles pour éliminer l'une d'elles (le Tueur et les 2 cibles inclus ; le Tueur survit).

**4. Résolution et récap (cible DA : 3 s)**
* **Cas standard**
  * **Accusation juste :** le Tueur est éliminé (ainsi que tous ses Complices avec lui) ; la Cible gagne +1 Bouclier (plafonné à 3).
  * **Accusation fausse :** la Cible est éliminée ; le Tueur survit sans gain de Bouclier.
  * **Pari Secret juste (civils) :** +1 Bouclier (plafonné à 3, sans immunité).
  * **Chasse au Détective :** si le Tueur a tenté et désigné un Détective actif, ce Détective est éliminé ; s'il s'est trompé, le Tueur est éliminé (s'il ne l'était pas déjà) et ne gagne aucun Bouclier.
  * **Double KO :** uniquement si la Cible accuse juste le Tueur **et** que le Tueur réussit sa chasse en démasquant un Détective actif lors du même verdict. *(Si la Cible se trompe et que le Tueur rate sa chasse : double élimination sans gain de Bouclier pour le Tueur.)*
* **Manche spéciale (5 joueurs) :** la cible majoritaire est éliminée.
* Redistribution des rôles à la manche suivante (**y compris après une manche relancée sur Bouclier**).

### 4. Fin de partie et départage (duel 1v1)

1. **Passage par la manche spéciale (optionnelle) :** lorsqu'il reste 5 joueurs et que l'option admin est activée, la manche spéciale se joue (45 s, 5 votes, sans Boucliers ni indices) et élimine 1 joueur.
2. **Poursuite à 4 et à 3 joueurs :** la partie continue normalement à 4 puis à 3 survivants jusqu'à ce qu'il ne reste plus que **2 joueurs** (ou moins en cas d'élimination groupée).
3. **Critère principal :** parmi les survivants restants (2 joueurs), celui avec le plus de Boucliers remporte la partie.
4. **Égalité (duel 1v1) :** duel sur 1 question du questionnaire remplie par l'autre joueur (chacun doit deviner la réponse de l'autre). Si les deux ont juste, le plus rapide l'emporte. Un récap s'affiche entre chaque manche de duel si personne n'a gagné.
5. **Clôture :** titres humoristiques calculés sur les votes, le chrono et les réponses.

### 5. Rappels de règles

* **Double KO :** conservé uniquement si l'accusation juste du Tueur et la chasse au Détective réussie (n'importe quel Détective actif) tombent sur le même verdict.
* **Annulation sur Bouclier :** court-circuit avant le verdict, avec zéro vote, paris annulés et manche relancée.
* **Consommation à vide :** un Bouclier activé entre 0:00 et 0:15 est toujours dépensé, même si le joueur n'était pas visé.
* **Plafond Boucliers :** strictement 3 (le 4e gain est perdu) ; aucune immunité accordée par le Pari Secret.
* **Complice :** aucun gain de Bouclier ; il ne défend le Tueur que pour rester en vie. À grand nombre de joueurs (jusqu'à 20), l'élimination groupée du Tueur et de ses Complices accélère volontairement la partie.
* **Couverture anti-triche :** faux écrans identiques et sélections neutres sans effet pour le Tueur, les Complices et les non-rôles à l'ouverture ; action obligatoire identique (« Protéger » / « Passer ») pendant la fenêtre Bouclier ; indice IRL déclenché exclusivement par la Cible, puis déblocable contre 1 Bouclier en privé et en silence par les autres joueurs.

---

## PARTIE 2 : Bible DA

### 1. Palette et règles anti-triche

* **Fond :** noir mat `#09090B` (surfaces des cartes `#14141C` maximum).
* **Accent unique** (tension, chrono, actions clés) : rose néon `#FF2E93`.
* **Neutre** (texte, pseudos, infos) : blanc cassé / gris clair.
* **Règles d'or IRL :**
  * luminosité et gabarit identiques sur tous les téléphones ;
  * zéro grand aplat lumineux (pas de reflet qui trahit un rôle dans le noir) ;
  * zéro dégradé arc-en-ciel ;
  * zéro ombre portée lourde : filets de 1 px et contraste franc.

### 2. Parcours d'entrée et intro

1. **Connexion :** fond noir, titre « 1:45 DE SURSIS » en rose avec finitions blanches, code de salle + pseudo, puis lobby immédiat.
2. **Lobby :** titre, joueurs connectés (6 à 20), menu admin (répartition Complices / Détectives, interrupteur Spectateur Révélé ON/OFF, rappel des règles).
3. **Lancement synchro (~3 s) :**
   * signal serveur (`endsAt`), puis chute du chrono de 1:45 à 0:20 ultra rapide ;
   * freinage jusqu'à 0:03, 3 ticks + sub-grave à 0:00 ;
   * filet rose horizontal de 1 px, puis Ouverture (20 s).

### 3. Identité visuelle (fusion de 4 pistes)

* **Base — salle d'interrogatoire :** micro-grille à 4–6 %, cartes chamfer (coins coupés), chrono tabulaire avec pointillés.
* **Typo et accents — ticket / corde raide :** monospace ou display condensée, séparateur pointillé, tampons diagonaux sur verdict / relance.
* **HUD et tension — radar / cible brute :** anneau fin autour du chrono, croix discrètes, buzzer plein rose uniquement quand il est actif.
* **Micro-glitch — VHS sombre :** limité au freinage et à 0:00 (décalage de 2–3 px bref, jamais en continu).

### 4. Sélections et composants (mobile-first)

* **Sélections (Ouverture / Verdict) :**
  * grille 2 colonnes (3 à partir de 12 joueurs) + bouton fixe VERROUILLER en bas ;
  * tap : 4 équerres roses (140 ms) ;
  * validation : onde de bordure (250 ms), puis verrouillage identique pour tous (leurres et faux écrans inclus).
* **Fenêtre Bouclier (0:00 → 0:15) :** 2 boutons d'action obligatoire (**« Protéger »** / « Passer ») au gabarit, au retour visuel et à l'écran d'attente strictement identiques pour tous.
* **Chasse au Détective :** même grille + interrupteur explicite « Ne pas tenter ».
* **Vote manche spéciale (5 joueurs) :** 2 gros blocs côte à côte.
* **Indice IRL :**
  * **chez la Cible :** bottom sheet sombre (2–3 cartes max), affiché en privé et en silence après activation ;
  * **chez les autres joueurs :** bouton de consultation (1 Bouclier) qui apparaît **uniquement** après le déclenchement par la Cible, affichant le même indice en privé et en silence dans le même bottom sheet sombre.
* **Anti-triche :** ordre des joueurs identique pour tous ; état d'attente figé identique après validation ; bouton de consultation de l'indice IRL présent avec le même gabarit pour tous les autres joueurs (Tueur et Complices inclus) afin de ne pas trahir les rôles.

### 5. Animations clés

* **0:15 (anti-spoiler) :** rideau de scan commun (300 ms).
* **Scan Détective :** balayage vertical unique (opacité ≤ 15 %).
* **Manche relancée (Bouclier) :** rewind (400 ms) vers 1:45.
* **15 dernières secondes :** bordure de 2 px qui pulse au rythme du tick (zéro stroboscope).
* **Verdict / Double KO / 1v1 :** tampon diagonal (`scale(1.18)` vers `1`), croix X (1,5 s) en Double KO, split-screen en cas d'égalité.

### 6. Direction sonore (100 % Web Audio API, zéro MP3)

* **Pas de musique en continu :** préserve le débat et évite l'écho multi-téléphones.
* **SFX :**
  * chute + 3 ticks (intro) ;
  * tap sec à 1200 Hz (ouverture / leurre) ;
  * clack triangulaire 320 → 640 Hz (validation obligatoire fenêtre Bouclier — **son strictement identique** pour « Protéger » et « Passer ») ;
  * sweep 180 → 55 Hz + vibreur (0:15) ;
  * indice IRL : **zéro son global** (déclenchement par la Cible et consultation par les autres joueurs purement visuels et silencieux) ;
  * pulse à 65 Hz accéléré (900 → 220 ms sur les 15 s finales) ;
  * kick sec (verdict / relance).

### 7. Fiabilité technique (mobile et soirée)

* **API Wake Lock :** empêche la mise en veille des téléphones (notamment iPhone) pendant la partie.
* **Reconnexion automatique :** stockage d'un jeton de session en local (`localStorage`) pour qu'un rafraîchissement, un changement d'application ou une micro-coupure réseau renvoie instantanément le joueur sur son rôle, son écran exact et l'état de la manche.
* **Synchronisation des chronos :** envoi par le serveur d'un horodatage de fin de phase (`endsAt`) à chaque étape plutôt qu'un simple décompte local, pour éviter toute dérive et garder verrouillages, ticks finaux et buzzer calés sur toute la table.

---

## PARTIE 3 : Banque de questions (`questions.json`)

La banque complète est stockée à la racine dans `questions.json` (hors du dossier `public/` pour ne pas être accessible directement par les joueurs).

* **`horsDeduction` (40 questions)** :
  * Bluff, attitude et jeu (10)
  * Quotidien, manies et micro-agacements (10)
  * Hot / Sexe (10)
  * Dilemmes moraux « Pour 1 million » — Oui / Non (10)
* **`deduction` (30 questions)** :
  * Déduction / IRL (30)

Ne jamais réutiliser les mêmes questions ni réponses d'une partie à l'autre.

---

## PARTIE 4 : Architecture et garde-fous techniques

### Structure du projet

```text
145-de-sursis/
├── server.js          # Serveur autoritaire Node.js (CommonJS) + Express + Socket.IO
├── questions.json     # Banque des 70 questions (hors public/)
├── REGLES.md          # Ce fichier (référence du jeu et de la DA)
├── package.json
├── package-lock.json
├── node_modules/      # Ne pas modifier
└── public/
    └── index.html     # Interface mobile-first, Web Audio API, Wake Lock, localStorage
```

### Stack et conventions

* **Runtime :** Node.js (CommonJS, `require`). Ne pas passer en ES modules sans demander.
* **Dépendances :** `express` et `socket.io` uniquement (pas de framework lourd ni de MP3).
* **Tests locaux multi-onglets :** le paramètre d'URL `?p=1` … `?p=6` isole les clés `localStorage` pour simuler plusieurs téléphones sur un même navigateur. Ne pas le supprimer.
* **Serveur autoritaire (zéro fuite) :** ne jamais envoyer l'état brut de la salle à tous les clients. Chaque joueur reçoit uniquement ce que son rôle a le droit de voir via `buildStateForPlayer(room, viewer)`. Ne jamais exposer les `sessionId`, le `killerId` ou le `targetId` avant la phase autorisée.
* **Décodage audio iOS :** conserver le déverrouillage d'`AudioContext` sur les interactions tactiles.

### Finitions et cas limites suivis

* **Égalité à 5 joueurs :** avec 5 votants (Tueur + 2 cibles inclus), une égalité `2–2` reste possible si un joueur ne vote pas à temps. Gérée par départage aléatoire dans `server.js`.
* **Saut direct vers la fin de partie :** si une élimination groupée (Tueur + Complices) fait passer la table directement à `2` survivants ou moins, la fin de partie (classement / duel) démarre directement.
* **Rappel des règles & PWA :** intégrés (`manifest.json` + `icon.svg` + bottom sheet règles dans le lobby).
* **Durée du récap :** la bible indique 3 s (actuellement `4500` ms dans `server.js` pour laisser le temps de lire).
* **Finitions DA implémentées :** intro radar synchronisée (`endsAt` + laser `1 px`), 4 équerres roses au tap (`140 ms`), onde de bordure à la validation (`250 ms`), rideau de scan à `0:15` (`300 ms`), rewind animé (`400 ms`), anneau SVG autour du chrono, croix X (`1,5 s`) sur Double KO, split-screen duel et dossier spectateur sombre repliable.
