# DirectCAD

Modeleur 3D **direct modeling** open source (licence MIT), inspiré de l'ergonomie de
PTC Creo Elements/Direct Modeling 20.x : interface à ruban en français, navigateur de
structure, plans de travail, esquisses, usinage de pièces, Modifier 3D, tôles et annotation.

Application **web** (navigateur, aucune installation) structurée pour un emballage
**Electron** desktop avec la même base de code.

## Fonctions

- **Interface** : ruban à onglets (Fichier, Esquisse, Modéliser, Modifier 3D, Tôles,
  Annotation, Visualiser), barre d'accès rapide, navigateur de structure (pièces,
  esquisses, opérations), ligne d'état.
- **Profils et plans de travail** : plans XY / XZ / YZ, esquisses rectangle, cercle,
  polyligne avec accrochage au millimètre et prévisualisation.
- **Usinage de pièces** : extrusion (ajouter/enlever, symétrique), révolution,
  perçage (traversant ou profondé), réseaux linéaires et circulaires.
- **Modifier 3D** : sélection d'une face puis déplacement direct (la profondeur de
  l'opération source est recalculée), modification du diamètre d'un perçage en
  cliquant sa face cylindrique, déplacement/rotation de pièce.
- **Tôles (SheetMetal)** : paroi, flange avec angle/rayon, calcul de dépliage
  (facteur K 0,5).
- **Annotation** : cotes de distance entre deux points cliqués, notes 3D.
- **Visualisation** : ombré, ombré + arêtes, filaire, plan de coupe, vues standard
  (iso, face, dessus, droite), cadrage.
- **Fichiers** : sauvegarde/chargement `.dcd` (JSON), export STL, annuler/rétablir
  (100 niveaux).

## Navigation 3D

| Action | Souris |
| --- | --- |
| Rotation | clic milieu + déplacer |
| Panoramique | Maj + clic milieu (ou clic droit + déplacer) |
| Zoom | molette |
| Sélection | clic gauche |

## Démarrage

```bash
npm install
npm run dev        # http://localhost:5173
```

Build de production :

```bash
npm run build      # sortie dans dist/
npm run preview
```

### Electron (desktop)

```bash
npm run build
npm run electron   # ouvre dist/ dans Electron
```

Pendant le développement : `VITE_DEV_SERVER_URL=http://localhost:5173 npm run electron`.

## Tests

```bash
npm test
```

Les tests couvrent le noyau géométrique (volumes d'extrusion, coupes, perçages,
réseaux, révolution), le dépliage de tôle, l'historique annuler/rétablir et la
sérialisation des documents.

## Architecture

```
src/
├─ core/          noyau : types, évaluation CSG des pièces, historique, E/S
├─ geometry.ts    construction des solides (extrusion, révolution, perçage, tôles)
├─ sketch/        croquis 2D sur plan de travail
├─ viewport/      rendu Three.js, navigation, sélection de faces, cotes
├─ ui/            ruban, navigateur de structure, boîtes de dialogue
└─ main.ts        orchestration des commandes
electron/main.js  enveloppe desktop
tests/            tests Vitest du noyau
```

Le moteur géométrique s'appuie sur [three-bvh-csg](https://github.com/gkjohnson/three-bvh-csg)
(opérations booléennes add/subtract) par-dessus [Three.js](https://threejs.org).

## Périmètre actuel et limites

- Le « déplacement de face » modifie l'opération paramétrique source (extrusion,
  perçage) puis rejoue le modèle — approche directe pour les faces planes et
  cylindriques issues de ces opérations.
- Congés/rondures sur arêtes de pièces massives non pris en charge.
- Tôles : pliage représenté par un tab biaisé ; le dépliage est un calcul de
  dimensions (K=0,5), pas un dessin à plat.
- Import STL non pris en charge (export uniquement).

## Licence

[MIT](./LICENSE)
