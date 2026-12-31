import { describe, it, expect } from 'vitest'
import { rapprocherFactures, evaluerVirement, appliquerRapprochement, appliquerRapprochementGroupe } from './rapprochement'
import { avecPaiements, facturesAControler, repartirVirement } from './paiements'

describe('rapprocherFactures — utilise le vrai taux_tva de chaque facture', () => {
  it('matche une facture fournisseur à 0% dont le TTC réel ne correspondrait à aucun candidat à 20%', () => {
    // 100€ HT à 0% de TVA -> payé 100€ exactement. L'ancien code aurait
    // testé seulement 100€ (HT) et 120€ (HT+20% inventé) : la transaction
    // réelle de 100€ aurait quand même matché ici par coïncidence (HT),
    // donc on prend un exemple où seul le candidat "au vrai taux" fonctionne.
    const factures = [{ id: 'f1', numero: 'FRS-1', montant_ht: 100, taux_tva: 5.5 }]
    const transactions = [{ transaction_id: 't1', side: 'debit', status: 'completed', amount_cents: -10550, label: 'paiement FRS-1' }]
    const resultats = rapprocherFactures(factures, transactions, 'debit')
    expect(resultats).toHaveLength(1)
    expect(resultats[0].confiance).toBe('exact')
    expect(resultats[0].base).toBe('TTC')
  })

  it('ne matche plus par erreur une facture à 10% sur le montant TTC-20% d\'une autre, ni sur son propre faux candidat à 20%', () => {
    // 100€ HT à 10% -> vrai TTC 110€. Une transaction de 120€ (ce qu'aurait
    // donné l'ancienne hypothèse fixe à 20%) ne doit PAS matcher.
    const factures = [{ id: 'f1', numero: 'FRS-1', montant_ht: 100, taux_tva: 10 }]
    const transactions = [{ transaction_id: 't1', side: 'debit', status: 'completed', amount_cents: -12000, label: 'paiement FRS-1' }]
    const resultats = rapprocherFactures(factures, transactions, 'debit')
    expect(resultats).toHaveLength(0)
  })
})

const tx = (id, euros, label = 'VIR', side = 'credit') => ({ transaction_id: id, side, status: 'completed', amount_cents: Math.round(euros * 100), label, settled_at: '2026-12-15T10:00:00Z' })
const KOESIO = { id: 'k', numero: 'F-2026-044', montant_ht: 3931.2, statut: 'Envoyée', projets: { taux_tva: 20 } }

// Base factice : garde les lignes insérées et les mises à jour.
function base({ erreurInsert = null } = {}) {
  const journal = { paiements: [], maj: [] }
  return {
    journal,
    from: table => ({
      insert: async lignes => { if (!erreurInsert) journal.paiements.push(...lignes); return { error: erreurInsert } },
      update: v => ({ eq: (_c, id) => ({ select: async () => { journal.maj.push({ table, id, ...v }); return { data: [{ id }], error: null } } }) }),
    }),
  }
}

