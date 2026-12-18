# Intégration Click & Collect — audit et périmètre

Audit du 17 novembre 2026, en lecture seule sur le PrestaShop À Travers Champs.
Aucun accès sensible, détail client ou contenu de commande nominatif dans ce document.
Aucune modification distante, importation ou migration effectuée.

## Constats vérifiés

- PrestaShop 1.7.8.11, module `prestatilldrive`, accès SSH fonctionnel.
- Le webservice PrestaShop est activé ; ses permissions n'ont pas été modifiées.
- La table du module `prestatill_drive_creneau` fournit `id_order`, `id_store`,
  `day`, `hour`, `hour_end`. Le préfixe réel des tables est laissé côté serveur.
- Le lien entre commande et créneau existe ; aucune commande avec plusieurs
  créneaux n'a été trouvée dans le contrôle réalisé.
- Cinq points sont actuellement actifs : ferme, marché du samedi à Aix-les-Bains,
  marché bio du jeudi à Chambéry, Camping Huttopia, Épicerie du Coing.
- Les 14 commandes avec créneau et créées dans les 120 derniers jours sont
  actuellement au statut « Paiement accepté ». Il ne s'agit pas d'une garantie
  sur les autres périodes ni sur les futurs modes de paiement.
- Aucun retrait futur enregistré au moment de l'audit ; dernier retrait associé
  à une commande : 22 octobre 2026. Prévoir un essai dédié avant activation.

## Quantités : ne pas utiliser le poids logistique

Les déclinaisons et lignes historiques portent les conditionnements : 200 g,
500 g, 1 kg, etc. Le champ technique de poids n'est pas une source fiable pour
la préparation. Exemple observé : ail en variante 200 g, poids produit 100 g.

Établir une correspondance explicite, par produit ET déclinaison PrestaShop,
vers le produit ATC, son unité et un multiplicateur. Trois sachets de 500 g
doivent compter pour 1,5 kg. Une laitue commandée à la pièce doit rester une
pièce. Ne pas rapprocher automatiquement des noms approximatifs.

Un produit ou conditionnement non reconnu doit apparaître « à vérifier » :
ne pas l'ignorer silencieusement ni l'ajouter aux totaux avec une unité supposée.
Le catalogue du site comprend aussi d'autres familles : le premier périmètre
demandé porte sur les légumes. Ne pas injecter les autres familles dans les
totaux maraîchers ; signaler une commande mixte et conserver son contexte.

## Comportement proposé

1. Importer automatiquement les commandes Click & Collect payées, sans modifier
   le site marchand, ses paiements, ses stocks ou ses confirmations par mail.
2. Conserver la référence d'origine, les lignes, les prix effectivement payés,
   le client, le point de retrait et le créneau. Distinguer date de retrait et
   date de préparation.
3. Ajouter les légumes aux totaux de préparation ATC à la date métier convenue,
   tout en gardant le détail de chaque panier et le repère « Click & Collect ».
4. Identifier chaque import par boutique + plateforme + numéro de commande pour
   empêcher les doublons. Les reprises réseau doivent être sans double comptage.
5. Répercuter les annulations et traiter les changements sans effacer la trace.
   Les états validés dans ATC ne doivent pas être réouverts silencieusement.
6. Aucun nouvel e-mail automatique ATC pour une commande déjà confirmée par
   PrestaShop. Ne pas détourner le parcours professionnel, qui recalcule les prix
   selon sa grille tarifaire et calcule ses propres dates de livraison.

## Architecture à préparer

Prévoir un format commun de commande externe, distinct de son connecteur.
Un connecteur PrestaShop pourra lire commandes et créneaux, puis transmettre
les changements de manière authentifiée à ATC. Prévoir une tâche périodique,
les reprises, un état de synchronisation et la détection des commandes manquées.
La fréquence et la méthode d'installation sont à arrêter avant activation.

Lors du passage à Shopify, un autre connecteur alimentera ce même format.
Le stockage, l'antidoublon, les conversions et l'affichage ATC seront réutilisables.
Ne pas ajouter de service intermédiaire ou de dépendance sans accord.

## Périmètre confirmé le 15/12/2026

