-- Migration explicite uniquement, après sauvegarde vérifiée.
ALTER TABLE basket_templates
  ADD COLUMN file_key VARCHAR(191) NULL,
  ADD COLUMN file_composition LONGTEXT NULL,
  ADD COLUMN revision INT UNSIGNED NOT NULL DEFAULT 0,
  ADD UNIQUE KEY basket_file_reference (partner_id, file_key);