describe('paiements partiels (cas KOESIO)', () => {
  it('le HT seul ne solde plus la facture, même avec son numéro', () => {
    const [f] = avecPaiements('factures_cli', [KOESIO], [])
    expect(f).toMatchObject({ du: 4717.44, recu: 0, reste: 4717.44 })
    const [r] = rapprocherFactures([f], [tx('t1', 3931.2, 'KOESIO F-2026-044')], 'credit')
    expect(r).toMatchObject({ confiance: 'partiel', base: 'HT seul, sans la TVA', reste: 786.24 })
  })
  it('le virement de TVA solde ensuite la facture', () => {
    const [f] = avecPaiements('factures_cli', [KOESIO], [{ facture_cli_id: 'k', montant: 3931.2 }])
    expect(f.reste).toBe(786.24)
    expect(rapprocherFactures([f], [tx('t2', 786.24)], 'credit')[0]).toMatchObject({ confiance: 'montant', base: 'solde restant', reste: 0 })
  })
  it('facture sans TVA (projet à 0 %) : le HT la solde', () => {
    const [f] = avecPaiements('factures_cli', [{ ...KOESIO, projets: { taux_tva: 0 } }], [])
    expect(evaluerVirement(f, tx('t', 3931.2, 'F-2026-044')).confiance).toBe('exact')
  })
  it('utilise le taux du projet (10 %)', () => {
    const [f] = avecPaiements('factures_cli', [{ ...KOESIO, montant_ht: 100, projets: { taux_tva: 10 } }], [])
    expect(evaluerVirement(f, tx('t', 110)).confiance).toBe('montant')
    expect(evaluerVirement(f, tx('t', 120))).toBe(null)
  })
  it('fournisseur en autoliquidation : le HT solde', () => {
    const [f] = avecPaiements('factures_frs', [{ id: 'a', numero: 'X', montant_ht: 100, fournisseurs: { autoliquidation: true } }], [])
    expect(evaluerVirement(f, tx('t', 100)).confiance).toBe('montant')
  })
  it('montant quelconque : partiel seulement si le numéro est cité, jamais avec un avoir', () => {
    const [f] = avecPaiements('factures_cli', [KOESIO], [])
    expect(evaluerVirement(f, tx('t', 1000))).toBe(null)
    expect(evaluerVirement(f, tx('t', 1000, 'acompte F-2026-044'))).toMatchObject({ confiance: 'partiel', reste: 3717.44 })
    expect(evaluerVirement({ ...f, numero: '12' }, tx('t', 1000, 'ref 1234'))).toBe(null)
    const [a] = avecPaiements('factures_cli', [{ ...KOESIO, montant_ht: -100 }], [])
    expect(evaluerVirement(a, tx('t', 120))).toBe(null)
  })
  it('ancienne facture déjà « Payée » : signalée, puis complétée par le virement de TVA', async () => {
    const t1 = tx('t1', 3931.2), t2 = tx('t2', 786.24)
    const payee = { ...KOESIO, statut: 'Payée', qonto_transaction_id: 't1' }
    const { aControler } = facturesAControler(avecPaiements('factures_cli', [payee], []), [t1, t2])
    expect(aControler[0]).toMatchObject({ recu: 3931.2, reste: 786.24 })
    const [r] = rapprocherFactures(aControler, [t2], 'credit')
    const db = base()
    expect(await appliquerRapprochement(db, 'factures_cli', r)).toEqual({ error: null, soldee: true })
    expect(db.journal.paiements.map(p => [p.qonto_transaction_id, p.montant])).toEqual([['t1', 3931.2], ['t2', 786.24]])
    expect(db.journal.maj).toEqual([])
    const apres = avecPaiements('factures_cli', [payee], db.journal.paiements)
    expect(facturesAControler(apres, [t1, t2]).aControler).toEqual([])
  })
  it('contrôle : virement groupé, facture vérifiée, virement introuvable', () => {
    const p = (id, x) => ({ ...KOESIO, id, montant_ht: 100, statut: 'Payée', ...x })
    const f = avecPaiements('factures_cli', [p('a', { qonto_transaction_id: 'g' }), p('b', { qonto_transaction_id: 'g' }), p('c', { qonto_transaction_id: 'h', paiement_verifie_le: 'x' }), p('d', {})], [])
    expect(facturesAControler(f, [tx('g', 240), tx('h', 100)])).toEqual({ aControler: [], nonVerifiables: 1 })
    expect(facturesAControler(f, [tx('g', 200), tx('h', 100)]).aControler.map(x => [x.id, x.reste])).toEqual([['a', 20], ['b', 20]])
  })
  it('partiel : enregistré sans changer le statut ; soldé malgré l\'écart sur demande', async () => {
    const [f] = avecPaiements('factures_cli', [KOESIO], [])
    const [r] = rapprocherFactures([f], [tx('t1', 3931.2)], 'credit')
    const db = base()
    expect((await appliquerRapprochement(db, 'factures_cli', r)).soldee).toBe(false)
    expect(db.journal.maj).toEqual([])
    await appliquerRapprochement(db, 'factures_cli', r, { solder: true })
    expect(db.journal.maj[0]).toMatchObject({ statut: 'Payée', qonto_match_confiance: 'montant' })
    expect(db.journal.maj[0].paiement_verifie_le).toBeTruthy()
  })
  it('sans la migration : paiement complet comme avant, partiel refusé clairement', async () => {
    const [f] = avecPaiements('factures_cli', [KOESIO], [])
    const db = base({ erreurInsert: { code: 'PGRST205', message: 'x' } })
    expect((await appliquerRapprochement(db, 'factures_cli', { facture: f, transaction: tx('t', 4717.44), confiance: 'exact' })).error).toBe(null)
    expect(db.journal.maj).toHaveLength(1)
    expect((await appliquerRapprochement(db, 'factures_cli', { facture: f, transaction: tx('t', 100), confiance: 'partiel' })).error.message).toMatch(/paiements_factures_migration/)
  })
  it('répartition d\'un virement entre plusieurs factures', async () => {
    const fs = avecPaiements('factures_cli', [{ ...KOESIO, id: 'a', montant_ht: 100 }, { ...KOESIO, id: 'b', montant_ht: 200 }], [])
    const r = m => repartirVirement(fs, m).map(x => [x.montant, x.soldee])
    expect(r(360)).toEqual([[120, true], [240, true]])
    expect(r(300)).toEqual([[100, false], [200, false]])
    expect(r(200)).toEqual([[120, true], [80, false]])
    expect(r(100)).toEqual([[100, false], [0, false]])
    const db = base()
    expect(await appliquerRapprochementGroupe(db, 'factures_cli', fs, tx('t', 200))).toMatchObject({ appliques: 1, partiels: 1, echecs: 0 })
  })
})