Reprendre tous les retraits du site, tous points, jours et horaires confondus.
Le créneau enregistré dans Prestatill Drive détermine la date de préparation
affichée, y compris pour un retrait exceptionnel ou déplacé. Lors de la première
lecture, inclure également les commandes déjà en cours. Les lignes du site
restent visibles avec leur libellé et leur quantité commandée quand la
conversion vers une quantité de préparation doit encore être confirmée.
Les retraits payés du jour et à venir sont inclus selon la date de Paris. Les retraits passés sortent automatiquement du tableau sans alerte.
La règle de préparation des commandes professionnelles reste distincte.

## Avant toute mise en production

Préparer les changements de schéma, leur sauvegarde vérifiée et leur retour
arrière ; demander la validation humaine requise par AGENTS.md avant migration.
Valider les correspondances produit/unité, puis tester import répété, changement
de date, annulation, erreur réseau et conditionnement inconnu. Ne pas importer
tout l'historique ni créer de commande réelle sans périmètre convenu.

## Préparation locale réalisée au premier audit

`lib/click-collect-import.js` prépare et contrôle une commande au format commun :
origine unique, version, date de retrait, paiement, correspondances
explicitement approuvées et conversion des quantités.
Une ligne inconnue place toute la commande à vérifier, sans total partiel.
Le module fournit aussi la vérification d'une signature HMAC et la décision de
reprise (nouvelle version, doublon, ancienne version, conflit à examiner).

Ce socle n'est relié à aucune route d'import ni à aucune tâche planifiée. Il
n'écrit dans aucune base et n'envoie aucun mail. Le stockage transactionnel,
l'interface et les connecteurs restent à implémenter après validation des
unités commerciales. Les fonctions seules ne constituent pas une synchronisation.

Le catalogue actif comporte 32 couples produit/déclinaison légumes. Les variantes
explicites permettent notamment des facteurs 0,1 / 0,2 / 0,5 / 1 kg. Le sac de
pommes de terre est décrit à 10 kg ; le potimarron à 1,4 kg. Les quantités des
articles sans conditionnement clair restent à confirmer (bette, carotte vrac,
trévise, cabus, courge carrat, courge musquée, oignon, panais, patate douce).
La description de carotte mentionne une botte alors que son titre indique vrac :
ne pas trancher automatiquement. Certaines descriptions de laitues sont aussi
incohérentes avec leurs titres. Aucune correction du catalogue marchand demandée.

## Lecture directe depuis l’administration

Pour réafficher dans ATC des commandes payées dont la date de retrait est
passée, utiliser `node scripts/restore-site-preparation.js DATE_DU_JOUR DATE_ORIGINE ID...`.
La commande vérifie la sélection dans PrestaShop en lecture seule et sauvegarde
le précédent réglage avant d’écrire `data/site-preparation-restorations.json`,
exclu de Git. La préparation est affichée à la date choisie avec les mêmes vues,
totaux et caisses. Les dates de retrait et les paiements du site restent conservés.
Les réaffichages expirent après leur nouvelle date de préparation.

Confirmation d’Achraf après l’audit du 15/12/2026 — pour la bette, la carotte
vrac, la courge carrat, le potimarron, l’oignon, le panais, la patate douce,
le sac de pommes de terre et le prêt à cuisiner patate douce, une unité
commandée représente un kilogramme. Cette confirmation remplace les poids
anciens mentionnés plus haut pour ces neuf références.

Les correspondances vérifiées sont enregistrées dans
`data/prestashop-product-map.json`. Les conditionnements explicites gardent
leurs facteurs de conversion. Les laitues sont comptées à la pièce. Les
bières et l’infusion restent visibles dans les commandes et leur montant
payé, et sont exclues des totaux maraîchers conformément au périmètre initial.

Les tableaux du site et leur encadré affichent les poids convertis. Une ligne
de trois sachets de 500 g affiche 1 500 g, une ligne de quatre kilos affiche
4 kg. Les bouteilles et les laitues sont comptées à la pièce, et les infusions
de 25 g sont affichées en grammes. Le montant du groupe et le total des
commandes professionnelles et du site sont affichés par date.

