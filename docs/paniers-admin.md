# Compositions importées et commandes

## Parcours

Dans Paniers, choisir Panier étudiant ou Panier Saint-Genix, puis le CSV. L’aperçu apparaît automatiquement : les noms, unités, quantités et prix viennent du fichier, sans association au catalogue. Valider pour enregistrer. L’import complet est transactionnel sous MySQL : une erreur annule tout le lot.

Colonnes : `Référence;Panier;Produit;Quantité;Unité;Prix unitaire`. Référence est facultative mais recommandée pour conserver une identité même en cas de changement du nom. Répéter la référence et le nom du panier sur chaque ligne de sa composition. Exemple : `2026-S49-POIREAUX`. Les quantités sont celles d’un seul panier, au maximum deux décimales ; prix en euros par kg ou pièce, au maximum quatre décimales. Un prix zéro est accepté explicitement ; un prix vide est refusé. CSV UTF-8, séparateur point-virgule ou virgule.

Un même produit et une même unité ne figurent qu’une fois dans un panier. Les produits importés n’ajoutent ni ne modifient de référence dans le catalogue professionnel. Le tarif du fichier fait foi pour ces compositions. Les paniers créés manuellement avec le catalogue conservent leur fonctionnement.

## Noms, prix et réimports

Modifier sur la carte du panier ouvre l’éditeur de sa composition importée : noms, quantités, unités et prix sont modifiables. Ces changements concernent les futures commandes. Les commandes déjà passées conservent leurs noms, prix et compositions enregistrés à l’époque.

Un CSV avec une référence déjà présente propose de remplacer la composition existante. La référence doit rester identique quand on corrige le nom dans le fichier. L’aperçu affiche ce remplacement avant validation ; si une autre personne a modifié la composition entre-temps, l’enregistrement est refusé et il faut actualiser l’aperçu. Les changements manuels ne sont donc pas écrasés par un aperçu périmé. Après une modification manuelle, reporter la correction dans le fichier de planning avant le prochain import, ou vérifier soigneusement le nouvel aperçu. Aucun synchronisme avec un fichier local externe n’est possible sans nouvel import.

Sans colonne Référence, l’identité initiale est dérivée du nom : renommer ensuite ce nom dans le CSV crée une nouvelle identité. Un nom déjà pris par un autre panier est refusé. Les références sont propres à chaque client et doivent inclure l’année et la semaine pour garder les semaines séparées.

## Commandes

L’onglet Passage de commande permet de commander au nom de tout client actif sans son code. Les compositions importées utilisent leurs propres prix. Les quantités de légumes sont calculées côté serveur. Les commandes restent actives à préparer. La confirmation par mail est à cocher.

Étudiants : préparation mercredi, livraison jeudi. Saint-Genix : livraison vendredi. Pour S49 étudiants : 70 Poireaux et 49 Courge, livraison du 3 décembre 2026. Aucune commande réelle n’est créée par l’installation.

## Installation MySQL et retour arrière

Migration explicite requise ; aucune migration de schéma automatique dans l’application. Fichier SQL : database/mysql/basket-file-compositions.sql. Le script scripts/migrate-file-baskets.js --apply doit être exécuté uniquement après validation humaine, avant utilisation de l’import direct.

Le script sauvegarde basket_templates, basket_template_items, orders et order_items dans data/backups, relit la sauvegarde et vérifie son SHA-256 et les nombres de lignes avant toute modification. Il ajoute uniquement trois colonnes et un index unique à basket_templates. Les données existantes ne sont pas remplacées.

Pour revenir en arrière tant qu’aucune composition n’a été importée : scripts/migrate-file-baskets.js --rollback-empty, puis retour au code précédent. Le script effectue une nouvelle sauvegarde et refuse si des compositions importées existent. Si l’import a déjà été utilisé, conserver les colonnes et demander une analyse de la sauvegarde : ne pas supprimer les compositions ou restaurer une sauvegarde par-dessus les commandes récentes. Suspendre les modifications de paniers pendant l’installation et un éventuel retour arrière.

Pas de dépendance ajoutée. Formats actuels de téléversement : CSV ; le fichier ODS de planning doit être exporté en CSV avec les prix unitaires.
