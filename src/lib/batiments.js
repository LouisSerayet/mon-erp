// Bâtiments — regroupement des projets d'un même client par immeuble/site
// (demandé par Louis, déc. 2026, voir sql/batiments_migration.sql).
// Un bâtiment appartient à un client ; un projet pointe vers zéro ou un
// bâtiment (projets.batiment_id).
//
// Fonctions pures, partagées par la liste des projets (Projets.jsx), la
// fiche bâtiment (Batiment.jsx), la fiche client (Clients.jsx) et la fiche
// projet (ProjetDetail.jsx).

import { caProjet, estSigne } from './avenants'
import { enStandby } from './standby'
import { ligneCompteDansTotal, calculerMarge } from './calculs'

const arrondi = n => Math.round((Number(n) || 0) * 100) / 100

export const batimentsDuClient = (batiments, clientId) =>
  (batiments || []).filter(b => clientId && b.client_id === clientId).sort((a, b) => (a.nom || '').localeCompare(b.nom || '', 'fr'))

export const libelleBatiment = b => (b ? b.nom + (b.adresse ? ' — ' + b.adresse : '') : '')

// Agrégats par projet, à partir des tables brutes (même logique que la liste
// des projets et l'onglet Rentabilité) : vente/achat prévus au devis (lots +
// lignes hors lot qui comptent), facturé client, facturé fournisseur, coût
// engagé (commandes non annulées).
export function agregatsParProjet({ lignes, facturesCli, facturesFrs, commandes }) {
  const a = { vente: {}, achat: {}, factClient: {}, factFournisseur: {}, commande: {} }
  const ajouter = (table, pid, v) => { if (pid) table[pid] = (table[pid] || 0) + (Number(v) || 0) }
  for (const l of lignes || []) {
    const compte = l.type === 'lot' || (l.type === 'ligne' && !l.lot && ligneCompteDansTotal(l))
    if (!compte) continue
    ajouter(a.vente, l.projet_id, l.total_ht)
    ajouter(a.achat, l.projet_id, l.total_achat)
  }
  for (const f of facturesCli || []) ajouter(a.factClient, f.projet_id, f.montant_ht)
  for (const f of facturesFrs || []) ajouter(a.factFournisseur, f.projet_id, f.montant_ht)
  for (const c of commandes || []) if (c.statut !== 'Annulée') ajouter(a.commande, c.projet_id, c.montant_ht)
  return a
}

// Chiffres d'un projet : CA (montant signé une fois signé, sinon devis net
// de remise — voir caProjet), coût prévu, coût engagé, facturé.
export function chiffresProjet(p, agg) {
  const ca = caProjet(p, p.montant_ht || agg?.vente?.[p.id] || 0)
  return {
    ca: arrondi(ca),
    signe: estSigne(p.statut),
    coutPrevu: arrondi(agg?.achat?.[p.id]),
    coutEngage: arrondi(agg?.commande?.[p.id]),
    factClient: arrondi(agg?.factClient?.[p.id]),
    factFournisseur: arrondi(agg?.factFournisseur?.[p.id]),
  }
}

// Synthèse d'un groupe de projets (un bâtiment) : signé (devis signés et
// suivants), en devis (brouillons et devis envoyés), facturé, reste à
// facturer, marge prévue sur le signé. Les projets perdus ne comptent pas.
export function syntheseProjets(projets, agg) {
  const s = { nb: 0, nbActifs: 0, signe: 0, enDevis: 0, facture: 0, coutPrevuSigne: 0, coutEngage: 0 }
  for (const p of projets || []) {
    if (p.statut === 'Perdu') continue
    const c = chiffresProjet(p, agg)
    s.nb++
    if (!['Clôturé', 'Perdu'].includes(p.statut) && !enStandby(p)) s.nbActifs++
    if (c.signe) { s.signe += c.ca; s.coutPrevuSigne += c.coutPrevu } else s.enDevis += c.ca
    s.facture += c.factClient
    s.coutEngage += c.coutEngage
  }
  const { marge, taux } = calculerMarge(s.signe, s.coutPrevuSigne)
  return {
    nb: s.nb, nbActifs: s.nbActifs,
    signe: arrondi(s.signe), enDevis: arrondi(s.enDevis), facture: arrondi(s.facture),
    resteAFacturer: arrondi(s.signe - s.facture),
    coutEngage: arrondi(s.coutEngage), margePrevue: arrondi(marge), tauxMargePrevue: taux,
  }
}
