# Composition des paniers dans l’administration

L’onglet Paniers utilise maintenant un éditeur ligne par ligne. L’interface d’import CSV est retirée. Les paniers déjà importés restent dans la même base, avec leurs noms, prix et compositions ; aucune suppression ni migration supplémentaire n’est nécessaire.

## Composer

Choisir le client étudiant concerné ou Panier Saint-Genix, nommer le panier, taper un produit, choisir une suggestion avec les flèches et Entrée ou la souris. Les recherches patate et salade proposent les références correspondantes du catalogue. Entrée passe à la quantité ; Entrée dans la quantité ajoute une nouvelle ligne. Les prix de la grille du client, montants de ligne et total sont affichés. Les lignes totalement vides ne sont pas enregistrées.

Les paniers créés à partir du catalogue utilisent ses références et ses prix. Actualiser les tarifs recharge la grille. Les paniers déjà importés gardent leurs noms et tarifs enregistrés jusqu’à une correction explicite ; ils ne sont pas renommés ni rapprochés automatiquement. Pour ceux-ci, Actualiser les tarifs reprend seulement les références exactes et non ambiguës, en conservant les autres prix ; on peut aussi sélectionner explicitement un produit ou corriger son nom et son prix.

## Retrouver et réutiliser

La bibliothèque se recherche par nom et se filtre par client. Modifier corrige la composition pour les prochaines commandes. Dupliquer prépare une nouvelle composition, initialement non proposée à la commande, sans remplacer le panier d’origine. La case Proposer à la commande et le bouton du même nom activent un panier enregistré. Les commandes déjà passées conservent leurs compositions et prix d’origine.

Les paniers importés S49 restent utilisables pour les 70 Poireaux et 49 Courge étudiants. Le passage de commande reste distinct de la composition. Étudiants : préparation mercredi et livraison jeudi ; Saint-Genix : livraison vendredi.

## Stockage et compatibilité

Le stockage historique des références catalogue et celui des compositions importées sont conservés. Une copie de composition importée réutilise le stockage installé par la migration précédente. Les sauvegardes et la procédure de retour arrière de cette migration restent documentées ci-dessous. Retirer le bloc CSV ne supprime aucun panier ni fichier de sauvegarde. Les anciens utilitaires d’import restent disponibles pour compatibilité technique ; ils ne sont plus proposés dans l’interface.

## Installation MySQL et retour arrière

Migration explicite requise ; aucune migration de schéma automatique dans l’application. Fichier SQL : database/mysql/basket-file-compositions.sql. Le script scripts/migrate-file-baskets.js --apply doit être exécuté uniquement après validation humaine, avant utilisation de l’import direct.

Le script sauvegarde basket_templates, basket_template_items, orders et order_items dans data/backups, relit la sauvegarde et vérifie son SHA-256 et les nombres de lignes avant toute modification. Il ajoute uniquement trois colonnes et un index unique à basket_templates. Les données existantes ne sont pas remplacées.

Pour revenir en arrière tant qu’aucune composition n’a été importée : scripts/migrate-file-baskets.js --rollback-empty, puis retour au code précédent. Le script effectue une nouvelle sauvegarde et refuse si des compositions importées existent. Si l’import a déjà été utilisé, conserver les colonnes et demander une analyse de la sauvegarde : ne pas supprimer les compositions ou restaurer une sauvegarde par-dessus les commandes récentes. Suspendre les modifications de paniers pendant l’installation et un éventuel retour arrière.

Pas de dépendance ajoutée. Formats actuels de téléversement : CSV ; le fichier ODS de planning doit être exporté en CSV avec les prix unitaires.

## Récolte et préparation des étudiants

Les commandes étudiantes livrées un jeudi figurent dans les totaux de récolte, les caisses et le tableau clients du mercredi précédent. La date de livraison enregistrée reste le jeudi, y compris pour les commandes déjà existantes. Les autres clients, notamment Saint-Genix le vendredi, conservent leur regroupement habituel. Chaque commande n’entre que dans un seul groupe de préparation. Les cases à cocher sont associées à cette date de préparation ; elles ne sont effacées à la validation que lorsqu’aucune commande active de ce groupe ne reste.

## Commandes administrateur et disponibilités

Les produits à l’unité du passage de commande viennent des mêmes disponibilités que le portail du client choisi, avec sa grille, les masquages et les quantités restantes. Pour une autre livraison choisie par l’administrateur, la liste est rechargée sur cette date. Les paniers prédéfinis restent disponibles séparément. La saisie des produits peut être filtrée par catégorie et par nom ; l’enregistrement de cette interface contrôle les allocations côté serveur. Les commandes administrateur existantes hors de ce mode ne sont pas modifiées.

## Caisses sur tablette

Les caisses sont désormais calculées dans le récapitulatif côté serveur et transmises avec chaque groupe de préparation. L’interface montre la rubrique même lorsqu’aucun conditionnement n’est reconnu. Aucune règle CSS ne masque cette rubrique sur tablette ; une différence due à un ancien onglet ou à un cache navigateur reste à vérifier sur l’appareil concerné. Après déploiement, recharger entièrement la page sur chaque appareil.

## Destinations étudiantes

Créer dans Clients deux comptes avec, par exemple, les identifiants `panier-etudiant-chambery` et `panier-etudiant-la-motte-servolex`, avec la même grille tarifaire que le compte étudiant existant. Les noms affichés peuvent être Panier étudiant Chambéry et Panier étudiant La Motte-Servolex. Un compte nommé Panier étudiant Lamotte est aussi reconnu, même avec un identifiant différent. Il n’est pas nécessaire de recréer ou renommer son identifiant ; le libellé Panier étudiant permet de reconnaître cette famille de clients.

Les trois comptes étudiants partagent les compositions actives : pas de nouvelle saisie ni duplication obligatoire des paniers existants. La modification d’une composition partagée s’applique aux futures commandes des deux destinations. Les commandes gardent le client choisi, leur livraison jeudi et leur préparation mercredi ; le récapitulatif affiche un bloc de paniers distinct par client pour les palettes et un total de récolte commun. Saint-Genix reste séparé.

Aucun compte de production n’est créé automatiquement. Les anciennes commandes restent sous leur client d’origine : aucune répartition entre les deux destinations n’est devinée ou effectuée. Pas de migration supplémentaire.
