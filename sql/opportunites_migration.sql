-- opportunites_migration.sql
-- Opportunités (demandé par Louis, déc. 2026) : noter toutes les nouvelles
-- pistes (un appel, un mail, une visite...) pour ne pas les oublier, avant
-- même qu'il y ait un devis, puis en faire un projet d'un clic quand elles
-- se concrétisent (src/pages/Opportunites.jsx).
--
-- Une opportunité vise un client existant (client_id) OU un prospect pas
-- encore enregistré (prospect, texte libre). Une fois transformée en
-- projet, projet_id pointe vers ce projet.
--
-- Idempotent : peut être rejoué sans effet de bord.

create table if not exists public.opportunites (
  id uuid primary key default gen_random_uuid(),
  titre text not null,
  client_id uuid references public.clients(id) on delete set null,
  prospect text,                       -- nom du prospect s'il n'est pas encore client
  contact text,                        -- interlocuteur, téléphone, email... (libre)
  montant_estime numeric,              -- HT, ordre de grandeur
  date_relance date,                   -- prochaine relance prévue
  statut text not null default 'À traiter'
    check (statut in ('À traiter', 'En discussion', 'Projet créé', 'Abandonnée')),
  notes text,
  projet_id uuid references public.projets(id) on delete set null,
  created_by_email text default (auth.jwt() ->> 'email'),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists idx_opportunites_client_id on public.opportunites (client_id);
create index if not exists idx_opportunites_statut on public.opportunites (statut) where deleted_at is null;

-- ── Sécurité (RLS) — même politique que le reste de l'app ──────────────
alter table public.opportunites enable row level security;
drop policy if exists "authenticated_full_access" on public.opportunites;
create policy "authenticated_full_access" on public.opportunites
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ── Historique des modifications (07_historique_modifications.sql) ──
drop trigger if exists audit_trg on public.opportunites;
create trigger audit_trg after insert or update or delete on public.opportunites
  for each row execute function public.audit_trigger_fn();
