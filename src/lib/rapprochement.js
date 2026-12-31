// Rapprochement bancaire Qonto <-> factures clients / fournisseurs.
//
// Principe : on compare ce qui reste dû en TTC sur chaque facture ouverte
// (voir lib/paiements.js) aux transactions Qonto du bon sens — crédit pour
// une facture client, débit pour une facture fournisseur. Trois niveaux :
//
//  - "exact"   : le numéro de facture apparaît dans le libellé ou la
//                référence ET le montant solde la facture -> appliqué
//                automatiquement (le statut passe à "Payée").
//  - "montant" : le montant solde la facture, sans numéro trouvé -> à
//                valider (plusieurs factures peuvent avoir le même montant).
//  - "partiel" : le virement ne couvre pas tout — le HT sans la TVA, ou un
//                montant inférieur avec le numéro de facture -> à valider ;
//                la facture reste ouverte avec son reste dû.
//
// Une fois appliqué, le lien facture <-> transaction est conservé
// (qonto_transaction_id) pour ne jamais réutiliser la même transaction sur
// une autre facture lors d'un rapprochement ultérieur.

import { enregistrerPaiement, repartirVirement, montantTransaction } from './paiements'
import { ttcDepuisHt } from './tva'

const TOLERANCE_CENTIMES = 2 // arrondis de calcul (ex. 314.395 -> 314,40)

