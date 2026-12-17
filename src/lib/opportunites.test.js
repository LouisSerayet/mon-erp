import { describe, it, expect } from 'vitest'
import { aRelancer, nomTiers, trierOpportunites, aujourdhuiIso } from './opportunites'

describe('opportunités', () => {
  it('relance due seulement sur une piste active', () => {
    expect(aRelancer({ statut: 'À traiter', date_relance: '2026-12-10' }, '2026-12-17')).toBe(true)
    expect(aRelancer({ statut: 'En discussion', date_relance: '2026-12-17' }, '2026-12-17')).toBe(true)
    expect(aRelancer({ statut: 'En discussion', date_relance: '2026-12-20' }, '2026-12-17')).toBe(false)
    expect(aRelancer({ statut: 'Abandonnée', date_relance: '2026-12-10' }, '2026-12-17')).toBe(false)
    expect(aRelancer({ statut: 'À traiter' }, '2026-12-17')).toBe(false)
  })
  it('client existant, sinon prospect', () => {
    expect(nomTiers({ client_id: 'c1', prospect: 'X' }, [{ id: 'c1', nom: 'SWISS LIFE' }])).toBe('SWISS LIFE')
    expect(nomTiers({ prospect: 'Nouvelle boîte' }, [])).toBe('Nouvelle boîte')
  })
  it('tri : relances dues, puis actives, puis le reste', () => {
    const ops = [
      { id: 'fini', statut: 'Projet créé', created_at: '2026-12-16' },
      { id: 'plus-tard', statut: 'À traiter', date_relance: '2027-01-10' },
      { id: 'due', statut: 'En discussion', date_relance: '2026-12-01' },
      { id: 'sans-date', statut: 'À traiter', created_at: '2026-12-15' },
    ]
    expect(trierOpportunites(ops, '2026-12-17').map(o => o.id)).toEqual(['due', 'plus-tard', 'sans-date', 'fini'])
  })
  it('date du jour au format ISO local', () => {
    expect(aujourdhuiIso(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
})
