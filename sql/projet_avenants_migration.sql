-- projet_avenants_migration.sql
-- Suivi des avenants (plus- et moins-values) après signature du devis —
-- demandé par Louis (nov. 2026) : une fois le devis signé, toute
-- modification des lignes doit repasser par une validation, sinon on perd
-- le fil de ce que le client a réellement accepté.
--
-- Principe (voir src/lib/avenants.js et ProjetDetail.jsx) :
--   * à la validation de l'étape « Devis signé », l'ERP fige une photo du
--     devis (lignes + remise) : c'est l'enregistrement n°0 ;
--   * les lignes restent modifiables ensuite, mais tout écart avec la
--     dernière photo validée s'affiche comme « avenant en attente », avec
--     son détail et un PDF d'avenant à faire signer ;
--   * « Valider l'avenant » demande le document signé et enregistre une
--     nouvelle photo (n°1, 2, ...) ;
--   * tant qu'un avenant n'est pas validé, l'ERP reste bloqué sur le
--     dernier montant signé (projets.montant_signe_ht) pour la facturation,
--     le reste à facturer et le passage en Finalisation.
--
-- Idempotent : peut être rejoué sans effet de bord.

create table if not exists public.projet_avenants (
  id uuid primary key default gen_random_uuid(),
  projet_id uuid not null references public.projets(id) on delete cascade,
  numero integer not null,                     -- 0 = devis signé, 1, 2... = avenants
  montant_ht numeric not null,                 -- montant HT net (remise déduite) après cette version
  ecart_ht numeric not null default 0,         -- plus-value (+) ou moins-value (−) par rapport à la version précédente
  lignes jsonb not null default '[]'::jsonb,   -- photo des lignes du devis à cette version
  remise jsonb,                                -- {remise_active, remise_type, remise_valeur} à cette version
  detail jsonb,                                -- ajouts / suppressions / modifications, pour l'historique et le PDF
  description text,
  fichier_path text,                           -- document signé, bucket « documents »
  valide_le timestamptz not null default now(),
  valide_par text default (auth.jwt() ->> 'email'),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create unique index if not exists projet_avenants_numero_unique
  on public.projet_avenants (projet_id, numero) where deleted_at is null;
create index if not exists idx_projet_avenants_projet_id on public.projet_avenants (projet_id);

-- ── Sécurité (RLS) — même politique que le reste de l'app ──────────────
alter table public.projet_avenants enable row level security;
drop policy if exists "authenticated_full_access" on public.projet_avenants;
create policy "authenticated_full_access" on public.projet_avenants
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ── Historique des modifications (07_historique_modifications.sql) ──
drop trigger if exists audit_trg on public.projet_avenants;
create trigger audit_trg after insert or update or delete on public.projet_avenants
  for each row execute function public.audit_trigger_fn();

-- Montant signé en vigueur (devis signé + avenants validés), recopié sur le
-- projet pour que les autres pages (liste des projets, trésorerie...) n'aient
-- pas à recharger l'historique. NULL = pas encore signé.
alter table public.projets add column if not exists montant_signe_ht numeric;
comment on column public.projets.montant_signe_ht is
  'Montant HT net signé en vigueur : devis signé + avenants validés (voir projet_avenants). NULL tant que le devis n''est pas signé. Tant qu''un avenant attend sa validation, c''est ce montant qui fait foi pour la facturation.';

-- ── Reprise de l'existant ──────────────────────────────────────────────
-- Les projets déjà signés avant cette mise en place n'ont pas de photo du
-- devis au moment de la signature : on prend les lignes telles qu'elles
-- sont aujourd'hui comme référence (n°0). Même calcul du total que l'ERP
-- (lots + lignes sans lot comptées, voir ligneCompteDansTotal), remise
-- exceptionnelle déduite (voir montantRemiseProjet).
with lignes_projet as (
  select l.projet_id,
    jsonb_agg(jsonb_build_object(
      'id', l.id, 'type', l.type, 'ordre', l.ordre, 'numero', l.numero, 'lot', l.lot,
      'categorie', l.categorie, 'descriptif', l.descriptif, 'unite', l.unite, 'qte', l.qte,
      'prix_unit_ht', l.prix_unit_ht, 'total_ht', l.total_ht, 'coeff', l.coeff,
      'prix_achat_ht', l.prix_achat_ht, 'total_achat', l.total_achat,
      'categorie_ligne', l.categorie_ligne, 'variante_active', l.variante_active
    ) order by l.ordre) as lignes,
    coalesce(sum(l.total_ht) filter (
      where l.type = 'lot'
         or (l.type = 'ligne' and coalesce(l.lot, '') = ''
             and coalesce(l.categorie_ligne, 'negoce') not in ('option', 'texte')
             and not (l.categorie_ligne = 'variante' and l.variante_active = false))
    ), 0) as brut
  from public.projet_lignes l
  where l.deleted_at is null
  group by l.projet_id
),
a_reprendre as (
  select p.id as projet_id,
    coalesce(lp.lignes, '[]'::jsonb) as lignes,
    coalesce(lp.brut, 0) as brut,
    p.remise_active, p.remise_type, coalesce(p.remise_valeur, 0) as remise_valeur
  from public.projets p
  left join lignes_projet lp on lp.projet_id = p.id
  where p.deleted_at is null
    and p.statut in ('Devis signé', 'En cours', 'Finalisation', 'Clôturé')
    and not exists (select 1 from public.projet_avenants a where a.projet_id = p.id and a.deleted_at is null)
)
insert into public.projet_avenants (projet_id, numero, montant_ht, ecart_ht, lignes, remise, description, valide_par)
select projet_id, 0,
  round((brut - case when remise_active
    then least(greatest(0, case when remise_type = 'montant' then remise_valeur else brut * remise_valeur / 100 end), brut)
    else 0 end)::numeric, 2),
  0, lignes,
  jsonb_build_object('remise_active', coalesce(remise_active, false), 'remise_type', coalesce(remise_type, 'pourcentage'), 'remise_valeur', remise_valeur),
  'Référence reprise à la mise en place des avenants (30/11/2026) : devis signé avant cette date, lignes telles qu''elles étaient ce jour-là.',
  'système'
from a_reprendre;

update public.projets p
set montant_signe_ht = a.montant_ht
from (
  select distinct on (projet_id) projet_id, montant_ht
  from public.projet_avenants
  where deleted_at is null
  order by projet_id, numero desc
) a
where a.projet_id = p.id
  and p.montant_signe_ht is distinct from a.montant_ht;

-- ── Vérification ─────────────────────────────────────────────────────
select p.nom, p.statut, p.montant_signe_ht, a.numero, a.montant_ht
from public.projets p
join public.projet_avenants a on a.projet_id = p.id and a.deleted_at is null
where p.deleted_at is null
order by p.nom, a.numero;
