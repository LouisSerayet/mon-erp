import { ligneCompteDansTotal, montantRemiseProjet, totalVenteNetRemise } from './calculs'
import { analyserMiseEnForme } from './pdfRichText'

// Suivi des avenants après signature du devis — demandé par Louis (nov.
// 2026) : « si j'ai validé un devis signé puis que j'ai un avenant (plus ou
// moins-value), il faut une nouvelle demande de validation, sinon on va se
// perdre dans le suivi ». Voir sql/projet_avenants_migration.sql pour le
// modèle de données, et ProjetDetail.jsx pour l'affichage.
//
// Le principe retenu avec lui : les lignes restent modifiables, mais l'ERP
// garde une photo du devis à chaque validation (signature du devis = n°0,
// puis un enregistrement par avenant validé). Tout écart entre les lignes
// actuelles et la dernière photo est un « avenant en attente » : il est
// détaillé, peut être imprimé en PDF pour le client, et tant qu'il n'est pas
// validé (document signé à l'appui), c'est le dernier montant signé qui fait
// foi pour la facturation.
//
// Fonctions pures, sans Supabase — testées dans avenants.test.js.

// Statuts à partir desquels le devis est signé, donc suivi par avenants.
export const STATUTS_SIGNES = ['Devis signé', 'En cours', 'Finalisation', 'Clôturé']

export function estSigne(statut) {
  return STATUTS_SIGNES.includes(statut)
}

// Champs recopiés dans la photo d'une ligne — de quoi recalculer le total et
// redessiner un avenant (désignation, quantité, prix), sans dépendre de la
// forme exacte de projet_lignes au moment de la lecture.
const CHAMPS_PHOTO = ['id', 'type', 'ordre', 'numero', 'lot', 'categorie', 'descriptif', 'unite', 'qte', 'prix_unit_ht', 'total_ht', 'coeff', 'prix_achat_ht', 'total_achat', 'categorie_ligne', 'variante_active']

const arrondi = n => Math.round((Number(n) || 0) * 100) / 100
// Comparaison à 4 décimales : une quantité de 1,5 m² ou un prix à 12,345 €
// ne doit pas être vu comme « modifié » à cause d'un arrondi flottant.
const memeNombre = (a, b) => Math.round((Number(a) || 0) * 10000) === Math.round((Number(b) || 0) * 10000)

// Même formule que le total du devis partout dans l'app (en-têtes de lots +
// lignes hors lot qui comptent — voir syncMontantHtProjet et
// totalVenteGlobalBrut dans ProjetDetail.jsx).
export function totalVenteBrut(lignes) {
  return arrondi((lignes || []).reduce((s, l) => {
    if (l.type === 'lot') return s + (Number(l.total_ht) || 0)
    if (l.type === 'ligne' && !l.lot && ligneCompteDansTotal(l)) return s + (Number(l.total_ht) || 0)
    return s
  }, 0))
}

// Total HT net : brut moins la remise exceptionnelle (même règle que
// montantRemiseProjet, qui lit remise_active/remise_type/remise_valeur).
export function totalVenteNet(lignes, remise) {
  const brut = totalVenteBrut(lignes)
  return arrondi(brut - montantRemiseProjet(remise || {}, brut))
}

// Photo du devis à un instant donné : lignes + réglage de remise.
export function photoDevis(lignes, projet) {
  return {
    lignes: (lignes || []).map(l => {
      const o = {}
      for (const k of CHAMPS_PHOTO) if (l[k] !== undefined) o[k] = l[k]
      return o
    }),
    remise: {
      remise_active: !!projet?.remise_active,
      remise_type: projet?.remise_type || 'pourcentage',
      remise_valeur: Number(projet?.remise_valeur) || 0,
    },
  }
}

// Désignation lisible d'une ligne (sans les marqueurs de mise en forme
// **gras**, _italique_... — voir pdfRichText.js).
export function designationLigne(l) {
  return analyserMiseEnForme(l?.descriptif || '').plain.trim()
}

