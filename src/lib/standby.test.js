import { describe, it, expect } from 'vitest'
import { STANDBY, enStandby, peutEtreEnStandby, statutAffiche } from './standby'
import { caProjet } from './avenants'
import { syntheseProjets } from './batiments'

const date = '2026-12-23T10:00:00Z'

describe('standby', () => {
  it('affiche Standby à la place du statut, sans le modifier', () => {
    const p = { statut: 'En cours', standby_depuis: date }
    expect(enStandby(p)).toBe(true)
    expect(statutAffiche(p)).toBe(STANDBY)
    expect(p.statut).toBe('En cours')
  })
  it('sans date, ou tant que la colonne n\'existe pas : statut normal', () => {
    expect(statutAffiche({ statut: 'En cours', standby_depuis: null })).toBe('En cours')
    expect(statutAffiche({ statut: 'Brouillon' })).toBe('Brouillon')
  })
  it('un projet clôturé ou perdu n\'est jamais en standby', () => {
    expect(peutEtreEnStandby({ statut: 'Clôturé' })).toBe(false)
    expect(statutAffiche({ statut: 'Perdu', standby_depuis: date })).toBe('Perdu')
  })
  it('un projet signé garde son montant signé en standby', () => {
    expect(caProjet({ statut: 'En cours', standby_depuis: date, montant_signe_ht: 1500 }, 1900)).toBe(1500)
  })
  it('ne compte plus comme projet actif d\'un bâtiment', () => {
    const s = syntheseProjets([{ id: 'a', statut: 'En cours', montant_ht: 100 }, { id: 'b', statut: 'En cours', montant_ht: 100, standby_depuis: date }], {})
    expect(s).toMatchObject({ nb: 2, nbActifs: 1 })
  })
})
