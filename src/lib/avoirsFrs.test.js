import { describe, it, expect } from 'vitest'
import { resteApresAvoirs, facturesImputables, origineProbable, statutsApresImputation, avoirsAMarquerPayes } from './avoirsFrs'

// Cas réel ESA PROMPTEUR / Solutions Prompteur (déc. 2026) : facture
// FAC-001549 de 8 790 €, avoir FAC-001556 de −8 790 € qui l'annule, puis
// nouvelle facture FAC-001557 de 7 515 €.
const f1549 = { id: 'f1549', numero: 'FAC-001549', montant_ht: 8790, statut: 'À payer', type_facture: 'facture', fournisseur_id: 'sp', commande_id: 'c1' }
const f1557 = { id: 'f1557', numero: 'FAC-001557', montant_ht: 7515, statut: 'À payer', type_facture: 'facture', fournisseur_id: 'sp', commande_id: 'c1' }
const av1556 = { id: 'a1556', numero: 'FAC-001556', montant_ht: -8790, statut: 'À payer', type_facture: 'avoir', fournisseur_id: 'sp', commande_id: 'c1' }
const autreFrs = { id: 'x', numero: 'X-1', montant_ht: 8790, statut: 'À payer', type_facture: 'facture', fournisseur_id: 'autre' }

describe('avoirs fournisseurs', () => {
  it('factures imputables : même fournisseur, non réglées, pas les avoirs', () => {
    const ids = facturesImputables(av1556, [f1549, f1557, av1556, autreFrs, { ...f1549, id: 'payee', statut: 'Payée' }]).map(f => f.id)
    expect(ids).toEqual(['f1549', 'f1557'])
  })

  it('origine probable : la facture dont le reste dû égale le montant de l\'avoir', () => {
    expect(origineProbable(av1556, [f1549, f1557, av1556])?.id).toBe('f1549')
    expect(origineProbable({ ...av1556, montant_ht: -100 }, [f1549, f1557])).toBe(null)
  })

  it('avoir total : facture et avoir soldés', () => {
    const r = statutsApresImputation(av1556, f1549, [f1549, f1557, av1556])
    expect(r).toEqual({ reste: 0, soldee: true, statutAvoir: 'Payée', statutOrigine: 'Payée' })
  })

  it('avoir partiel : reste dû, les deux restent à payer', () => {
    const partiel = { ...av1556, montant_ht: -1000 }
    const r = statutsApresImputation(partiel, f1549, [f1549, partiel])
    expect(r.reste).toBe(7790)
    expect(r.soldee).toBe(false)
    expect(r.statutAvoir).toBe('À payer')
    expect(r.statutOrigine).toBe('À payer')
  })

  it('reste dû et avoirs à régler avec la facture', () => {
    const lie = { ...av1556, montant_ht: -1000, facture_origine_id: 'f1549' }
    expect(resteApresAvoirs(f1549, [f1549, lie])).toBe(7790)
    expect(avoirsAMarquerPayes(f1549, [f1549, lie]).map(a => a.id)).toEqual(['a1556'])
  })
})
