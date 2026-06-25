# Carte GTA V — Territoires

Outil interactif pour découper la carte de **GTA V** (Los Santos & Blaine County)
en zones, attribuer chaque zone à une personne avec une **couleur** et une **légende**.

![aperçu](assets/source/satellite.jpg)

## Lancer l'outil

**Le plus simple :** double-clique sur **`start.command`**.
Ça ouvre la carte dans ton navigateur (http://localhost:8000).
Laisse la petite fenêtre noire ouverte tant que tu travailles ; ferme-la pour arrêter.

> Sous Windows, ouvre un terminal dans le dossier et lance `python -m http.server 8000`,
> puis va sur http://localhost:8000 dans ton navigateur.

## Utilisation

1. **Choisis le fond de carte** en haut à droite : *Satellite*, *Atlas* (épuré, idéal pour
   tracer précisément) ou *Routier*.
2. **Trace une zone** avec les outils en haut à gauche de la carte :
   - ⬛ **Polygone** : clique point par point pour suivre exactement un quartier, une rue,
     un pâté de maisons… puis clique sur le premier point pour fermer. Zoome au maximum
     pour aller jusqu'à la maison près.
   - ▭ **Rectangle** : pour délimiter une zone rapidement.
3. **Renseigne la fiche** qui s'ouvre : propriétaire, nom de la zone, couleur, note,
   opacité du remplissage. Si tu retapes un propriétaire déjà existant, sa couleur est
   reprise automatiquement (pour garder des couleurs cohérentes par personne).
4. **Gère tes zones** dans le panneau de droite :
   - La **légende** liste les propriétaires ; clique sur un nom pour isoler ses zones.
   - La **liste des zones** permet de filtrer, zoomer (⌖), modifier (✎) ou supprimer (🗑).
   - Les outils ✎ / 🗑 de la barre de dessin (en haut à gauche) permettent de **déplacer les
     sommets** d'une zone ou de l'effacer directement sur la carte.

## Partage entre plusieurs personnes 🔗

La carte est **partagée en ligne** : tout le monde voit et modifie les **mêmes**
territoires, en temps quasi réel (synchro automatique toutes les ~4 secondes).

- Les données sont stockées dans une base **Supabase** (projet « Assistant de gab »,
  table `gta_zones`).
- Au lancement, chaque personne saisit le **mot de passe commun** (communiqué en privé,
  pas écrit ici). Il est modifiable via le bouton 🔑 en bas du panneau.
- Pastille en bas du panneau : 🟢 synchronisé · 🟠 enregistrement · 🔴 hors-ligne.
- **Hors-ligne** : la carte reste consultable (dernier état mis en cache) et tes
  modifications sont mises en file d'attente, puis envoyées dès le retour du réseau.

### Donner accès à quelqu'un d'autre
Cette personne a besoin de **deux choses** : le **dossier du projet** (pour lancer
l'interface) et le **mot de passe**. Copie-lui le dossier `Carte GTA`, elle lance
`start.command`, saisit le mot de passe → elle voit la même carte que toi.
*(Si tu veux à terme un simple lien web sans copier de dossier, dis-le-moi : on peut
héberger l'interface en ligne.)*

## Sauvegarde / Export

- **Exporter** crée un fichier `territoires-gta.json` (sauvegarde de secours).
- **Importer** réinjecte un fichier exporté dans la carte partagée.
- **Réinitialiser** efface tout **pour tout le monde** (à manier avec précaution).

## Détails techniques

- Carte affichée en tuiles (pyramide de zoom 0→5, résolution native 8192×8192 px),
  rendu via [Leaflet](https://leafletjs.com/) en mode `CRS.Simple` + plugin
  [Leaflet.draw](https://github.com/Leaflet/Leaflet.draw). Tout est local, aucune
  connexion internet requise une fois installé.
- Pour **régénérer les tuiles** depuis les images sources (`assets/source/`) :
  ```bash
  python3 -m venv env && ./env/bin/pip install Pillow
  ./env/bin/python tools/tile_gen.py
  ```

## Crédits cartes

Images haute résolution de la carte GTA V :
[bragitoff.com](https://www.bragitoff.com/2015/11/gta-v-maps-quad-ultra-high-definition-8k-quality/)
(Manas Sharma). GTA V © Rockstar Games — usage personnel.
