-- securite_documents_migration.sql
-- Sécurité (déc. 2026, point n°1 des recommandations) — trois trous
-- relevés par l'analyse de sécurité Supabase :
--
-- 1. Stockage : une règle « allow all » autorisait N'IMPORTE QUI, même sans
--    être connecté, à lire, remplacer ou supprimer tous les fichiers
--    (devis signés, factures, avenants...), et le dossier « documents » était
--    public (tout PDF s'ouvrait avec sa seule adresse). La règle est
--    supprimée — reste celle réservée aux utilisateurs connectés — et le
--    dossier passe en privé : l'app ouvre désormais les documents avec des
--    liens signés temporaires (src/lib/documents.js).
--    ⚠️ Passer le dossier en privé APRÈS la mise en ligne du code qui utilise
--    les liens signés, sinon les liens actuels cessent de fonctionner.
--
-- 2. Fonctions : 7 fonctions « SECURITY DEFINER » pouvaient être appelées
--    sans être connecté, dont next_facture_numero (un inconnu pouvait
--    consommer des numéros de facture et créer des trous dans la
--    numérotation légale). Elles sont réservées aux utilisateurs connectés ;
--    les fonctions de déclencheur (trigger) ne sont plus appelables
--    directement par personne — les déclencheurs, eux, continuent de
--    fonctionner (le droit EXECUTE n'est vérifié qu'à leur création).
--
-- Idempotent.

-- ── 1a. Stockage : plus d'accès anonyme ───────────────────────────────
drop policy if exists "allow all" on storage.objects;

-- ── 2. Fonctions ───────────────────────────────────────────────────────
revoke execute on function public.next_facture_numero() from public, anon;
revoke execute on function public.next_avoir_numero() from public, anon;
revoke execute on function public.profils_utilisateurs_tous() from public, anon;
revoke execute on function public.definir_role_utilisateur(uuid, text) from public, anon;
grant execute on function public.next_facture_numero() to authenticated, service_role;
grant execute on function public.next_avoir_numero() to authenticated, service_role;
grant execute on function public.profils_utilisateurs_tous() to authenticated, service_role;
grant execute on function public.definir_role_utilisateur(uuid, text) to authenticated, service_role;

revoke execute on function public.audit_trigger_fn() from public, anon, authenticated;
revoke execute on function public.set_projet_createur_fn() from public, anon, authenticated;
revoke execute on function public.profils_utilisateurs_proteger_role() from public, anon, authenticated;

-- ── 1b. Dossiers de stockage privés (après mise en ligne du code) ──────
update storage.buckets set public = false where id in ('documents', 'Documents');

-- ── Vérification ─────────────────────────────────────────────────────
select id, public from storage.buckets;
select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects';
