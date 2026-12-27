'use strict';
/*
Tableau de bord : petit serveur local (127.0.0.1 seulement), sans dépendance.

  const { creerServeur } = require('./tableau/serveur');
  const tableau = await creerServeur({ port: 8155, surCommande: c => { … } });   // attention : await
  tableau.url            -> 'http://127.0.0.1:8155/'  (le port réel : si 8155 est pris, les suivants sont essayés)
  tableau.publier(etat)  -> envoie l'état à toutes les pages ouvertes (environ une fois par seconde ; plus souvent, seul le dernier part)
  await tableau.fermer() -> arrête tout, ne laisse rien tourner

══════════════ L'ÉTAT (exemple complet : exemple-etat.json) ══════════════
Règles générales
  - Toute part est un nombre de 0 à 1 (0.42 = 42 %). Toute durée est en secondes. Toute date est en ISO (new Date().toISOString()).
  - Ce qui n'est pas encore connu vaut null (jamais 0) : la page écrit alors « pas encore mesuré ». Une liste vide est permise partout.
  - Un champ absent ne casse rien : la page garde un texte vide honnête. L'état est envoyé en entier à chaque fois.
  - Les textes sont affichés tels quels, jamais lus comme du HTML.

phase       'demarrage' (lecture, mesure du PC…) | 'joue' | 'pause' | 'arret' | 'erreur'
message     phrase courte affichée en haut : « Lecture des données… », « Mesure du PC… », « Ils jouent », ou l'explication de l'erreur
avancement  0..1 pendant le démarrage si on le connaît, sinon null
progression { part: 0..1, etape: 'vies'|'apprendre'|'verifier' } où en est la génération en cours : ne recule jamais, repart à 0 à la suivante, ne bouge plus en pause
            null si aucune génération n'est en cours (premier examen, arrêt, erreur) ; absent avant la version 4.1.2 : pas de barre
jour        numéro de la journée en cours (1, 2, 3…) ; 0 avant la première
secondes    temps réel passé à apprendre depuis le tout début (pauses non comptées)
totaux      { vies, combats } depuis le tout début (ou depuis « tout effacer ») : c'est « ils apprennent depuis N vies »
remises     [ { jour, vies, date } ] chaque fois que les comptes ont été remis au niveau 1 à la demande ; la plus ancienne d'abord

vitesse     { combatsParSeconde, viesParHeure } mesurées maintenant ; null tant que rien n'est mesuré
puissance   { reglage: 'leger'|'normal'|'fond', coeurs (du PC), coeursUtilises, memoireGo (utilisée), persos (en même temps), raison: phrase }

record      le meilleur de tous les temps, ou null si personne n'a encore joué
  niveau, niveauPar      plus haut niveau atteint, et par qui
  carte                  nom ou coordonnées de l'endroit le plus avancé (texte) | null
  salle                  0 = jamais entré, 1 à 4 = salle du donjon la plus loin atteinte (4 = celle du Milimilou)
  boss                   true si Milimilou a été battu au moins une fois
  temps, tempsPar        meilleur temps pour le battre (temps de jeu simulé, depuis la naissance du perso), et par qui | null
  jour                   journée du record le plus avancé | null

etapes      le chemin dessiné en haut, dans l'ordre. Liste libre (3 à 9 étapes), la première est le départ, la dernière est Milimilou.
  cle       'depart','clef','entree','salle1','salle2','salle3','boss' (salleN = salle N réussie). Seules 'depart' et 'boss' sont obligatoires.
  nom       texte affiché
  vies      nombre de vies qui ont atteint cette étape depuis le début (0 = jamais)
  ici       nombre de persos dont c'est l'étape la plus avancée dans leur vie actuelle (un perso n'est compté qu'une fois)
  premier   nom du premier qui y est arrivé | null        jour : journée où c'est arrivé | null

reussite    résultats réels, à part des points, sur les dernières vies terminées ; null si aucune vie terminée
  surVies   nombre de vies regardées                      entres : combien sont entrés dans le donjon
  essais    combats livrés contre Milimilou               victoires : combien gagnés (une au plus par vie)
  tempsMoyen  temps moyen des victoires | null

courbes     une ligne par journée finie, de la plus ancienne à la plus récente
  { jour, heures (durée des vies de cette génération : ne comparer que des générations de même durée), zone: 'incarnam'|'toute' (absent = 'incarnam' ; deux zones ne se comparent pas non plus), niveauMoyen, niveauMax, gagnes: part des combats gagnés, cartes: cartes découvertes depuis le début, points: points moyens par vie, donjon: part des vies entrées dans le donjon, salles: [part ayant réussi la salle 1, 2, 3, 4], boss: part des vies qui battent Milimilou,
    classes: [numéros des classes cochées cette génération-là] (absent = les 12 ; deux choix différents ne se comparent pas) }

duree       { heures: durée choisie pour la prochaine génération, enCours: celle de la génération en cours, choix: [3,6,12,24,48,72], generationsParHeure: mesuré avec la durée en cours | null }

salles      le donjon, salle par salle, sur les vies de la dernière génération finie ; [] si aucune
  [ { salle: 1..4, monstres: [plus petit nombre rencontré, plus grand] | null, vies: vies qui s'y sont battues, reussies: vies qui l'ont passée, seul: { combats, gagnes }, groupe: { combats, gagnes } } ]     un combat livré à plusieurs compte une fois, dans « groupe »

zone        { choix: 'incarnam'|'toute' (pour la prochaine génération), enCours: 'incarnam'|'toute' (la génération en cours), donjonsDuBord: true si les quatre donjons d'autour d'Astrub sont ouverts (= zone 'toute') }
            'toute' = tout ouvert ensemble : Astrub, ses alentours et leurs donjons. La page ne propose d'ouvrir que si choix et enCours valent 'incarnam'.
            absent (état d'avant la version 4) : la page ne parle pas d'Astrub et montre Incarnam seul
regions     quatre lignes : [ { cle: 'incarnam'|'astrub'|'alentours'|'amakna', persos: nombre en ce moment, cartes: total, visitees, arrivees: part des vies de la dernière génération qui y sont allées | null, niveauArrivee: niveau moyen en y arrivant | null, premier: { nom, jour } | null } ]
            les salles d'un donjon comptent avec la région de sa porte (Champs : astrub ; Ensablé, Bouftous, Larves : alentours)
donjons     cinq, dans cet ordre : incarnam (4 salles), champs (7), ensable (9), bouftous (10), larves (8, sans clef : pas d'étape 'clef')
            [ { cle: 'incarnam'|'champs'|'ensable'|'bouftous'|'larves', nom, boss: nom du boss, ouvert, salles: [comme « salles », salle: 1..n], etapes: [comme « etapes » ; salle1..salle(n-1), la dernière est 'boss'], record: { salle, boss, temps, tempsPar, jour } | null } ]
            le premier est toujours celui d'Incarnam : mêmes salles et mêmes étapes que « salles » et « etapes ». La page ne propose de choisir que s'il y en a plus d'un d'ouvert.

voies       deux façons de vivre, chacune avec son cerveau de voyage (le cerveau de combat et les découvertes sont communs). « solitaire » : ne peut pas se grouper. « libre » : peut se grouper s'il veut.
  { solitaires: part voulue 0..100, specialiser: 0..80, solitaire: {…}, libre: {…} }     chaque voie :
  { persos, record, etapes, reussite, courbes (au plus 300, avec leur zone), salles, donjons : mêmes formes que ci-dessus, pour cette voie seulement,
    exploit: null | { salle, boss, temps (s, si boss), jour, equipe: [{ id, nom, classe, niveau }] }     le plus loin tout seul (solitaire : equipe = 1 perso) ; le plus loin à plusieurs (libre : toute l'équipe)
    classes: [ les 12 : { classe: 'Iop', persos (en ce moment), vies, niveauMoyen | null, salle (la plus loin où il s'est battu), boss: nombre de victoires, sallesMoyenne: salles passées par vie | null, avant: la même il y a 5 générations | null, tete: 1|2|3 si c'est une des classes préférées (elle vient de « note »), sinon null, joue: false si elle est décochée (ses chiffres datent alors de ses dernières vies ; absent = true),
      note: nombre | null (sert à trier : la meilleure en haut), meilleur: { type: 'donjon', cle, nom } | { type: 'niveau' } | null (où elle se place le mieux parmi les douze ; null = trop peu de vies),
      terrains: [ un par donjon ouvert, dans l'ordre de « donjons » : { cle, nom, boss, nombre: salles du donjon, entres: part de ses vies récentes où elle s'y est battue | null si aucune vie, salles: salles passées en moyenne quand elle y va | null si elle n'y est pas allée,
        victoires: part de ces vies-là où le boss tombe | null, battu: victoires depuis toujours, evite: true si elle y va moins en ce moment parce qu'elle y rate souvent } ] } ] }
  Sans terrains (avant la version 4.2), la page montre « sallesMoyenne » à la place des donjons.
  jouent: { choix: [numéros cochés pour la prochaine génération], enCours: [ceux de la génération en cours], noms: [les 12 noms, dans l'ordre des numéros] } ; absent (avant la version 4.3) : pas de cases à cocher
  tete vaut null partout tant que chaque classe n'a pas assez de vies (environ deux ou trois générations).
  Toutes les courbes donnent le même poids à chaque classe : changer la répartition ne les fait pas bouger. persos[].voie et fiche.voie : 'solitaire' | 'libre' | null (pas encore né)

plans       les plans de vie : où un perso met ses points et dans quel ordre il monte ses sorts, tirés au hasard puis transmis. Absent (avant la version 4.1) : la page n'en parle pas
  { neufs: part en % (0..60) des persos qui essaient un plan tout neuf ou varié,
    classes: [ les 12 : { classe: 'Féca', vies, niveau, salles (nombre et moyennes de toutes les vies récentes de la classe ; null si aucune), essayes: plans essayés depuis le début,
      plans: [ 3 au plus, le meilleur d'abord ; [] tant que rien n'est jugé : { stats: [['Force', 80], …] en %, du plus grand au plus petit, sorts: [['Coup Naturel', 5], …] (nom, jusqu'à quel niveau ; 5 au plus, dans l'ordre),
        vies, niveau, salles (vies entières qui l'ont suivi et leurs moyennes, null si aucune), combats: combats rejoués avec, victoires: part gagnée | null } ] } ] }
  Sous 20 vies entières, la page écrit « à confirmer » et ne compte pas ce plan dans sa phrase du haut.
tenues      ce que chaque classe a appris de l'équipement, en rejouant ses combats serrés avec et sans. Absent (avant la version 4.3) : la page n'en parle pas
  { comparaisons: nombre depuis le début, pret: vrai quand ils s'habillent d'après ça,
    classes: [ les 12 : { classe: 'Féca', combats, habille, nu (combats serrés rejoués avec ce qu'il portait puis sans rien, parts gagnées | null), essayes: objets et panoplies essayés,
      objets: [ 5 au plus, le plus sûr d'abord ; [] tant que rien ne ressort : { nom, panoplie: vrai pour une panoplie (deux pièces ou plus), niveau | null, combats, avec, sans (parts gagnées des mêmes combats), portes: part des vies récentes finies avec | null } ] } ] }
effectif    { choix: null (automatique) | n, enCours: persos de la génération en cours, auto: ce que l'école choisirait, max, secondes: durée mesurée d'une génération pour `enCours` persos | null }
            La page en tire une durée estimée pour un autre nombre, en proportion. Absent (avant la version 4.1) : pas de réglage

comparaison combats de contrôle, jamais vus pendant l'apprentissage ; null si rien n'est mesuré
  combats   nombre de combats de contrôle                 ia : part gagnée par l'IA actuelle sur ces mêmes combats | null
  ecole     [ { jour, gagnes } ] part gagnée par l'école sur ces mêmes combats

persos      tous les persos en train de vivre (des centaines, c'est prévu)
  { id (unique, stable), nom, classe: 'Iop', region: 'incarnam'|'astrub'|'alentours'|'amakna'|'champs'|'ensable'|'bouftous'|'larves', niveau, xp: part du niveau en cours, vie: part des points de vie, lieu, enTrainDe: phrase, groupe: nom ou null, points, combats, decouvertes }

decouvertes la plus récente d'abord (en garder 200 au plus)
  id        unique et stable : c'est lui qui revient dans la commande « verdict »
  jour, qui, classe, phrase (« Parler au gardien avec la clef ouvre le donjon »)
  adoptePar nombre de persos qui l'ont reprise
  gain      null si pas encore mesuré, sinon { mesure: 'combats gagnés', unite: '%'|'s'|'', avant, apres, essais }   ('%' : avant/apres de 0 à 1 ; 's' : secondes)
  etat      'testée' (en cours d'essai) | 'adoptée' | 'à vérifier' (gain anormal, mise de côté) | 'refusée'
  raison    pourquoi elle est mise de côté ou refusée | null
  siOui, siNon   (facultatifs, seulement si 'à vérifier') ce qui se passe vraiment si on accepte ou refuse celle-ci, en une phrase ; sans eux la page dit une phrase générale
  rejeu     [lignes de texte] du combat rejouable, seulement si 'à vérifier' | null

fil         la plus récente d'abord (en garder 100 au plus) : { jour, texte, type: 'niveau'|'donjon'|'boss'|'decouverte'|'mort'|'info' }
  « Untel : Passe la salle 1 du donjon » (types donjon et boss) : la page réunit les mêmes phrases d'une journée en une seule ligne.
Partout, un numéro de carte entre parenthèses (« Incarnam [1,3] (10297) ») est enlevé à l'affichage.

objectifs   importances de 0 à 10 : { niveau, nouveaute, combat, boss, vitesse, vie } et, depuis la version 4, les nouveaux de vie/lots.js :
              un par boss de donjon (champs, ensable, bouftous, larves…) et depart (quitter Incarnam). La page montre et renvoie seulement ceux qu'elle reçoit.
points      ce que chaque objectif rapporte au plus dans une vie, au réglage actuel : curseurs(objectifs, régions ouvertes) de vie/lots.js. Absent (vieil état) : la page montre les curseurs sans les points
  [ { cle: comme dans objectifs, max: points (0 si fermé ou curseur à 0), ouvert: false si la région n'est pas ouverte,
      pour un boss de donjon : donjon, boss: nom, force: fois le lot de Milimilou (l'ordre d'affichage), vitesse: points en plus, au mieux, si c'est rapide ;
      pour depart : niveau à partir duquel il paie tout } ]
prereglages [ { id, nom, aide, valeurs: {les importances} } ]
prereglage  id du préréglage en cours, ou null si les curseurs ont été changés à la main

gardeFous   { refus: actions refusées car le vrai serveur les refuserait | null si pas compté, misesDeCote: découvertes mises de côté depuis le début, regles: [phrases] }
pasSimule   [phrases] ce que la simulation ne fait pas encore
sauvegarde  { date: dernière sauvegarde réussie | null, enCours: bool, erreur: phrase | null }

vainqueurs  { version (change à chaque nouvelle victoire : la page redemande alors /vainqueurs), limites: { rapides, parClasse }, donjons[{ cle, nom, boss, victoires (en tout), gardees }] (les cinq, même ordre),
              avant: null | { donjon: cle, vies, premier, jour, temps, tempsPar } (victoires d'avant la version 3.1 : leurs fiches n'ont pas été gardées) }

lieux       { visites: { idCarte: nombre de visites depuis le début }, morts: { idCarte: défaites sur cette carte } } ; persos[].carte = id de la carte où il est (null : pas encore né)

══════════════ À LA DEMANDE ══════════════
GET /monde        { cartes: [{ id, x, y, zone: 'incarnam'|'donjon'|'tutoriel'|'astrub'|'alentours'|'amakna', region: 'incarnam'|'astrub'|'alentours'|'amakna'|'champs'|'ensable'|'bouftous'|'larves' (absent = 'incarnam'), lieu: nom de la sous-zone (« La Forêt d'Astrub »), pnj, monstres }], liens: [[id, id]],
                    donjons: [{ cle, nom, region (= cle), entree: id de la carte de sa porte, salles: [id des cartes de combat, dans l'ordre], boss: nom }] }   vraies positions ; plusieurs cartes peuvent partager la même (grottes, maisons)
                    La page dessine Astrub et ses alentours avec x, y, lieu et liens : le paysage vient du nom du lieu (forêt, champs, cité, mine, souterrain, repos, blops…), un lien entre deux régions marque un passage.
                    Un donjon est dessiné sur la carte de la région de sa porte (region de la carte `entree`) ; sans `entree`, à Astrub.
GET /fiche?id=N   { id, nom, classe, niveau (null : pas encore né), xp, vie, pdv, pdvMax, kamas, carac{vita,sagesse,force,intel,chance,agi}, capital, pointsSort, sorts[{nom,niveau}], plan: { stats: [['Force', 80]…] en %, sorts: [['nom', 5]…] dans l'ordre (la page en montre 8) } | null (pas encore né), stuff[{place,nom,niveau}], sac (nombre d'objets différents), objets[{nom,n}] (le contenu du sac, au plus 60),
                    carte, lieu, enTrainDe, groupe, combats, gagnes, morts, decouvertes, total (points), points{source: n}, temps (s de jeu depuis sa naissance), histoire[{temps, texte}] du plus ancien au plus récent, jour }

GET /stats        la page Statistiques (stats.html)
GET /statistiques?jours=N   les N dernières journées finies additionnées (1 à 10), et les meilleures routes : voir ecole/statistiques.js ; { jours: 0 } tant qu'aucune journée n'a été notée

GET /vainqueurs   toutes les victoires gardées, du plus rapide au plus lent :
                    [{ id, donjon: cle, voie: 'solitaire'|'libre', temps (s de jeu depuis la naissance), tours, jour, date, premier: true pour le tout premier de ce donjon, exces, equipe[{ id, nom, classe, niveau, morts, vie: part restante }] }]
GET /vainqueur?id=N   une victoire en entier, figée au moment où le boss tombe (avant l'expérience et le butin) :
                    { id, donjon{cle,nom,boss}, rang, premier, voie, temps, tours, monstres: phrase, jour, date, exces (PA de trop : à vérifier ; 0 = normal),
                      equipe[{ id, nom, classe, niveau, xp, kamas, pdv (0 = mort pendant le combat), pdvMax, carac{vita,sagesse,force,intel,chance,agi} (points placés), capital, pointsSort (pas dépensés),
                               stats[[nom, sans équipement, avec, unité]], stuff[{ place, id, nom, niveau, bonus[[nom, valeur, unité]], panoplie: nom|null, arme?: { pa, min, max (portée), cc, deuxMains, coups[{ quoi, element, min, max }] } }],
                               panoplies[{ nom, pieces, sur, bonus }], sorts[{ id, nom, niveau }], lances[{ nom, n }] (depuis sa naissance, ce combat compris), lancesBoss[{ nom, n }] (contre le boss),
                               morts, combats, gagnes (avant ce combat), essais (combats déjà livrés contre ce boss), deja (il l'avait déjà battu dans cette vie) }] }

══════════════ LES COMMANDES (page -> surCommande) ══════════════
Elles sont vérifiées et nettoyées ici : surCommande ne reçoit que ces formes exactes.
  { type:'pause' }   { type:'reprendre' }   { type:'sauvegarder' }   { type:'arreter' }
  { type:'recommencer' }   tous les comptes renaissent au niveau 1 tout de suite ; cerveaux, découvertes, courbes et records restent ; copie de sécurité d'abord
  { type:'toutEffacer' }   cerveaux neufs, plus aucune découverte, courbes et records effacés : génération 0 ; objectifs et puissance gardés ; copie de sécurité d'abord
  { type:'voies', solitaires: 0..100 }       part des persos qui jouent seuls, à partir de la prochaine génération ; n'efface rien
  { type:'classes', specialiser: 0..80 }     part des persos qui naissent dans les classes qui vont le plus loin ; 0 = parts égales ; change doucement (au plus 1 perso sur 10 par génération)
  { type:'jouent', classes: [1, 9, …] }      les classes cochées (numéros 1 à 12, sans doublon, une au moins) : tous les persos les jouent dès la prochaine génération ; n'efface rien
  { type:'plans', neufs: 0..60 }      part des persos qui essaient un plan neuf ou varié, à partir de la prochaine génération ; n'efface rien
  { type:'effectif', persos: null | n }   nombre de persos à partir de la prochaine génération ; null = automatique, sinon un multiple de 48, 48 au moins (l'école vérifie `max`) ; n'efface rien
  { type:'duree', heures: 3|6|12|24|48|72 }   durée d'une vie en heures de jeu, à partir de la prochaine génération ; n'efface rien
  { type:'zone', valeur:'incarnam'|'toute'|'astrub'|'amakna' ('astrub' : Incarnam fermé, ils naissent à Astrub ; 'amakna' : pareil, avec Amakna jusqu'aux Gelées) }   où ils peuvent aller, à partir de la prochaine génération ; n'efface rien
  { type:'reglage', valeur:'leger'|'normal'|'fond' }
  { type:'objectifs', valeurs:{ niveau, nouveaute, combat, boss, vitesse, vie } }      les six toujours, plus les nouveaux qu'on veut changer (vie/lots.js), entiers de 0 à 10 ; une clé inconnue est ignorée ; ne pas effacer l'apprentissage
  { type:'prereglage', id }
  { type:'verdict', id, valeur:'accepter'|'refuser' }
surCommande peut renvoyer (ou promettre) un texte, montré à l'utilisateur ; si elle lève une erreur, la page dit que ça n'a pas marché.
La page se met à jour avec l'état suivant : publier l'état changé juste après une commande.
*/
const zlib = require('zlib');
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const PORT = 8155, ESSAIS_PORT = 60, TAILLE_MAX = 16 * 1024, ECART_MS = 250;
const PORTS_INTERDITS = new Set([450, 666, 3311, 4500, 5555, 5556, 8097, 8098, 8099]); // déjà pris par le jeu du joueur
const OBJECTIFS = ['niveau', 'nouveaute', 'combat', 'boss', 'vitesse', 'vie'], NOUVEAUX = Object.keys(require('../vie/lots.js').OBJECTIFS).filter(k => !OBJECTIFS.includes(k)); // obligatoires, facultatifs

