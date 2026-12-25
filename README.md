# Clip Studio (version 1)

Ouvre `index.html` dans Chrome ou Edge (double-clic).

1. Ouvre « Clés API » et colle une clé gratuite :
   - Pexels : https://www.pexels.com/api/ (bouton « Get started »)
   - Pixabay : https://pixabay.com/api/docs/ (la clé est affichée une fois connecté)
2. Cherche une vidéo (format vertical par défaut, idéal pour TikTok et Reels).
3. Clique une vidéo, écris le texte du haut et du bas (style mème), ta caption et tes hashtags.
4. « Créer la vidéo avec le texte » enregistre un MP4 avec le texte incrusté (en temps réel : une vidéo de 15 s prend 15 s).
5. « Copier la caption », puis publie à la main sur TikTok ou Instagram.

Tu peux aussi charger ta propre vidéo avec « Ou utilise ta propre vidéo ».

## Fichiers

- `index.html` : la page et le style
- `app.js` : recherche (Pexels, Pixabay), éditeur, création de la vidéo
- `publishers.js` : l'endroit où TikTok et Instagram seront branchés (version 2)

## Prochaine version : publication directe

Il faudra un petit serveur (Node) qui garde les clés secrètes et appelle :
- TikTok Content Posting API (app développeur TikTok ; posts privés tant que l'app n'est pas approuvée)
- Instagram Graph API (compte Créateur ou Business relié à une page Facebook, app Meta)

Les vidéos Pexels et Pixabay sont libres d'utilisation, mais mentionner le créateur est apprécié.

## Outil de clips (ligne de commande)

`tools/clip.mjs` fabrique les mèmes sans navigateur et sans service payant. Il suffit de Node 18+ et de ffmpeg.
Il suit le guide : 1080x1920, 7 à 12 s, une phrase de 70 à 100 caractères en haut du début à la fin, et le moment fort vers 3 s.

La méthode : on part d'un clip où il se passe vraiment quelque chose, puis on écrit la phrase qui colle.

1. **Repérage** : cherche des actions (pas des sujets), mesure le mouvement image par image et trouve le moment fort de chaque clip.
   ```
   node tools/clip.mjs scout --q "dog jumping" --q "skateboard fall"
   ```
   Résultat dans `out/scout-…/` : `README.md` classé du clip le plus mouvementé au plus calme, avec une planche de 8 images autour du moment fort pour chaque clip.
2. **Fabrication** : avec l'identifiant choisi et la phrase écrite d'après la planche.
   ```
   node tools/clip.mjs render --id px123456 --start 4.2 --dur 9 --text "moi qui …"
   ```
   Sans `--start`, l'outil coupe lui-même autour du moment fort. `--style bande` (défaut : fond blanc, texte noir au-dessus du clip) ou `--style plein` (plein écran, texte blanc à contour). `--file ma-video.mp4` marche aussi.

3. **Deux langues et montage piquant** :
   ```
   node tools/clip.mjs render --id ytXXXX --start 4 --dur 9 --piquant --peak 8.2 --fx 0.6 --fy 0.5 \
     --text "moi quand …" --text-en "it's not that high" --out memes/velo.mp4
   ```
   Donne `velo-fr.mp4` et `velo-en.mp4`. `--peak` est la seconde du moment fort dans la source, `--fx`/`--fy` la position du sujet dans l'image (0 à 1).
   Le texte anglais suit le guide approuvé : 6 à 10 mots, 55 caractères au plus, 2 lignes, un seul détail drôle.
   On doit voir ce qui cause le punch (pente, obstacle) : garde un plan large avant l'impact (`--crop 4:3` ou `16:9`, `--zoom 1.25`).
   Effets (`--effets`) : `ralenti` juste avant, puis `zoom` sec, `secousse`, `flash` et, au choix, `arret` (arrêt sur image en noir et blanc). Son (`--son`) : `boom`, `ding`, `pop` ou `aucun`, tous fabriqués par ffmpeg, donc sans droits d'auteur.

Clés : variables d'environnement `PIXABAY_API_KEY` et/ou `PEXELS_API_KEY`. Une seule suffit (Pexels ne donne plus de nouvelles clés en ce moment; Pixabay marche seul).

### Dans GitHub, sans ordi

Le workflow `.github/workflows/clips.yml` fait la même chose sur les serveurs de GitHub :

- Ajoute les secrets `PEXELS_API_KEY` (et `PIXABAY_API_KEY` si tu veux) dans Settings > Secrets and variables > Actions.
- Un fichier JSON déposé dans `demandes/` sur la branche `clips` lance le travail. Les résultats (planches, MP4) arrivent dans `resultats/<nom>/` sur la même branche. Exemple :
  ```json
  { "mode": "scout", "q": ["dog jumping", "person slipping on ice"] }
  { "mode": "render", "id": "px123456", "start": 4.2, "dur": 9, "text": "moi qui …", "name": "chien-glace" }
  ```
- Ou à la main : onglet Actions > « Fabriquer des clips » > Run workflow.

La publication sur TikTok et Instagram reste manuelle (ou passe par Windsor.ai avec ton accord), et le son tendance s'ajoute dans l'app.
