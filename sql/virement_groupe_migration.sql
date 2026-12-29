-- Virement groupé Qonto (demandé par Louis, déc. 2026) — voir
-- src/lib/virements.js et src/components/VirementGroupe.jsx.
--   * fournisseurs.iban : compte à créditer ;
--   * factures_frs.virement_prepare_le : date à laquelle la facture a été
--     mise dans un fichier de virement, pour ne pas la payer deux fois en
--     attendant le rapprochement bancaire. Ne change pas son statut.
-- Aucune donnée existante n'est modifiée.
alter table fournisseurs add column if not exists iban text;
alter table factures_frs add column if not exists virement_prepare_le timestamptz;
