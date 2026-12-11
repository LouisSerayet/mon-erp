import { describe, it, expect } from 'vitest'
import { batimentsDuClient, libelleBatiment, agregatsParProjet, chiffresProjet, syntheseProjets } from './batiments'

const bats = [
  { id: 'b2', client_id: 'sl', nom: 'Sébastopol', adresse: '35 bd de Sébastopol' },
  { id: 'b1', client_id: 'sl', nom: 'Boétie', adresse: null },
  { id: 'b3', client_id: 'autre', nom: 'Astrolab' },
]

describe('bâtiments', () => {
  it('bâtiments du client, triés par nom', () => {
    expect(batimentsDuClient(bats, 'sl').map(b => b.id)).toEqual(['b1', 'b2'])
    expect(batimentsDuClient(bats, '')).toEqual([])
  })
  it('libellé avec adresse', () => {
    expect(libelleBatiment(bats[0])).toBe('Sébastopol — 35 bd de Sébastopol')
    expect(libelleBatiment(bats[1])).toBe('Boétie')
  })

  const lignes = [
    { projet_id: 'p1', type: 'lot', total_ht: 1000, total_achat: 700 },
    { projet_id: 'p1', type: 'ligne', lot: '1', total_ht: 1000, total_achat: 700 }, // dans le lot : déjà compté
    { projet_id: 'p1', type: 'ligne', lot: '', total_ht: 200, total_achat: 100, categorie_ligne: 'option' }, // option : hors total
    { projet_id: 'p2', type: 'ligne', lot: '', total_ht: 500, total_achat: 300 },
  ]
  const agg = agregatsParProjet({
    lignes,
    facturesCli: [{ projet_id: 'p1', montant_ht: 400 }],
    facturesFrs: [{ projet_id: 'p1', montant_ht: 300 }],
    commandes: [{ projet_id: 'p1', montant_ht: 650, statut: 'Validée' }, { projet_id: 'p1', montant_ht: 99, statut: 'Annulée' }],
  })

  it('agrégats par projet (mêmes règles que la liste des projets)', () => {
    expect(agg.vente).toEqual({ p1: 1000, p2: 500 })
    expect(agg.achat).toEqual({ p1: 700, p2: 300 })
    expect(agg.commande).toEqual({ p1: 650 })
  })

  it('chiffres d\'un projet signé : montant signé', () => {
    const c = chiffresProjet({ id: 'p1', statut: 'En cours', montant_ht: 1000, montant_signe_ht: 950 }, agg)
    expect(c).toMatchObject({ ca: 950, signe: true, coutPrevu: 700, coutEngage: 650, factClient: 400 })
  })

  it('synthèse : signé, en devis, perdus exclus', () => {
    const projets = [
      { id: 'p1', statut: 'En cours', montant_ht: 1000, montant_signe_ht: 1000 },
      { id: 'p2', statut: 'Devis envoyé', montant_ht: 500 },
      { id: 'p3', statut: 'Perdu', montant_ht: 9999 },
    ]
    const s = syntheseProjets(projets, agg)
    expect(s).toMatchObject({ nb: 2, nbActifs: 2, signe: 1000, enDevis: 500, facture: 400, resteAFacturer: 600, margePrevue: 300, tauxMargePrevue: 30 })
  })
})
