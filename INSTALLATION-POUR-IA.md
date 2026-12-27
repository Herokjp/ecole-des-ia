# École des IA 5.7 : installation (à lire par ton assistant IA)

Tu es l'assistant de la personne qui a reçu ce zip. Aide-la à installer l'école, en français et avec des mots simples.
Demande son accord avant d'installer un programme ou de déplacer des fichiers du jeu.

## Ce que c'est
Un programme Node.js, sans aucune dépendance (pas de `npm install`). Des personnages de Dofus 1.41 jouent en simulation,
apprennent seuls, et un tableau de bord s'ouvre dans le navigateur, sur ce PC seulement (127.0.0.1).
Le jeu n'a pas besoin d'être lancé. L'école lit les fichiers du jeu et n'écrit que dans son propre dossier.

## Ce qu'il faut
1. Windows, et Node.js 18 ou plus. Vérifie avec `node --version`. S'il manque : https://nodejs.org, bouton LTS.
2. Un dossier d'installation « Dofus 1.41 local » qui contient ces fichiers. Ils ne sont PAS dans ce zip :
   - `game\scripts\data\maps.zip` (et les autres fichiers de `game\scripts`)
   - `game\game-modules.jar`
   - `sql\20-game.sql`
   Ils sont dans le dossier `installation` de ce dépôt : https://github.com/Herokjp/Herok.project
   (bouton Code, puis Download ZIP). L'école lit ces fichiers tels quels : pas besoin de lancer `JOUER.bat` avant.
   Sans eux, l'école ne peut pas démarrer. N'invente rien.
3. Environ 500 Mo libres sur le disque, et de préférence 8 Go de mémoire ou plus.

## Installer
1. Dézippe tout. Ne lance rien depuis l'intérieur du zip. Si le dossier s'appelle `ecole-des-ia-main`, renomme-le `ecole-des-ia`.
2. Mets le dossier `ecole-des-ia` directement dans le dossier du jeu, à côté de `game` et `sql` :

       installation\          <- celui de Herok.project (ou Dofus-1.41-local\)
         game\
         sql\
         ecole-des-ia\      <- ici
           ECOLE-DES-IA.bat
           lancer.js

3. S'il y a déjà un dossier `ecole-des-ia`, ne l'écrase pas : son sous-dossier `sauvegardes` contient ce que l'école a appris.
   Demande à la personne ce qu'elle veut faire, et copie d'abord ce dossier ailleurs.
4. Double-clique sur `ECOLE-DES-IA.bat`. Si Windows affiche un avertissement, c'est à la personne de décider et de cliquer.
5. Au premier lancement, l'école lit les données du jeu (moins de deux minutes), puis ouvre le tableau de bord.

## Vérifier que ça marche
- La fenêtre noire affiche « Le tableau de bord est ici : http://127.0.0.1:8155/ » (ou 8156, 8157… si 8155 est pris).
- La page montre « Ils jouent ». La première génération peut prendre plusieurs minutes.

## À savoir
- L'école démarre à zéro : aucune sauvegarde n'est dans le zip. Les persos doivent tout découvrir.
- Une mission de donjon n'est proposée que lorsque l'école a trouvé l'entrée de ce donjon. C'est normal au début.
- Pour arrêter : bouton « Arrêter » du tableau de bord. Tout est enregistré dans `sauvegardes`.
- Trop lourd pour le PC ? Dans Réglages, on peut baisser la puissance et le nombre de persos.
- Le film des missions se regarde dans la page. La version « dans la vraie fenêtre du jeu » n'est pas dans ce zip.

## Si ça ne marche pas
| Message | Quoi faire |
|---|---|
| Node.js est introuvable, ou trop vieux | Installer la version LTS, puis relancer |
| Je ne trouve pas les données du jeu | Le dossier n'est pas à côté de `game` et `sql`. Le message liste les endroits regardés |
| Il manque un fichier du jeu | L'installation du jeu est incomplète |
| Il manque des fichiers à côté de ce lanceur | Le zip n'a pas été dézippé en entier |

Le détail est toujours dans `ecole-des-ia\journal.txt`. On peut aussi lancer avec
`node lancer.js --installation="CHEMIN DU DOSSIER DU JEU"` si l'école est rangée ailleurs.
Le reste du mode d'emploi est dans `LISEZ-MOI.txt`.
