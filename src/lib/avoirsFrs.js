// Imputation des avoirs fournisseurs — demandé par Louis (déc. 2026) :
// « s'il y a un avoir, ça devrait s'automatiser ». Un avoir fournisseur
// (factures_frs.type_facture = 'avoir', montant négatif — voir
// sql/avoir_facture_frs_migration.sql) vient en déduction d'une facture
// précise, sa facture d'origine. Une fois rattaché :
//   * s'il couvre tout ce qui reste dû sur la facture, la facture et
//     l'avoir passent tous deux à « Payée » (soldés l'un par l'autre, plus
//     d'alerte « Impayée (en retard) ») ;
//   * s'il n'en couvre qu'une partie, les deux restent « À payer » : la
//     facture affiche le reste dû après avoir, et l'avoir (négatif) continue
//     de venir en déduction dans les totaux à payer et la trésorerie. Ils
//     passent ensemble à « Payée » quand la facture est réglée (voir
//     avoirsAMarquerPayes, appelé à l'enregistrement de la facture).
//
// Utilisé par la Boîte de réception (validation d'un avoir) et par l'onglet
// Factures frs d'un projet (rattachement d'un avoir après coup).

const arrondi = n => Math.round((Number(n) || 0) * 100) / 100

export const estAvoir = f => f?.type_facture === 'avoir'

// Avoirs déjà rattachés à une facture.
export function avoirsDeLaFacture(facture, factures) {
  return (factures || []).filter(a => estAvoir(a) && a.facture_origine_id === facture.id)
}

// Ce qui reste dû sur une facture une fois ses avoirs déduits.
export function resteApresAvoirs(facture, factures) {
  return arrondi((Number(facture.montant_ht) || 0) + avoirsDeLaFacture(facture, factures).reduce((s, a) => s + (Number(a.montant_ht) || 0), 0))
}

// Factures sur lesquelles un avoir peut être imputé : même fournisseur,
// pas un avoir, pas déjà réglée. Celles de la même commande d'abord.
export function facturesImputables(avoir, factures) {
  return (factures || [])
    .filter(f => !estAvoir(f) && f.id !== avoir.id && f.fournisseur_id === avoir.fournisseur_id && f.statut !== 'Payée' && (Number(f.montant_ht) || 0) > 0)
    .sort((a, b) => Number(b.commande_id === avoir.commande_id) - Number(a.commande_id === avoir.commande_id))
}

// Facture d'origine la plus probable quand le PDF de l'avoir n'en cite
// aucune : une facture imputable dont le reste dû est exactement le montant
// de l'avoir (même commande en priorité). Sinon rien — mieux vaut laisser
// choisir que deviner.
export function origineProbable(avoir, factures) {
  const montant = Math.abs(Number(avoir.montant_ht) || 0)
  if (!montant) return null
  return facturesImputables(avoir, factures).find(f => Math.abs(resteApresAvoirs(f, factures) - montant) < 0.01) || null
}

// Statuts à appliquer après rattachement de `avoir` à `origine` (avoir pas
// encore compté dans `factures`, ou déjà : les deux cas sont gérés).
export function statutsApresImputation(avoir, origine, factures) {
  const autres = (factures || []).filter(a => a.id !== avoir.id)
  const reste = arrondi(resteApresAvoirs(origine, autres) + (Number(avoir.montant_ht) || 0))
  const soldee = reste <= 0.01
  return { reste, soldee, statutAvoir: soldee ? 'Payée' : 'À payer', statutOrigine: soldee ? 'Payée' : origine.statut }
}

// Rattache l'avoir à sa facture d'origine et met les statuts à jour (voir
// en tête de fichier). Renvoie un message d'erreur, ou null.
export async function imputerAvoirFrs(supabase, avoir, origine, factures) {
  const { reste, soldee, statutAvoir, statutOrigine } = statutsApresImputation(avoir, origine, factures)
  const { error } = await supabase.from('factures_frs')
    .update({ facture_origine_id: origine.id, facture_origine_numero: origine.numero || null, statut: statutAvoir })
    .eq('id', avoir.id)
  if (error) return 'Avoir non rattaché : ' + error.message
  if (soldee && origine.statut !== statutOrigine) {
    const { error: errOrigine } = await supabase.from('factures_frs').update({ statut: statutOrigine }).eq('id', origine.id)
    if (errOrigine) return 'Avoir rattaché, mais la facture ' + (origine.numero || '') + ' n\'a pas pu passer à « Payée » : ' + errOrigine.message
  }
  return reste < -0.01 ? 'Avoir rattaché, mais il dépasse ce qui restait dû sur la facture ' + (origine.numero || '') + ' : vérifie le montant.' : null
}

// Quand une facture passe à « Payée », ses avoirs encore « À payer »
// (imputation partielle) sont réglés avec elle.
export function avoirsAMarquerPayes(facture, factures) {
  return avoirsDeLaFacture(facture, factures).filter(a => a.statut !== 'Payée')
}
