# Doublons du catalogue et préparation

## Audit du 2 décembre 2026

Le catalogue de production contient 128 références et trois grilles : Mercuriale
2026, Tarif épicerie et Paniers. Quatre paires ont la même dénomination (accents,
casse et espaces neutralisés), la même unité et la même catégorie. L'utilisateur
a également confirmé que les deux choux chinois sont un seul produit : cinq
paires sont donc prévues dans le plan.

| Produit | Identifiant conservé | Ancien doublon |
| --- | --- | --- |
| Chicorée trévise | chicoree-de-trevise-kg | chicoree-trevise-kg |
| Mâche | mache-mesclum-kg | mache-kg |
| Poireaux | poireau-kg | poireaux-kg |
| Mesclun | mesclum | mesclum-kg |
| Chou chinois | chou-chinois-pak-choi-kg | choux-chinois-kg |

Ces fiches sont réparties entre grilles. Par exemple, la trévise est à 3,35 €
dans Mercuriale 2026 et 3,6784 € dans Tarif épicerie. Ces prix distincts sont
conservés. Un ancien zéro hors grille peut être remplacé par le véritable tarif
de la fiche équivalente. Deux tarifs non nuls différents dans la même grille
bloquent la fusion.

Le nom commun Chou chinois est retenu malgré l'ancien identifiant pak-choï,
conformément à la confirmation de l'utilisateur. Cela n'autorise aucun autre
rapprochement de variétés par ressemblance.

### Salades : unités et prix vérifiés

- `laitue-kg`, nom « laitue » : kg, Tarif épicerie à 3,50 €, référence cochée.
  L'utilisateur confirme le 2 décembre qu'elle est bien vendue au poids.
- `laitue-piece`, nom « Laitue » : pièce ; tarifs conservés mais décochés :
  Paniers 1,20 €, Tarif épicerie 1,50 €, Mercuriale 2026 1,10 €.
- `laitue-serre-piece`, nom « Laitue serre » : pièce ; Paniers 1,40 € coché,
  Tarif épicerie 1,20 € décoché. Le nom ne désigne pas une variété précise :
  ne pas l'assimiler à une Batavia ou une feuille de chêne sans confirmation.
- LS = laitue serre ; LPA = laitue plein air. Garder les cultures, couleurs
  et variétés distinctes. Les LPA Batavia rouge, Iceberg et Rougette n'ont aucun
  tarif enregistré dans les trois grilles au moment de cet audit.
- Mesclun : une fiche sans prix et une fiche avec des tarifs **décochés** :
  Paniers 15 €/kg, Tarif épicerie 13,1136 €/kg. Aucun tarif enregistré dans
  Mercuriale 2026. Fusionner les deux fiches sans cocher de grille ni réactiver
  le produit.

Un 0 affiché dans l'administration peut venir de l'absence de tarif dans la
grille consultée. Ce n'est pas une preuve de doublon. Les références LS
Batavia blonde et feuilles de chêne ont même certains prix à 0 cochés dans
Paniers : ne pas les supprimer ou les retarifer automatiquement.

Les noms s'affichent en majuscules dans le catalogue, les disponibilités et
la préparation par une règle de présentation CSS ; les noms stockés et ceux
des anciennes commandes ne sont pas réécrits. Les deux fiches génériques
« laitue » reçoivent un repère visuel AU KG / À LA PIÈCE.

Les variétés de pommes de terre, y compris nouvelle/primeur, carottes couleur,
conditionnements et unités distinctes restent séparés en l'absence de confirmation.

## Récapitulatif

Les poids sont regroupés par dénomination normalisée et unité, indépendamment
du tarif et de l'identifiant commercial. Cela couvre les lignes de paniers
importés, dont l'identifiant dépend du prix enregistré. La correction concerne
les totaux de récolte, le tableau par client et les caisses. Les jours et les
clients restent distincts. Les lignes de commande, les prix et les montants
enregistrés ne sont pas regroupés dans le stockage.

Une cellule du tableau regroupant plusieurs lignes tarifées pour le même client
reste consultable ; ses quantités se modifient depuis le détail de la commande.
Les autres cellules restent modifiables et conservent les lignes d'origine.

## Fusion des fiches en production

Ne pas utiliser les boutons de suppression : ils supprimeraient par cascade
les tarifs et disponibilités de la fiche. Le script effectue les transferts
avant de retirer les doublons, en une transaction MySQL, sans migration de schéma.

Avant la première fusion, déployer et vérifier la correction du récapitulatif.
Choisir un moment sans saisie de commandes et fermer les formulaires non enregistrés.

Audit sans écriture (commande par défaut) :

```bash
cd /srv/customer/sites/commandes.atraverschamps73.fr
node scripts/deduplicate-catalog.js
```

Après validation humaine du plan et en l'absence de conflit :

```bash
node scripts/deduplicate-catalog.js --apply
```

Le script verrouille les tables concernées le temps de l'opération, crée une
sauvegarde privée dans `data/backups`, la relit et vérifie son empreinte avant
toute écriture. Il transfère les tarifs, les disponibilités et les composants de
modèles de panier. Pour deux disponibilités contradictoires, seule la grille
du client peut départager ; sinon, tout le lot est refusé. Le plan compare aussi
la visibilité et la quantité effectives pour chaque client et chaque jeu daté
avant/après : une différence bloque tout le lot, même si les anciennes lignes
semblaient seulement hors grille. Les quantités de deux
lignes d'un modèle sont additionnées pour préserver la composition existante.

Dans les commandes actives, seule la référence produit est redirigée ; les noms,
prix, quantités et montants sont inchangés. Les métadonnées des paniers suivent
cette référence. Les commandes archivées ne sont pas réécrites. Une commande
active utilisant déjà les deux identifiants bloque le lot pour examen.

Le script contrôle toutes les lignes des tables modifiées avant le COMMIT.
Un échec entraîne le ROLLBACK de tout le lot. Une seconde exécution ne refait
pas une fusion déjà terminée. Aucun mail n'est envoyé.

### Retour arrière

Utiliser le chemin exact de sauvegarde affiché après la fusion :

```bash
node scripts/deduplicate-catalog.js --rollback data/backups/avant-fusion-catalogue-HORODATAGE.json
```

Le fichier doit être dans `data/backups` et son empreinte doit être valide.
Le retour arrière automatique est refusé si des données ont changé depuis la
fusion : ne pas écraser les nouvelles commandes ou les nouveaux réglages.
Dans ce cas, conserver le fichier et préparer une restauration ciblée après
examen des différences. Ne jamais réimporter une sauvegarde entière de production.

Après fusion : actualiser l'application et contrôler les cinq produits dans
les trois grilles, puis les récapitulatifs et paniers. Le catalogue devrait
passer de 128 à 123 références si aucun produit n'a été ajouté entre-temps.