function resume(l) {
  return {
    id: l.id,
    lot: l.lot || '',
    numero: l.numero || '',
    designation: designationLigne(l),
    unite: l.unite || '',
    qte: Number(l.qte) || 0,
    prix_unit_ht: Number(l.prix_unit_ht) || 0,
    total_ht: arrondi(l.total_ht),
  }
}

// Seules les lignes qui comptent dans le prix (hors options, textes et
// variantes non retenues) entrent dans un avenant : changer le texte d'une
// option ne demande pas de nouvelle signature.
const compte = l => l.type === 'ligne' && ligneCompteDansTotal(l)

// Compare les lignes actuelles à la dernière version validée (`reference` :
// un enregistrement de projet_avenants, ou au moins {montant_ht, lignes,
// remise}). Un simple changement de libellé, sans effet sur les quantités,
// prix ou lots, n'est pas un avenant.
export function comparerAuDevisSigne(lignesActuelles, projet, reference) {
  const actuel = photoDevis(lignesActuelles, projet)
  const montantSigne = arrondi(reference?.montant_ht)
  const nouveauMontant = totalVenteNet(actuel.lignes, actuel.remise)

  const avant = (reference?.lignes || []).filter(compte)
  const apres = actuel.lignes.filter(compte)
  const avantParId = new Map(avant.map(l => [l.id, l]))
  const apresParId = new Map(apres.map(l => [l.id, l]))

  const ajouts = apres.filter(l => !avantParId.has(l.id)).map(resume)
  const suppressions = avant.filter(l => !apresParId.has(l.id)).map(resume)
  const modifications = []
  for (const l of apres) {
    const a = avantParId.get(l.id)
    if (!a) continue
    const change = !memeNombre(a.qte, l.qte) || !memeNombre(a.prix_unit_ht, l.prix_unit_ht) || !memeNombre(a.total_ht, l.total_ht) || (a.lot || '') !== (l.lot || '')
    if (change) modifications.push({ ...resume(l), avant: resume(a), ecart: arrondi((Number(l.total_ht) || 0) - (Number(a.total_ht) || 0)) })
  }

  const r0 = reference?.remise || { remise_active: false, remise_type: 'pourcentage', remise_valeur: 0 }
  const r1 = actuel.remise
  const remiseModifiee = !!r0.remise_active !== !!r1.remise_active
    || (r1.remise_active && (r0.remise_type !== r1.remise_type || !memeNombre(r0.remise_valeur, r1.remise_valeur)))
  const remiseAvant = arrondi(montantRemiseProjet(r0, totalVenteBrut(reference?.lignes || [])))
  const remiseApres = arrondi(montantRemiseProjet(r1, totalVenteBrut(actuel.lignes)))

  const ecart = arrondi(nouveauMontant - montantSigne)
  const enAttente = Math.abs(ecart) >= 0.01 || ajouts.length > 0 || suppressions.length > 0 || modifications.length > 0 || remiseModifiee

  return {
    montantSigne, nouveauMontant, ecart,
    ajouts, suppressions, modifications,
    remiseModifiee, remiseAvant, remiseApres,
    enAttente,
    photo: actuel,
  }
}

// Ce qui est gardé dans projet_avenants.detail (et relu pour réimprimer le
// PDF d'un avenant déjà validé).
export function detailAvenant(comparaison) {
  const { montantSigne, nouveauMontant, ecart, ajouts, suppressions, modifications, remiseModifiee, remiseAvant, remiseApres } = comparaison
  return { montantAvant: montantSigne, nouveauMontant, ecart, ajouts, suppressions, modifications, remiseModifiee, remiseAvant, remiseApres }
}

// CA HT d'un projet pour les pages qui n'ont que la fiche projet (liste des
// projets, trésorerie) : le montant signé en vigueur une fois le devis
// signé, sinon le total des lignes net de remise. `totalBrut` = total brut
// des lignes (projets.montant_ht en général).
export function caProjet(projet, totalBrut) {
  if (estSigne(projet?.statut) && projet?.montant_signe_ht !== null && projet?.montant_signe_ht !== undefined) {
    return arrondi(projet.montant_signe_ht)
  }
  return totalVenteNetRemise(projet, totalBrut)
}
