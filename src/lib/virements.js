// Virement groupé Qonto (demandé par Louis, déc. 2026) : prépare le fichier
// CSV à déposer dans Qonto → Virements → Virement groupé, à partir des
// factures fournisseurs « À payer ». L'ERP ne paie rien lui-même : les
// virements se vérifient et se valident dans Qonto.
//
// Une ligne = une facture, avec son numéro en référence : le rapprochement
// bancaire (lib/rapprochement.js) la passe ensuite en « Payée » tout seul.
//
// Fonctions pures — écran : components/VirementGroupe.jsx ; colonnes en
// base : sql/virement_groupe_migration.sql.

import { ttcDepuisHt } from './tva'
import { estAvoir, avoirsDeLaFacture } from './avoirsFrs'

// Limite prudente : selon les pages d'aide, Qonto annonce 400 ou 1000.
export const MAX_VIREMENTS = 400

const arrondi = n => Math.round((Number(n) || 0) * 100) / 100

// ── IBAN ────────────────────────────────────────────────────────────
// Pays de la zone SEPA et longueur de leur IBAN.
const LONGUEUR_IBAN = {
  AD: 24, AL: 28, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FR: 27,
  GB: 22, GI: 23, GR: 27, HR: 21, HU: 28, IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MD: 24,
  ME: 22, MK: 19, MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, RS: 22, SE: 24, SI: 19, SK: 24, SM: 27, VA: 22,
}

export const normaliserIban = s => (s || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
export const formaterIban = s => normaliserIban(s).replace(/(.{4})(?=.)/g, '$1 ')

// Pays, longueur et clé de contrôle (modulo 97) : une faute de frappe est
// presque toujours détectée.
export function ibanValide(s) {
  const iban = normaliserIban(s)
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban) || LONGUEUR_IBAN[iban.slice(0, 2)] !== iban.length) return false
  let reste = 0
  for (const c of iban.slice(4) + iban.slice(0, 4)) {
    for (const chiffre of String(parseInt(c, 36))) reste = (reste * 10 + Number(chiffre)) % 97
  }
  return reste === 1
}

// IBAN valides trouvés dans le texte d'une facture, sauf ceux à exclure
// (le nôtre, souvent rappelé sur les documents). Les caractères doivent se
// suivre, séparés au plus par une espace : sinon un n° de TVA suivi du mot
// « IBAN » peut passer la clé de contrôle par hasard.
export function ibansDansTexte(texte, exclus = []) {
  const refuses = new Set(exclus.map(normaliserIban))
  const source = (texte || '').toUpperCase()
  const trouves = new Set()
  for (const m of source.matchAll(/(?<![A-Z0-9])[A-Z]{2}\s?\d{2}/g)) {
    const longueur = LONGUEUR_IBAN[m[0].slice(0, 2)]
    if (!longueur) continue
    const suite = new RegExp('^(?:[A-Z0-9]\\s?){' + (longueur - 1) + '}[A-Z0-9](?![A-Z0-9])').exec(source.slice(m.index))
    if (!suite || /IBAN/.test(suite[0])) continue
    const iban = normaliserIban(suite[0])
    if (ibanValide(iban) && !refuses.has(iban)) trouves.add(iban)
  }
  return [...trouves]
}

// ── Montants ────────────────────────────────────────────────────────
// TTC réellement dû : pas de TVA versée au fournisseur en autoliquidation
// (même règle que calculerTva, lib/tva.js).
export function montantTtcFrs(f) {
  const autoliquidation = f.commandes?.regime_tva ? f.commandes.regime_tva === 'autoliquidation' : !!f.fournisseurs?.autoliquidation
  return autoliquidation ? arrondi(f.montant_ht) : ttcDepuisHt(f.montant_ht || 0, f.taux_tva ?? 20)
}

// Factures à virer, avoirs rattachés déduits. Un avoir « À payer » pas
// encore rattaché à une facture n'est pas déduit : il est signalé.
export function lignesAVirer(factures) {
  const avoirsLibres = (factures || []).filter(a => estAvoir(a) && a.statut !== 'Payée' && !a.facture_origine_id)
  return (factures || [])
    .filter(f => !estAvoir(f) && f.statut === 'À payer' && !f.qonto_transaction_id)
    .map(f => {
      const avoirs = avoirsDeLaFacture(f, factures)
      return {
        facture: f,
        avoirs,
        // f.recu : déjà viré (paiement partiel, voir lib/paiements.js).
        montant: arrondi(montantTtcFrs(f) + avoirs.reduce((s, a) => s + montantTtcFrs(a), 0) - (f.recu || 0)),
        avoirNonRattache: !!f.fournisseur_id && avoirsLibres.some(a => a.fournisseur_id === f.fournisseur_id),
      }
    })
    .filter(l => l.montant > 0)
    .sort((a, b) => (a.facture.date_echeance || '9999').localeCompare(b.facture.date_echeance || '9999'))
}

// ── Fichier Qonto ───────────────────────────────────────────────────
// Qonto refuse les accents et caractères spéciaux ; la virgule sert de
// séparateur. 140 caractères maximum par champ.
export function texteQonto(s) {
  return (s || '')
    .replace(/œ/g, 'oe').replace(/Œ/g, 'OE').replace(/æ/g, 'ae').replace(/Æ/g, 'AE').replace(/&/g, ' et ')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 .'()/:?+-]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 140).trim()
}

export const referenceVirement = f => texteQonto(f.numero) || 'Facture'

// virements : [{ nom, iban, montant, reference }]. Colonnes et ordre
// imposés par le modèle Qonto ; point décimal, deux décimales.
export function csvQonto(virements) {
  return ['beneficiary_name,iban,amount,currency,reference',
    ...virements.map(v => [texteQonto(v.nom), normaliserIban(v.iban), Number(v.montant).toFixed(2), 'EUR', texteQonto(v.reference)].join(',')),
  ].join('\n') + '\n'
}

// Nom de fichier lisible et unique pour une pièce jointe du ZIP.
export function nomPiece(f, dejaPris) {
  const ext = (/\.(pdf|png|jpe?g)$/i.exec(f.fichier_path || '') || ['.pdf'])[0].toLowerCase()
  const base = (texteQonto(f.fournisseurs?.nom) + ' - ' + referenceVirement(f)).replace(/[/:?]/g, '-')
  let nom = base + ext
  for (let i = 2; dejaPris.has(nom); i++) nom = base + ' (' + i + ')' + ext
  dejaPris.add(nom)
  return nom
}
