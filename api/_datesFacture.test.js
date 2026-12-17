import { describe, it, expect } from 'vitest'
import { parseDateFr, extraireDateFacture, extraireDateEcheance } from './_datesFacture'

// Extraits réels (raccourcis, sans coordonnées bancaires) des factures reçues
// par Partenaires Particuliers — un cas par mise en page de fournisseur.
const CAS = [
  { nom: 'T.T.I.A.CLIM', texte: "Facture Numéro de facture F-2026028 Date d'émission 23/11/2026 Date d'échéance 08/12/2026 Numéro du devis associé", facture: '2026-11-23', echeance: '2026-12-08' },
  { nom: 'AJS (lieu, le)', texte: "N° TVA : FR79107426520 RICHEBOURG, le 09/09/2026 À l'attention de : M. Louis Serayet ... Total TTC 5 275,00 € Montant total à payer à réception : 5 275,00 € ... depuis le 1er janvier 2013).", facture: '2026-09-09', echeance: '2026-09-09' },
  { nom: 'INNOVO (mois abrégés)', texte: "Facture Numéro 2026-00000434 Date d’émission 29 sept. 2026 Date d’échéance 29 oct. 2026 Type de vente ... calculé depuis la date d'échéance jusqu'à complet paiement du prix.", facture: '2026-09-29', echeance: '2026-10-29' },
  { nom: 'BC AVP (juil.)', texte: "Facture Numéro F-2026-07-08-31 Date d’émission 08 juil. 2026 Date d’échéance 08 juil. 2026 Type de vente", facture: '2026-07-08', echeance: '2026-07-08' },
  { nom: 'STJ (à réception)', texte: "Facture N° 59 Selon commande PP-TRAVAUXL-002 - VAUBAN Date d'émission : 08/10/2026 Règlement : À réception Désignation", facture: '2026-10-08', echeance: '2026-10-08' },
  { nom: "Note d'honoraires (Date :)", texte: "Facture N° 2026-060972 Date : 30/09/2026 Client : 106646 ... passée la date d'échéance, tout paiement différé ... Echeancier de vos règlements 31/10/2026 144,00", facture: '2026-09-30', echeance: '2026-10-31' },
  { nom: 'Softica (N° ... du)', texte: "Adresse de livraison: Facture N° 460011 du 14/10/2026 2Page 1 / Prestations de services Conseiller Tél : +33.6.45.74.50.89 Tél : 06.11.24.50.39. Confirmation de commande 254661 du 13/10/2026", facture: '2026-10-14', echeance: null },
  { nom: 'CIF', texte: "4 ALLEE GAMBETA 93250 VILLEMOMBLE Date : 19/10/2026 N° de facture : 94 ... loi du 29/12/2013", facture: '2026-10-19', echeance: null },
  { nom: 'Bocca (RUNGIS le,)', texte: "Fax : 01 46 86 40 44 RUNGIS le, 21/10/2026 Partenaires Particuliers ... Virement bancaire à réception de facture", facture: '2026-10-21', echeance: '2026-10-21' },
  { nom: 'EGEP (règlement au)', texte: "Port : 06 88 73 88 92 Date : 27/10/2026 ASTROLABObjet ... décret n°2012-115 du 2 octobre 2012 ... Valeur en votre aimable règlement au 01/12/26 : 15 870,22 €", facture: '2026-10-27', echeance: '2026-12-01' },
  { nom: 'E-WATT (date avant le libellé)', texte: "18/11/2026Date : DEV-26-10-EAL-406 Affaire : 26001 ... 524,00 A réception Coordonnées bancaires ... Conditions de règlement Echéance 18/11/26 Aucun escompte", facture: '2026-11-18', echeance: '2026-11-18' },
  { nom: 'Allsfar (libellés doublés)', texte: "Facture FAC/2026/00182 Date de facturationDate de facturation 23/11/2026 Date d'échéanceDate d'échéance 24/11/2026 Ref devis", facture: '2026-11-23', echeance: '2026-11-24' },
  { nom: 'Solutions Prompteur', texte: "Référence : FAC-001549 Date de facturation : 26/11/2026 Référence client : C-000577 Devis d'origine D-001033 du 23/11/2026 ... Date d'échéance 26/11/2026 Mode de paiement", facture: '2026-11-26', echeance: '2026-11-26' },
  { nom: 'Bolmin (Fait à, le)', texte: "FACTURE N° FC26006936 Fait à Evreux, le 10/12/2026 PARTENAIRES ... livraison 09/12 ... Mode de règlement Date d'échéance VIREMENT 15/02/2027 Le transfert", facture: '2026-12-10', echeance: '2027-02-15' },
  { nom: 'CIGC (jan.)', texte: "Facture Numéro F-2026-12-60 Date d’émission 14 déc. 2026 Date d’échéance 31 jan. 2027 Type de vente ... Bon de commande PP-PROJETAS-016 du 11/12/2026", facture: '2026-12-14', echeance: '2027-01-31' },
]

describe('dates des factures fournisseurs', () => {
  for (const c of CAS) {
    it(c.nom, () => {
      expect(extraireDateFacture(c.texte)).toBe(c.facture)
      expect(extraireDateEcheance(c.texte)).toBe(c.echeance)
    })
  }

  it('ignore les numéros de téléphone et les références', () => {
    expect(parseDateFr('Tél : 06.11.24.50.39')).toBe(null)
    expect(parseDateFr('Facture F-2026-12-60')).toBe(null)
    expect(parseDateFr('le 31/02/2026')).toBe(null)
  })

  it('mois en toutes lettres et abrégés', () => {
    expect(parseDateFr('1er janvier 2027')).toBe('2027-01-01')
    expect(parseDateFr('24 nov. 2026')).toBe('2026-11-24')
    expect(parseDateFr('3 févr. 2027')).toBe('2027-02-03')
    expect(parseDateFr('15 août 2026')).toBe('2026-08-15')
  })

  it('sans date reconnaissable : rien plutôt qu\'une date au hasard', () => {
    expect(extraireDateFacture('Conditions de paiement Echéance: Conditions de base - 100% comptant')).toBe(null)
    expect(extraireDateEcheance('Paiement comptant à réception, sauf accord écrit.')).toBe(null)
  })

  it('échéance avant la facture : écartée', () => {
    expect(extraireDateEcheance("Date de facturation : 10/12/2026 Echéance : 01/01/2020")).toBe(null)
  })
})
