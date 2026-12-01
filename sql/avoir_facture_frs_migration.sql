-- avoir_facture_frs_migration.sql
-- Avoirs fournisseurs (demandé par Louis, déc. 2026) : la Boîte de
-- réception doit reconnaître une facture d'avoir reçue par email et
-- l'intégrer comme telle, au lieu de la saisir comme une facture normale.
--
-- Même modèle que les avoirs clients (sql/avoir_facture_cli_migration.sql) :
-- un avoir est une ligne de factures_frs au montant NÉGATIF (il vient en
-- déduction des achats, de la TVA déductible et de ce qui reste à payer au
-- fournisseur), marqué type_facture = 'avoir', avec en option la facture
-- d'origine qu'il corrige.
--
-- Côté Boîte de réception, deux suggestions de plus repérées dans le PDF
-- (voir estUnAvoir / factureOrigineDetectee dans api/import-factures-frs.js) :
-- « c'est un avoir » et la facture d'origine citée dedans. Toujours
-- modifiables avant validation (BoiteReceptionFactures.jsx).
--
-- Idempotent.

alter table public.factures_frs
  add column if not exists type_facture text not null default 'facture',
  add column if not exists facture_origine_id uuid references public.factures_frs(id),
  add column if not exists facture_origine_numero text;

alter table public.factures_frs drop constraint if exists factures_frs_type_facture_check;
alter table public.factures_frs add constraint factures_frs_type_facture_check
  check (type_facture in ('facture', 'avoir'));

comment on column public.factures_frs.type_facture is
  'facture | avoir. Un avoir a un montant_ht négatif (déduction des achats et de la TVA déductible) — voir sql/avoir_facture_frs_migration.sql.';

alter table public.factures_frs_a_traiter
  add column if not exists est_avoir_detecte boolean not null default false,
  add column if not exists facture_origine_detectee_id uuid references public.factures_frs(id);

-- ── Vérification ─────────────────────────────────────────────────────
select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name in ('factures_frs', 'factures_frs_a_traiter')
  and column_name in ('type_facture', 'facture_origine_id', 'facture_origine_numero', 'est_avoir_detecte', 'facture_origine_detectee_id')
order by table_name, column_name;
