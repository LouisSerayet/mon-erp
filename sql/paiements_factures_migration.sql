-- Paiements partiels (demandé par Louis, déc. 2026) — cas KOESIO : une
-- facture réglée en deux virements (le HT, puis la TVA) était passée en
-- « Payée » dès le premier. Une ligne = la part d'un virement Qonto affectée
-- à une facture ; le reste dû s'en déduit (voir src/lib/paiements.js).
--
-- factures_cli.paiement_verifie_le : facture « Payée » dont le virement est
-- inférieur au TTC, mais que Louis a contrôlée (ex. facture sans TVA) — elle
-- n'est plus signalée dans le rapprochement.
--
-- Aucune donnée existante n'est modifiée. Idempotent.

create table if not exists public.paiements_factures (
  id uuid primary key default gen_random_uuid(),
  facture_cli_id uuid references public.factures_cli(id) on delete cascade,
  facture_frs_id uuid references public.factures_frs(id) on delete cascade,
  depense_id uuid references public.depenses_generales(id) on delete cascade,
  qonto_transaction_id text not null,
  libelle text,
  montant numeric not null check (montant > 0), -- TTC, toujours positif
  date_paiement date,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint paiements_factures_une_facture check (num_nonnulls(facture_cli_id, facture_frs_id, depense_id) = 1)
);

-- Un même virement ne compte qu'une fois par facture (double clic, deux
-- onglets ouverts en même temps...).
create unique index if not exists paiements_factures_cli_unique on public.paiements_factures (qonto_transaction_id, facture_cli_id) where deleted_at is null and facture_cli_id is not null;
create unique index if not exists paiements_factures_frs_unique on public.paiements_factures (qonto_transaction_id, facture_frs_id) where deleted_at is null and facture_frs_id is not null;
create unique index if not exists paiements_factures_dep_unique on public.paiements_factures (qonto_transaction_id, depense_id) where deleted_at is null and depense_id is not null;

alter table public.factures_cli add column if not exists paiement_verifie_le timestamptz;

-- ── Sécurité (RLS) — même politique que le reste de l'app ──────────────
alter table public.paiements_factures enable row level security;
drop policy if exists "authenticated_full_access" on public.paiements_factures;
create policy "authenticated_full_access" on public.paiements_factures
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ── Historique des modifications ────────────────────────────────────
drop trigger if exists audit_trg on public.paiements_factures;
create trigger audit_trg after insert or update or delete on public.paiements_factures
  for each row execute function public.audit_trigger_fn();
