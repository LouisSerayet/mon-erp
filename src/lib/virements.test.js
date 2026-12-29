import { describe, it, expect } from 'vitest'
import { ibanValide, ibansDansTexte, formaterIban, montantTtcFrs, lignesAVirer, csvQonto, texteQonto, nomPiece } from './virements'

const A = 'FR1420041010050500013M02606'
const B = 'DE89370400440532013000'

describe('IBAN', () => {
  it('contrôle la clé, la longueur et le pays', () => {
    expect(ibanValide('FR14 2004 1010 0505 0001 3M02 606')).toBe(true)
    expect(ibanValide(B)).toBe(true)
    expect(ibanValide('FR1420041010050500013M02607')).toBe(false)
    expect(ibanValide(A.slice(0, -1))).toBe(false)
    expect(ibanValide('')).toBe(false)
    expect(ibanValide(null)).toBe(false)
  })
  it('met en forme par groupes de 4', () => {
    expect(formaterIban(B)).toBe('DE89 3704 0044 0532 0130 00')
  })
  it('retrouve les IBAN d\'une facture, sans le nôtre', () => {
    const t = 'TVA FR79107426520 IBAN : FR14 2004 1010 0505 0001 3M02 606 BIC PSSTFRPP\nou DE89 3704 0044 0532 0130 00'
    expect(ibansDansTexte(t)).toEqual([A, B])
    expect(ibansDansTexte(t, [B])).toEqual([A])
    expect(ibansDansTexte('TVA FR79107426520 IBAN FR14 2004 1010 0505 0001 3M02 606')).toEqual([A])
    expect(ibansDansTexte('IBAN:' + A + ' et encore ' + A)).toEqual([A])
  })
})

describe('montants à virer', () => {
  it('TTC, sauf autoliquidation (commande prioritaire sur le fournisseur)', () => {
    expect(montantTtcFrs({ montant_ht: 100 })).toBe(120)
    expect(montantTtcFrs({ montant_ht: 100, taux_tva: 0 })).toBe(100)
    expect(montantTtcFrs({ montant_ht: 100, fournisseurs: { autoliquidation: true } })).toBe(100)
    expect(montantTtcFrs({ montant_ht: 100, commandes: { regime_tva: 'normale' }, fournisseurs: { autoliquidation: true } })).toBe(120)
  })
  it('déduit les avoirs rattachés, signale les autres, écarte le payé et le rapproché', () => {
    const l = lignesAVirer([
      { id: '1', numero: 'F1', statut: 'À payer', montant_ht: 100, fournisseur_id: 'x', date_echeance: '2026-12-31' },
      { id: '2', statut: 'À payer', montant_ht: -40, type_facture: 'avoir', facture_origine_id: '1', fournisseur_id: 'x' },
      { id: '3', numero: 'F3', statut: 'À payer', montant_ht: 50, fournisseur_id: 'y', date_echeance: '2026-12-01' },
      { id: '4', statut: 'À payer', montant_ht: -10, type_facture: 'avoir', fournisseur_id: 'y' },
      { id: '5', statut: 'Payée', montant_ht: 10 },
      { id: '6', statut: 'À payer', montant_ht: 10, qonto_transaction_id: 't' },
    ])
    expect(l.map(x => [x.facture.id, x.montant, x.avoirNonRattache])).toEqual([['3', 60, true], ['1', 72, false]])
  })
})

describe('fichier Qonto', () => {
  it('colonnes du modèle, sans accent ni virgule parasite, point décimal', () => {
    expect(csvQonto([{ nom: 'Éts Léon, Père & Fils', iban: 'FR14 2004 1010 0505 0001 3M02 606', montant: 1234.5, reference: 'FA-2026/012' }]))
      .toBe('beneficiary_name,iban,amount,currency,reference\nEts Leon Pere et Fils,' + A + ',1234.50,EUR,FA-2026/012\n')
  })
  it('140 caractères maximum', () => {
    expect(texteQonto('a'.repeat(200))).toHaveLength(140)
  })
  it('noms de pièces jointes uniques', () => {
    const pris = new Set()
    const f = { numero: 'F/1', fichier_path: 'x/y.pdf', fournisseurs: { nom: 'Léon' } }
    expect([nomPiece(f, pris), nomPiece(f, pris)]).toEqual(['Leon - F-1.pdf', 'Leon - F-1 (2).pdf'])
  })
})
