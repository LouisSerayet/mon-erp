// Opportunités (sql/opportunites_migration.sql, pages/Opportunites.jsx) :
// pistes notées avant tout devis, transformées en projet quand elles se
// concrétisent.

export const STATUTS_OPPORTUNITE = ['À traiter', 'En discussion', 'Projet créé', 'Abandonnée']
export const STATUTS_ACTIFS = ['À traiter', 'En discussion']

export const estActive = op => STATUTS_ACTIFS.includes(op?.statut)

// Date du jour au format ISO local (yyyy-mm-dd), pour comparer aux colonnes date.
export function aujourdhuiIso(d = new Date()) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

// Relance à faire : date de relance atteinte ou dépassée, sur une piste active.
export const aRelancer = (op, aujourdhui = aujourdhuiIso()) => estActive(op) && !!op.date_relance && op.date_relance <= aujourdhui

// Client existant ou prospect saisi à la main.
export const nomTiers = (op, clients) => (op?.client_id && (clients || []).find(c => c.id === op.client_id)?.nom) || op?.prospect || ''

// Ordre d'affichage : relances dues d'abord (la plus ancienne en tête),
// puis les pistes actives par date de relance, puis les plus récentes.
export function trierOpportunites(ops, aujourdhui = aujourdhuiIso()) {
  const rang = op => (aRelancer(op, aujourdhui) ? 0 : estActive(op) ? 1 : 2)
  return [...(ops || [])].sort((a, b) =>
    rang(a) - rang(b)
    || (a.date_relance || '9999').localeCompare(b.date_relance || '9999')
    || String(b.created_at || '').localeCompare(String(a.created_at || '')))
}
