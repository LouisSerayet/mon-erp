-- batiments_migration.sql
-- Bâtiments (demandé par Louis, déc. 2026) : regrouper les devis/projets
-- d'un même client par bâtiment (immeuble, site) — ex. chez SWISS LIFE,
-- « AUDIT CVC » et « REMISE EN ETAT BOETIE » sont au 112 rue La Boétie.
--
-- Règles retenues avec Louis :
--   * un bâtiment appartient à UN client (choisi après le client du projet) ;
--   * un projet est rattaché à zéro ou un bâtiment (projets.batiment_id) ;
--   * l'adresse du bâtiment pré-remplit l'adresse de chantier des projets
--     qui n'en ont pas.
-- Affichage : liste des projets (filtre + regroupement), fiche bâtiment
-- (/batiments/:id), fiche client, fiche projet (src/pages/Batiment.jsx,
-- Projets.jsx, Clients.jsx, ProjetDetail.jsx, src/lib/batiments.js).
--
-- Idempotent : peut être rejoué sans effet de bord.

create table if not exists public.batiments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  nom text not null,
  adresse text,
  notes text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists idx_batiments_client_id on public.batiments (client_id);
create unique index if not exists batiments_client_nom_unique
  on public.batiments (client_id, lower(nom)) where deleted_at is null;

-- « on delete set null » : supprimer un bâtiment ne supprime jamais ses
-- projets, ils redeviennent simplement « sans bâtiment ».
alter table public.projets
  add column if not exists batiment_id uuid references public.batiments(id) on delete set null;
create index if not exists idx_projets_batiment_id on public.projets (batiment_id);

-- ── Sécurité (RLS) — même politique que le reste de l'app ──────────────
alter table public.batiments enable row level security;
drop policy if exists "authenticated_full_access" on public.batiments;
create policy "authenticated_full_access" on public.batiments
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ── Historique des modifications (07_historique_modifications.sql) ──
drop trigger if exists audit_trg on public.batiments;
create trigger audit_trg after insert or update or delete on public.batiments
  for each row execute function public.audit_trigger_fn();

-- ── Vérification ─────────────────────────────────────────────────────
select (select count(*) from public.batiments) as batiments,
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'projets' and column_name = 'batiment_id') as colonne_projets;