Les coches du tableau site utilisent le stockage existant avec le préfixe
`site:`. Elles sont rechargées avec les groupes de retrait et sont conservées
lorsque la dernière commande professionnelle de cette date est validée.

Les caisses à prévoir sont calculées sur les lignes professionnelles et les
totaux convertis du site de la même date. Les capacités et les types de caisses
des laitues restent appliqués selon leur origine. La mâche compte pour une
caisse de 1,1 kg, conformément à la confirmation d’Achraf du 15/12/2026.

Le 15/12/2026, la connexion du compte dédié a été testée depuis le serveur de
l’application. Le fichier privé `data/.atc-presta-private.json` contient les
paramètres de connexion. Il est exclu de Git et créé avec accès limité au compte
serveur. Les variables de connexion, lorsqu’elles existent, ont priorité sur
ce fichier. Le statut payé vérifié pour cette boutique porte l’identifiant 2.

L’onglet « Commandes site » lit les retraits à l’ouverture de l’administration
puis toutes les minutes. La route est réservée à l’administrateur. Elle lit
PrestaShop et Prestatill Drive avec des requêtes SELECT et n’enregistre aucune
commande dans la base ATC. Les annulations et remises sont répercutées à la
lecture suivante dès que la commande quitte les statuts à préparer. Une date ou
un point de retrait modifié dans le module sont repris à la lecture suivante.

Configurer les variables serveur seulement après avoir vérifié l’accès en
lecture seule aux tables `orders`, `order_detail`, `customer`, `currency` et
`prestatill_drive_creneau`, ainsi que les colonnes du module sur le serveur.
Un changement de droits nécessite l’accord d’Achraf.

- `ATC_PRESTASHOP_HOST`, `ATC_PRESTASHOP_DATABASE`, `ATC_PRESTASHOP_USER`,
  `ATC_PRESTASHOP_PASSWORD` et `ATC_PRESTASHOP_PREFIX` pour la connexion.
  Le fichier privé peut aussi fournir ces paramètres. Sans configuration,
  l’intégration reste inactive.
- `ATC_PRESTASHOP_TLS=true` lorsque le serveur MySQL fournit une connexion TLS
  avec un certificat vérifiable.
- `ATC_PRESTASHOP_PAID_STATES` contient les identifiants vérifiés des statuts
  payés à préparer, séparés par des virgules. Écarter les commandes annulées,
  remboursées ou déjà remises.
- `ATC_PRESTASHOP_PRODUCT_MAP` contient les références vérifiées au format JSON.
  Cette variable permet de remplacer les correspondances du fichier versionné.
  Chaque clé associe un identifiant produit et un identifiant de déclinaison
  PrestaShop. Par exemple, `{"10:2":{"productId":"carotte","unit":"kg","quantityFactor":0.5},"99:0":null}`.
  La valeur `null` exclut explicitement un produit hors périmètre. Une absence
  de correspondance place la commande à vérifier. Les valeurs de cet exemple
  sont fictives.

Vérification en lecture seule du 15/12/2026 : seule la base nommée « préprod »
contient les commandes de décembre, malgré son nom. On y a compté six retraits
datés du 15 ou après, et 86 anciens au statut « Paiement accepté ». Le module
de créneaux ne dispose pas d’une colonne explicite indiquant la remise. Ne pas
assimiler ces 86 anciens retraits à des commandes en cours.

Avant de s’appuyer sur ces totaux pour préparer les commandes, comparer dans
les deux interfaces les commandes en cours, leurs créneaux, leurs statuts, leurs
quantités par produit et leurs montants payés. Vérifier comment la remise est
enregistrée dans PrestaShop ou Prestatill Drive. Si des retraits déjà honorés
restent au statut « Paiement accepté », ce statut seul ne permet pas de distinguer
les retraits en cours des anciens. Vérifier le retrait du récapitulatif après un
changement de statut effectué au cours du fonctionnement habituel.

À la bascule Shopify, décider quel système conserve chaque commande en cours.
Le connecteur PrestaShop reste utile tant que des retraits qu’il contient doivent
être honorés. Le prochain connecteur pourra réutiliser le format commun et les
vues, avec un contrôle des commandes transférées pour éviter de les compter
deux fois.
