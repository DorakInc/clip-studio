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
