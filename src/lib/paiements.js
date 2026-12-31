// Paiements reçus (ou envoyés) par facture — demandé par Louis, déc. 2026,
// après le cas KOESIO : le HT payé le 15/12, la TVA le 29/12, et la facture
// passée en « Payée » dès le premier virement. Chaque virement Qonto affecté
// à une facture est une ligne de paiements_factures (voir
// sql/paiements_factures_migration.sql) ; une facture n'est soldée que
// lorsque leur total atteint le TTC dû.
//
// Les factures réglées avant cette table n'ont pas de ligne : leur virement
// n'est connu que par qonto_transaction_id (voir facturesAControler).

import { ttcDepuisHt, tauxTvaDepense } from './tva'
import { montantTtcFrs } from './virements'

export const TOLERANCE = 0.02 // arrondis au centime
const arrondi = n => Math.round((Number(n) || 0) * 100) / 100

const COLONNE = { factures_cli: 'facture_cli_id', factures_frs: 'facture_frs_id', depenses_generales: 'depense_id' }

export const montantTransaction = tx => Math.abs(Number(tx?.amount_cents) || 0) / 100
export const dateTransaction = tx => (tx?.settled_at || tx?.emitted_at || '').slice(0, 10) || null

// TTC dû. Clients : taux du projet (0 % = facture sans TVA). Fournisseurs :
// HT seul en autoliquidation. Les jointures nécessaires sont projets(taux_tva)
// côté client, fournisseurs(autoliquidation) et commandes(regime_tva) côté
// fournisseur.
export function montantDu(table, f) {
  if (table === 'factures_cli') return ttcDepuisHt(f.montant_ht || 0, f.projets?.taux_tva ?? 20)
  if (table === 'factures_frs') return montantTtcFrs(f)
  return ttcDepuisHt(f.montant_ht || 0, f.taux_tva ?? tauxTvaDepense(f.categorie))
}

// Tous les paiements actifs. disponible = false tant que la migration n'est
// pas passée : l'ERP fonctionne alors sans paiements partiels.
export async function chargerPaiements(supabase) {
  const liste = []
  for (let debut = 0; ; debut += 1000) {
    const { data, error } = await supabase.from('paiements_factures')
      .select('*, factures_cli(deleted_at), factures_frs(deleted_at), depenses_generales(deleted_at)')
      .is('deleted_at', null).order('created_at').order('id').range(debut, debut + 999)
    if (error) {
      if (tableAbsente(error)) return { disponible: false, liste: [] }
      throw error
    }
    // Facture à la Corbeille : son virement redevient disponible.
    liste.push(...(data || []).filter(p => !(p.factures_cli || p.factures_frs || p.depenses_generales)?.deleted_at))
    if ((data || []).length < 1000) return { disponible: true, liste }
  }
}

const tableAbsente = error => ['42P01', 'PGRST205', 'PGRST200'].includes(error?.code)

// Ajoute à chaque facture : du (TTC), recu, reste, resteHt (part HT du reste,
// pour les totaux affichés en HT) et ses paiements.
export function avecPaiements(table, factures, paiements) {
  const parFacture = new Map()
  for (const p of paiements || []) {
    const id = p[COLONNE[table]]
    if (!id) continue
    if (!parFacture.has(id)) parFacture.set(id, [])
    parFacture.get(id).push(p)
  }
  return (factures || []).map(f => {
    const siens = parFacture.get(f.id) || []
    const du = montantDu(table, f)
    const recu = arrondi(siens.reduce((s, p) => s + (Number(p.montant) || 0), 0))
    const reste = arrondi(du - recu)
    return { ...f, du, recu, reste, resteHt: recu && du ? arrondi((f.montant_ht || 0) * reste / du) : (f.montant_ht || 0), paiements: siens }
  })
}

// Factures clients « Payées » dont les virements n'atteignent pas le TTC.
// Le virement d'une facture réglée avant paiements_factures est retrouvé par
// son identifiant ; s'il couvrait plusieurs factures, il est réparti au
// prorata. Une facture sans virement retrouvé est comptée à part : on ne
// peut rien en dire.
export function facturesAControler(factures, transactions) {
  const parId = new Map((transactions || []).map(t => [t.transaction_id, t]))
  const payees = (factures || []).filter(f => f.statut === 'Payée' && f.montant_ht > 0 && f.type_facture !== 'avoir')
  const duParTransaction = {}
  for (const f of payees) if (!f.recu && f.qonto_transaction_id) duParTransaction[f.qonto_transaction_id] = (duParTransaction[f.qonto_transaction_id] || 0) + f.du

  const aControler = []
  let nonVerifiables = 0
  for (const f of payees) {
    if (f.paiement_verifie_le) continue
    let facture = f
    if (!f.recu) {
      const tx = parId.get(f.qonto_transaction_id)
      if (!tx) { nonVerifiables++; continue }
      const recu = arrondi(montantTransaction(tx) * f.du / duParTransaction[f.qonto_transaction_id])
      const reste = arrondi(f.du - recu)
      facture = { ...f, recu, reste, paiementInitial: { transaction: tx, montant: recu } }
    }
    if (facture.reste > TOLERANCE) aControler.push(facture)
  }
  return { aControler, nonVerifiables }
}

// Répartit un virement entre plusieurs factures : chacune son reste dû s'il
// suffit, chacune son HT s'il couvre exactement le total HT, sinon dans
// l'ordre donné jusqu'à épuisement.
export function repartirVirement(factures, montant) {
  const total = arrondi(factures.reduce((s, f) => s + f.reste, 0))
  const totalHt = arrondi(factures.reduce((s, f) => s + (f.montant_ht || 0), 0))
  const enHt = montant < total - TOLERANCE && factures.every(f => !f.recu) && Math.abs(totalHt - montant) <= TOLERANCE
  let disponible = montant >= total - TOLERANCE ? total : montant
  return factures.map(f => {
    const part = enHt ? arrondi(f.montant_ht) : arrondi(Math.min(f.reste, Math.max(0, disponible)))
    disponible = arrondi(disponible - part)
    return { facture: f, montant: part, soldee: f.reste - part <= TOLERANCE }
  })
}

// Enregistre la part d'un virement affectée à une facture — et, pour une
// facture réglée avant cette table, son premier virement, pour que le total
// soit juste. Renvoie { error, absente }.
export async function enregistrerPaiement(supabase, table, facture, transaction, montant) {
  const ligne = (tx, m) => ({
    [COLONNE[table]]: facture.id, qonto_transaction_id: tx.transaction_id, montant: arrondi(m),
    libelle: tx.label || tx.reference || null, date_paiement: dateTransaction(tx),
  })
  const lignes = [
    ...(facture.paiementInitial ? [ligne(facture.paiementInitial.transaction, facture.paiementInitial.montant)] : []),
    ...(transaction ? [ligne(transaction, montant)] : []),
  ].filter(l => l.montant > 0)
  if (!lignes.length) return { error: null }
  const { error } = await supabase.from('paiements_factures').insert(lignes)
  if (error?.code === '23505') return { error: null } // déjà enregistré (autre onglet)
  return { error, absente: tableAbsente(error) }
}
