import { describe, it, expect } from 'vitest'
import { totalVenteBrut, totalVenteNet, photoDevis, comparerAuDevisSigne, detailAvenant, caProjet, estSigne, designationLigne } from './avenants'

// Devis type : un lot (en-tête avec son total) et ses deux lignes, une ligne
// hors lot, une option (hors total).
const lignesBase = [
  { id: 'lot1', type: 'lot', numero: '1', descriptif: 'Cloisons', total_ht: 1500, total_achat: 1000 },
  { id: 'l1', type: 'ligne', lot: '1', numero: '1.1', descriptif: 'Cloison **BA13**', unite: 'm²', qte: 10, prix_unit_ht: 100, total_ht: 1000, categorie_ligne: 'negoce' },
  { id: 'l2', type: 'ligne', lot: '1', numero: '1.2', descriptif: 'Porte', unite: 'u', qte: 1, prix_unit_ht: 500, total_ht: 500, categorie_ligne: 'negoce' },
  { id: 'l3', type: 'ligne', lot: '', numero: '2', descriptif: 'Nettoyage', unite: 'fft', qte: 1, prix_unit_ht: 200, total_ht: 200, categorie_ligne: 'negoce' },
  { id: 'opt', type: 'ligne', lot: '', numero: '3', descriptif: 'Option peinture', unite: 'fft', qte: 1, prix_unit_ht: 900, total_ht: 900, categorie_ligne: 'option' },
]
const projetBase = { statut: 'En cours', remise_active: false, remise_type: 'pourcentage', remise_valeur: 0 }

function reference(lignes = lignesBase, projet = projetBase) {
  const photo = photoDevis(lignes, projet)
  return { montant_ht: totalVenteNet(photo.lignes, photo.remise), lignes: photo.lignes, remise: photo.remise }
}

describe('totaux du devis', () => {
  it('lots + lignes hors lot, options exclues', () => {
    expect(totalVenteBrut(lignesBase)).toBe(1700)
  })
  it('remise exceptionnelle déduite (pourcentage et montant)', () => {
    expect(totalVenteNet(lignesBase, { remise_active: true, remise_type: 'pourcentage', remise_valeur: 10 })).toBe(1530)
    expect(totalVenteNet(lignesBase, { remise_active: true, remise_type: 'montant', remise_valeur: 200 })).toBe(1500)
    expect(totalVenteNet(lignesBase, { remise_active: false, remise_type: 'montant', remise_valeur: 200 })).toBe(1700)
  })
})

describe('comparerAuDevisSigne', () => {
  it('aucun changement : rien en attente', () => {
    const c = comparerAuDevisSigne(lignesBase, projetBase, reference())
    expect(c.enAttente).toBe(false)
    expect(c.ecart).toBe(0)
    expect(c.montantSigne).toBe(1700)
  })

  it('ligne ajoutée hors lot : plus-value', () => {
    const lignes = [...lignesBase, { id: 'l4', type: 'ligne', lot: '', numero: '4', descriptif: 'Prise supplémentaire', unite: 'u', qte: 2, prix_unit_ht: 150, total_ht: 300, categorie_ligne: 'negoce' }]
    const c = comparerAuDevisSigne(lignes, projetBase, reference())
    expect(c.enAttente).toBe(true)
    expect(c.ecart).toBe(300)
    expect(c.nouveauMontant).toBe(2000)
    expect(c.ajouts).toHaveLength(1)
    expect(c.ajouts[0].designation).toBe('Prise supplémentaire')
  })

  it('quantité modifiée dans un lot : moins-value (le total du lot suit)', () => {
    const lignes = lignesBase.map(l => {
      if (l.id === 'l1') return { ...l, qte: 8, total_ht: 800 }
      if (l.id === 'lot1') return { ...l, total_ht: 1300 }
      return l
    })
    const c = comparerAuDevisSigne(lignes, projetBase, reference())
    expect(c.ecart).toBe(-200)
    expect(c.modifications).toHaveLength(1)
    expect(c.modifications[0].avant.qte).toBe(10)
    expect(c.modifications[0].qte).toBe(8)
    expect(c.modifications[0].ecart).toBe(-200)
    expect(c.modifications[0].designation).toBe('Cloison BA13') // sans les marqueurs de mise en forme
  })

  it('ligne supprimée', () => {
    const lignes = lignesBase.filter(l => l.id !== 'l3')
    const c = comparerAuDevisSigne(lignes, projetBase, reference())
    expect(c.suppressions.map(l => l.id)).toEqual(['l3'])
    expect(c.ecart).toBe(-200)
  })

  it('échange de lignes à montant égal : en attente même sans écart', () => {
    const lignes = [...lignesBase.filter(l => l.id !== 'l3'), { id: 'l5', type: 'ligne', lot: '', numero: '2', descriptif: 'Évacuation gravats', qte: 1, prix_unit_ht: 200, total_ht: 200, categorie_ligne: 'negoce' }]
    const c = comparerAuDevisSigne(lignes, projetBase, reference())
    expect(c.ecart).toBe(0)
    expect(c.enAttente).toBe(true)
  })

  it('simple changement de libellé ou d\'une option : pas d\'avenant', () => {
    const lignes = lignesBase.map(l => {
      if (l.id === 'l2') return { ...l, descriptif: 'Porte pleine 83 cm' }
      if (l.id === 'opt') return { ...l, total_ht: 1200, prix_unit_ht: 1200 }
      return l
    })
    const c = comparerAuDevisSigne(lignes, projetBase, reference())
    expect(c.enAttente).toBe(false)
  })

  it('remise ajoutée après signature', () => {
    const projet = { ...projetBase, remise_active: true, remise_type: 'montant', remise_valeur: 100 }
    const c = comparerAuDevisSigne(lignesBase, projet, reference())
    expect(c.remiseModifiee).toBe(true)
    expect(c.ecart).toBe(-100)
    expect(c.remiseAvant).toBe(0)
    expect(c.remiseApres).toBe(100)
  })

  it('detailAvenant garde de quoi réimprimer le PDF', () => {
    const lignes = lignesBase.filter(l => l.id !== 'l3')
    const d = detailAvenant(comparerAuDevisSigne(lignes, projetBase, reference()))
    expect(d.montantAvant).toBe(1700)
    expect(d.nouveauMontant).toBe(1500)
    expect(d.ecart).toBe(-200)
    expect(d.suppressions).toHaveLength(1)
  })
})

describe('caProjet', () => {
  it('projet signé : montant signé en vigueur', () => {
    expect(caProjet({ statut: 'En cours', montant_signe_ht: 1500, remise_active: false }, 1900)).toBe(1500)
  })
  it('devis pas encore signé : total des lignes net de remise', () => {
    expect(caProjet({ statut: 'Devis envoyé', montant_signe_ht: 1500, remise_active: true, remise_type: 'montant', remise_valeur: 100 }, 1900)).toBe(1800)
  })
  it('projet signé sans montant enregistré (migration pas encore passée)', () => {
    expect(caProjet({ statut: 'En cours', remise_active: false }, 1900)).toBe(1900)
  })
})

describe('divers', () => {
  it('estSigne', () => {
    expect(estSigne('Devis signé')).toBe(true)
    expect(estSigne('Finalisation')).toBe(true)
    expect(estSigne('Devis envoyé')).toBe(false)
    expect(estSigne('Perdu')).toBe(false)
  })
  it('designationLigne retire la mise en forme', () => {
    expect(designationLigne({ descriptif: '{rouge:**Attention**} _fragile_' })).toBe('Attention fragile')
  })
})