// Rend la commande nettoyée, ou null si elle n'a pas une forme connue.
function lireCommande(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
  const idValable = v => (typeof v === 'string' && v.length > 0 && v.length <= 200) || Number.isSafeInteger(v);
  switch (c.type) {
    case 'pause': case 'reprendre': case 'sauvegarder': case 'arreter': case 'recommencer': case 'toutEffacer': return { type: c.type };
    case 'duree': return [3, 6, 12, 24, 48, 72].includes(c.heures) ? { type: 'duree', heures: c.heures } : null;
    case 'voies': return Number.isInteger(c.solitaires) && c.solitaires >= 0 && c.solitaires <= 100 ? { type: 'voies', solitaires: c.solitaires } : null;
    case 'classes': return Number.isInteger(c.specialiser) && c.specialiser >= 0 && c.specialiser <= 80 ? { type: 'classes', specialiser: c.specialiser } : null;
    case 'jouent': return Array.isArray(c.classes) && c.classes.length > 0 && c.classes.length <= 12 && new Set(c.classes).size === c.classes.length && c.classes.every(x => Number.isInteger(x) && x >= 1 && x <= 12) ? { type: 'jouent', classes: c.classes.slice().sort((a, b) => a - b) } : null;
    case 'missionStop': return { type: 'missionStop' };
    case 'mission': if (c.donjon === 'rush' && ![1, 3, 6, 12, 24, 48, 72].includes(c.heures)) return null; return idValable(c.donjon) && (c.taille === null || (Number.isInteger(c.taille) && c.taille >= 1 && c.taille <= 8)) ? { type: 'mission', donjon: c.donjon, taille: c.taille, ...(c.donjon === 'rush' && { heures: c.heures }) } : null;
    case 'plans': return Number.isInteger(c.neufs) && c.neufs >= 0 && c.neufs <= 60 ? { type: 'plans', neufs: c.neufs } : null;
    case 'effectif': return c.persos === null || (Number.isSafeInteger(c.persos) && c.persos >= 48 && c.persos % 48 === 0) ? { type: 'effectif', persos: c.persos } : null;
    case 'donjon': return ['champs', 'ensable', 'bouftous', 'larves'].includes(c.cle) && typeof c.ouvert === 'boolean' ? { type: 'donjon', cle: c.cle, ouvert: c.ouvert } : null;
    case 'zone': return ['incarnam', 'toute', 'astrub', 'amakna'].includes(c.valeur) ? { type: 'zone', valeur: c.valeur } : null;
    case 'reglage': return ['leger', 'normal', 'fond'].includes(c.valeur) ? { type: 'reglage', valeur: c.valeur } : null;
    case 'prereglage': return idValable(c.id) ? { type: 'prereglage', id: c.id } : null;
    case 'verdict': return idValable(c.id) && ['accepter', 'refuser'].includes(c.valeur) ? { type: 'verdict', id: c.id, valeur: c.valeur } : null;
    case 'objectifs': {
      const valeurs = {}, recu = c.valeurs && typeof c.valeurs === 'object' ? c.valeurs : {};
      for (const k of [...OBJECTIFS, ...NOUVEAUX.filter(k => Object.hasOwn(recu, k))]) {
        const v = recu[k];
        if (!Number.isInteger(v) || v < 0 || v > 10) return null;
        valeurs[k] = v;
      }
      return { type: 'objectifs', valeurs };
    }
  }
  return null;
}

