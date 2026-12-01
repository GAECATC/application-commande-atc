# Paniers et commandes administrateur

Dans Paniers, seules les compositions des clients `panier-etudiant` et `panier-saint-genix` sont proposées à la création. Leurs compositions restent indépendantes.

## Import

Première version : CSV UTF-8, séparateur point-virgule ou virgule, colonnes `Panier;Produit;Quantité;Unité`. Décimales françaises acceptées. Unités kg ou pièce/Pce. Une ligne par produit et panier. Utiliser le nom exact du catalogue ou son identifiant ; aucune correspondance approximative automatique. Si un nom est inconnu ou ambigu, l’aperçu propose de choisir un produit du catalogue dans la même unité. Le choix s’applique à ce nom et cette unité dans tout le fichier, puis est vérifié de nouveau à l’enregistrement. Les choix sont remis à zéro lors d’un changement de fichier ou de client. Choisir le client avant l’aperçu. Les prix proviennent de sa grille, pas du fichier. Modèle téléchargeable dans l’application ; ses lignes sont des exemples à remplacer par la composition complète.

L’aperçu ne modifie rien. L’enregistrement contrôle à nouveau le fichier, les produits et les noms déjà présents, y compris les paniers inactifs. L’import crée de nouvelles compositions, sans remplacer les précédentes. En cas d’interruption pendant plusieurs enregistrements, certains paniers peuvent avoir été enregistrés : actualiser la liste avant de reprendre. Les imports simultanés du même fichier ne sont pas pris en charge ; une seule personne importe à la fois.

## Passage de commande

Un onglet administrateur permet de choisir tout client actif sans ressaisir son code, puis la livraison, les nombres de paniers et éventuellement des produits à l’unité. Le serveur recalcule les quantités à partir des compositions enregistrées et applique les prix du client. L’enregistrement crée une commande active dans le récapitulatif de préparation, sans la valider/archiver. Les compositions sont figées dans la commande existante pour conserver l’historique.

La confirmation par mail est décochée au départ. En cas de résultat réseau incertain, vérifier les commandes avant de recommencer. Le bouton est bloqué pendant l’enregistrement puis jusqu’à la demande d’une nouvelle commande.

Étudiants : livraison jeudi, préparation mercredi (affichée dans la saisie et les cartes de préparation). Saint-Genix : livraison vendredi. Les dates de livraison passées et les mauvais jours de ces deux clients sont refusés. Les autres clients peuvent être commandés manuellement à une date choisie par l’administrateur.

Aucune migration, aucune dépendance ajoutée. Aucune commande réelle n’est créée par la livraison du code. Pour S49 : 70 Poireaux et 49 Courge étudiants à saisir après vérification des compositions et de la livraison du 3 décembre 2026.
