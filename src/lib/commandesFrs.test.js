import { describe, it, expect } from 'vitest'
import { blocageCommande, mentionStatutCommande, estCommandeValidee } from './commandesFrs'

describe('facture fournisseur et statut de la commande', () => {
  it('sans commande ou commande validée : autorisé', () => {
    expect(blocageCommande(null)).toBe(null)
    expect(blocageCommande({ numero: 'PP-X-001', statut: 'Validée' })).toBe(null)
    expect(estCommandeValidee({ statut: 'Validée' })).toBe(true)
  })
  it('commande en brouillon : bloqué, avec la marche à suivre', () => {
    const m = blocageCommande({ numero: 'PP-XPOBERCY-001', statut: 'Brouillon' })
    expect(m).toContain('PP-XPOBERCY-001')
    expect(m).toContain('pas encore validée')
  })
  it('commande annulée : bloqué', () => {
    expect(blocageCommande({ numero: 'PP-X-002', statut: 'Annulée' })).toContain('annulée')
  })
  it('mention dans les listes', () => {
    expect(mentionStatutCommande({ statut: 'Validée' })).toBe('')
    expect(mentionStatutCommande({ statut: 'Brouillon' })).toBe(' (brouillon — à valider)')
    expect(mentionStatutCommande({ statut: 'Annulée' })).toBe(' (annulée)')
  })
})