const IMAGES = path.join(__dirname, 'images'), GARDER = { 'Cache-Control': 'max-age=86400' };
let decors = null; // les vraies maps du jeu, lues à la première demande
function surDecor(id) {
  if (!decors) { try { decors = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(IMAGES, 'cartes.json.gz')))); } catch { decors = {}; } }
  return /^\d{1,6}$/.test(id || '') && Object.hasOwn(decors, id) ? decors[id] : null;
}

async function creerServeur({ port = PORT, surCommande = () => {}, surFiche = () => null, surVainqueurs = () => [], surVainqueur = () => null, surFilm = () => null, surStats = () => ({ jours: 0 }), monde = null } = {}) {
  // Seul le script écrit dans la page peut s'exécuter, et la page ne peut parler qu'à ce serveur.
  const lirePage = nom => { const page = fs.readFileSync(path.join(__dirname, nom), 'utf8').replace(/\r\n/g, '\n');
  const empreintes = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${crypto.createHash('sha256').update(m[1], 'utf8').digest('base64')}'`).join(' ');
  const politique = `default-src 'none'; script-src ${empreintes || "'none'"}; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`; return { page, politique }; };
  const pages = { '/': lirePage('page.html'), '/stats': lirePage('stats.html') };

  const clients = new Set();
  let dernier = null, minuterie = null, envoye = 0, portReel = 0, ferme = false;

  const entetes = type => ({ 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin' });
  const repondre = (res, code, corps, type = 'application/json; charset=utf-8', plus = {}) => {
    if (res.headersSent || res.destroyed) return;
    res.writeHead(code, { ...entetes(type), ...plus });
    res.end(typeof corps === 'string' ? corps : JSON.stringify(corps));
  };
  function envoyerImage(res, nom) { // seulement les images de tableau/images
    const type = /^[steao]\/\w{1,20}\.webp$/.test(nom) ? 'image/webp' : nom === 'index.json' ? 'application/json; charset=utf-8' : null; if (!type) return repondre(res, 404, { ok: false, message: 'Image inconnue' });
    fs.readFile(path.join(IMAGES, nom), (e, d) => { if (e) return repondre(res, 404, { ok: false, message: 'Image inconnue' }); if (res.destroyed) return; res.writeHead(200, { ...entetes(type), ...(type === 'image/webp' ? GARDER : {}) }); res.end(d); });
  }
  const hotesPermis = () => [`127.0.0.1:${portReel}`, `localhost:${portReel}`];

  function envoyer() {
    minuterie = null; envoye = Date.now();
    if (dernier === null) return;
    for (const res of clients) if (!res.writableNeedDrain) res.write(`data: ${dernier}\n\n`); // une page trop lente saute une image au lieu de remplir la mémoire
  }

  function recevoirCommande(req, res) {
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return repondre(res, 415, { ok: false, message: 'JSON attendu' });
    const morceaux = []; let taille = 0;
    req.on('error', () => {});
    req.on('data', m => {
      taille += m.length;
      if (taille <= TAILLE_MAX) morceaux.push(m);
      else if (!res.headersSent) { repondre(res, 413, { ok: false, message: 'Commande trop longue' }, undefined, { Connection: 'close' }); res.once('finish', () => req.destroy()); }
    });
    req.on('end', async () => {
      if (taille > TAILLE_MAX) return;
      let commande = null;
      try { commande = lireCommande(JSON.parse(Buffer.concat(morceaux).toString('utf8'))); } catch { /* JSON abîmé : refusé juste après */ }
      if (!commande) return repondre(res, 400, { ok: false, message: 'Commande inconnue' });
      try {
        const retour = await surCommande(commande);
        repondre(res, 200, { ok: true, message: typeof retour === 'string' ? retour : null });
      } catch (e) { repondre(res, 500, { ok: false, message: String((e && e.message) || e) }); }
    });
  }

  const serveur = http.createServer((req, res) => {
    // Host et Origin vérifiés partout : un site ouvert dans le navigateur ne peut ni lire l'état ni commander.
    const hote = req.headers.host || '', origine = req.headers.origin;
    if (!hotesPermis().includes(hote) || (origine !== undefined && origine !== `http://${hote}`)) return repondre(res, 403, { ok: false, message: 'Refusé' });
    const chemin = (req.url || '').split('?')[0];
    if (req.method === 'POST' && chemin === '/commande') {
      if (origine === undefined) return repondre(res, 403, { ok: false, message: 'Refusé' }); // un navigateur l'envoie toujours
      return recevoirCommande(req, res);
    }
    if (req.method !== 'GET') return repondre(res, 405, { ok: false, message: 'Non permis' });
    if (Object.hasOwn(pages, chemin)) return repondre(res, 200, pages[chemin].page, 'text/html; charset=utf-8', { 'Content-Security-Policy': pages[chemin].politique });
    if (chemin === '/statistiques') { const n = +new URLSearchParams((req.url || '').split('?')[1] || '').get('jours'); return repondre(res, 200, surStats(Number.isSafeInteger(n) && n > 0 ? Math.min(n, 10) : 1)); }
    if (chemin === '/monde') return repondre(res, 200, monde); // les cartes et leurs passages, une fois pour toutes
    if (chemin === '/fiche') { const id = +new URLSearchParams((req.url || '').split('?')[1] || '').get('id'), f = Number.isSafeInteger(id) ? surFiche(id) : null; return f ? repondre(res, 200, f) : repondre(res, 404, { ok: false, message: 'Perso inconnu' }); }
    if (chemin === '/vainqueurs') return repondre(res, 200, surVainqueurs());
    if (chemin === '/vainqueur') { const id = +new URLSearchParams((req.url || '').split('?')[1] || '').get('id'), v = Number.isSafeInteger(id) ? surVainqueur(id) : null; return v ? repondre(res, 200, v) : repondre(res, 404, { ok: false, message: 'Victoire inconnue' }); }
    if (chemin === '/film') { const id = +new URLSearchParams((req.url || '').split('?')[1] || '').get('id'), f = Number.isSafeInteger(id) ? surFilm(id) : null; return f ? repondre(res, 200, f) : repondre(res, 404, { ok: false, message: 'Film inconnu' }); }
    if (chemin === '/decor') { const d = surDecor(new URLSearchParams((req.url || '').split('?')[1] || '').get('id')); return d ? repondre(res, 200, d, undefined, GARDER) : repondre(res, 404, { ok: false, message: 'Map inconnue' }); }
    if (chemin.startsWith('/image/')) return envoyerImage(res, chemin.slice(7));
    if (chemin === '/etat') return repondre(res, 200, dernier === null ? 'null' : dernier);
    if (chemin === '/flux') {
      res.writeHead(200, { ...entetes('text/event-stream; charset=utf-8'), Connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      if (dernier !== null) res.write(`data: ${dernier}\n\n`);
      clients.add(res);
      res.on('error', () => {});
      res.on('close', () => clients.delete(res));
      return;
    }
    repondre(res, 404, { ok: false, message: 'Rien ici' });
  });

  portReel = await new Promise((ok, non) => {
    let p = port, restants = ESSAIS_PORT;
    const essayer = () => {
      while (PORTS_INTERDITS.has(p)) p++;
      serveur.listen({ port: p, host: '127.0.0.1', exclusive: true });
    };
    serveur.on('error', e => { // EACCES : Windows réserve parfois des ports
      if (portReel) return;
      if ((e.code === 'EADDRINUSE' || e.code === 'EACCES') && --restants > 0 && p < 65535) { p++; essayer(); } else non(e);
    });
    serveur.once('listening', () => ok(serveur.address().port));
    essayer();
  });
  // Un signe de vie toutes les 15 s : la page sait ainsi que l'école tourne même en pause.
  const pouls = setInterval(() => { for (const res of clients) if (!res.writableNeedDrain) res.write(': \n\n'); }, 15000);
  pouls.unref();

  return {
    url: `http://127.0.0.1:${portReel}/`,
    publier(etat) {
      if (ferme) return;
      dernier = JSON.stringify(etat);
      if (!minuterie) minuterie = setTimeout(envoyer, Math.max(0, ECART_MS - (Date.now() - envoye)));
    },
    fermer() {
      if (ferme) return Promise.resolve();
      ferme = true; clearInterval(pouls); clearTimeout(minuterie);
      if (dernier !== null) for (const res of clients) res.write(`data: ${dernier}\n\n`); // le tout dernier état (« arrêté ») doit partir
      for (const res of clients) res.end();
      return new Promise(ok => { serveur.close(() => ok()); setTimeout(() => serveur.closeAllConnections && serveur.closeAllConnections(), 200).unref(); });
    },
  };
}

module.exports = { creerServeur, lireCommande, OBJECTIFS, NOUVEAUX };