function normaliser(s) {
  return (s || '')
    .toString()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // accents
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

// Ce que représente un virement pour une facture. `reste` vient de
// avecPaiements() ; à défaut, le TTC au taux de la facture (20 % si absent).
// Le HT seul ne solde plus une facture (cas KOESIO) : seule une facture sans
// TVA, dont le TTC est égal au HT, se règle au montant HT.
export function evaluerVirement(facture, tx) {
  const reste = facture.reste ?? ttcDepuisHt(facture.montant_ht || 0, facture.taux_tva ?? 20)
  const cents = Math.round(Math.abs(Number(tx.amount_cents) || 0)), resteCents = Math.round(reste * 100)
  if (resteCents <= TOLERANCE_CENTIMES || cents === 0) return null
  const numero = numeroDansTransaction(facture.numero, tx)
  if (Math.abs(cents - resteCents) <= TOLERANCE_CENTIMES) {
    return { confiance: numero ? 'exact' : 'montant', base: facture.recu ? 'solde restant' : 'TTC', reste: 0 }
  }
  if (cents > resteCents) return null
  const htSeul = !facture.recu && Math.abs(cents - Math.round((facture.montant_ht || 0) * 100)) <= TOLERANCE_CENTIMES
  // Numéro trop court ("12") : présent par hasard dans trop de libellés.
  if (!htSeul && !(numero && normaliser(facture.numero).length >= 5)) return null
  return { confiance: 'partiel', base: htSeul ? 'HT seul, sans la TVA' : 'paiement partiel', reste: (resteCents - cents) / 100 }
}

function numeroDansTransaction(numero, tx) {
  const n = normaliser(numero)
  if (!n) return false
  const hay = normaliser((tx.label || '') + ' ' + (tx.reference || ''))
  return hay.includes(n)
}

// factures : lignes factures_cli / factures_frs (avec au moins id, numero,
// montant_ht). transactions : transactions Qonto brutes (tous comptes/sens
// confondus — on filtre nous-mêmes). side : 'credit' (factures clients,
// argent entrant) ou 'debit' (factures fournisseurs, argent sortant).
// exclureTransactionIds : Set des transaction_id déjà liés à une facture
// (payée précédemment), à ne jamais reproposer.
export function rapprocherFactures(factures, transactions, side, exclureTransactionIds = new Set()) {
  const pool = (transactions || []).filter(tx =>
    tx.side === side &&
    tx.status !== 'declined' &&
    !exclureTransactionIds.has(tx.transaction_id)
  )
  const utiliseesParExact = new Set()
  const resultats = []

  // Passe 1 : correspondances exactes (numéro de facture trouvé + montant)
  for (const f of factures) {
    const tx = pool.find(t => !utiliseesParExact.has(t.transaction_id) && evaluerVirement(f, t)?.confiance === 'exact')
    if (tx) {
      utiliseesParExact.add(tx.transaction_id)
      resultats.push({ facture: f, transaction: tx, ...evaluerVirement(f, tx) })
    }
  }

  // Passe 2 : suggestions à valider — une même transaction peut apparaître
  // pour plusieurs factures si les montants sont ambigus ; c'est à
  // l'utilisateur de trancher en confirmant l'une d'elles.
  const facturesMatchees = new Set(resultats.map(r => r.facture.id))
  for (const f of factures) {
    if (facturesMatchees.has(f.id)) continue
    for (const t of pool) {
      if (utiliseesParExact.has(t.transaction_id)) continue
      const e = evaluerVirement(f, t)
      // Un "exact" ici = deuxième virement identique : à valider à la main.
      if (e) resultats.push({ facture: f, transaction: t, ...e, confiance: e.confiance === 'exact' ? 'montant' : e.confiance })
    }
  }

  return resultats
}

export const MESSAGE_MIGRATION = 'exécute d\'abord sql/paiements_factures_migration.sql dans Supabase → SQL Editor.'

// Applique un rapprochement : enregistre le paiement, puis passe la facture à
// "Payée" si elle est soldée. table : 'factures_cli' | 'factures_frs' |
// 'depenses_generales'. match.montant : part du virement (tout par défaut).
// solder : clore la facture malgré un écart (ex. facture sans TVA).
// Renvoie { error, soldee } — une policy RLS qui bloque silencieusement la
// mise à jour (0 ligne affectée, sans erreur Postgres) est traitée comme une
// erreur explicite pour ne jamais laisser croire qu'une facture est passée
// "Payée" alors que rien n'a été enregistré.
export async function appliquerRapprochement(supabase, table, match, { solder = false } = {}) {
  const { facture, transaction } = match
  const soldee = solder || match.confiance !== 'partiel'
  const { error: errPaiement, absente } = await enregistrerPaiement(supabase, table, facture, transaction, match.montant ?? montantTransaction(transaction))
  // Sans la table, un paiement complet s'enregistre comme avant ; un
  // complément ou un paiement partiel n'aurait nulle part où aller.
  if (errPaiement && !(absente && soldee && facture.statut !== 'Payée')) {
    return { error: absente ? { message: 'Paiement non enregistré : ' + MESSAGE_MIGRATION } : errPaiement }
  }
  if (!soldee) return { error: null, soldee: false }

  const ecartAccepte = solder && match.confiance === 'partiel' && table === 'factures_cli' && !absente
    ? { paiement_verifie_le: new Date().toISOString() } : {}
  // Complément d'une facture déjà "Payée" : elle garde son premier virement.
  const lien = facture.statut === 'Payée' ? {} : {
    statut: 'Payée',
    qonto_transaction_id: transaction.transaction_id,
    qonto_matched_at: new Date().toISOString(),
    qonto_match_confiance: match.confiance === 'partiel' ? 'montant' : match.confiance,
  }
  const changements = { ...lien, ...ecartAccepte }
  if (!Object.keys(changements).length) return { error: null, soldee: true }
  const { data, error } = await supabase.from(table).update(changements).eq('id', facture.id).select()
  if (!error && (!data || data.length === 0)) {
    return { error: { message: 'Mise à jour silencieusement bloquée (probablement une policy RLS Supabase) pour la facture ' + facture.numero } }
  }
  return { error, soldee: true }
}

// Rapprochement manuel : une transaction Qonto règle une ou plusieurs
// factures choisies par l'utilisateur (modale "Associer à des factures" de
// Rapprochement.jsx), avec leur reste dû (avecPaiements). Le virement est
// réparti entre elles ; celles qu'il ne couvre pas entièrement restent
// ouvertes, sauf si `solder`. Confiance dédiée 'manuel_groupe'.
export async function appliquerRapprochementGroupe(supabase, table, factures, transaction, { solder = false } = {}) {
  let appliques = 0, partiels = 0, echecs = 0
  const erreurs = []
  for (const { facture, montant, soldee } of repartirVirement(factures, montantTransaction(transaction))) {
    if (montant <= 0 && !solder) continue
    const { error: err } = await appliquerRapprochement(supabase, table, {
      facture, transaction, montant, confiance: soldee ? 'manuel_groupe' : 'partiel',
    }, { solder })
    if (err) { echecs++; erreurs.push(err.message) } else if (soldee || solder) appliques++
    else partiels++
  }
  return { appliques, partiels, echecs, erreurs }
}
