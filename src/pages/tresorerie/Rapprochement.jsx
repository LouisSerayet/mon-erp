import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { getBankAccounts, getTransactionsPourRapprochement } from '../../lib/useQonto'
import { rapprocherFactures, appliquerRapprochement, appliquerRapprochementGroupe } from '../../lib/rapprochement'
import { chargerPaiements, avecPaiements, facturesAControler, repartirVirement, enregistrerPaiement, montantTransaction, TOLERANCE } from '../../lib/paiements'
import { PaiementsFacture } from '../../components/PaiementsFacture'
import { CATEGORIES } from '../../lib/depenses'
import { CATEGORIES_ECRITURES } from '../../lib/ecrituresDiverses'
import { fmtEUR as fmt, fmtDateFr as fmtDate } from '../../lib/calculs'
import { tauxTvaDepense, htDepuisTtc } from '../../lib/tva'
import { SaisieMontantTva } from '../../components/SaisieMontantTva'
import { colors, fonts, eyebrow, quietLink, marker } from '../../lib/theme'
import { useDroits } from '../../lib/useDroits'

// Nombre max de transactions non rapprochées affichées (les plus récentes
// d'abord) — au-delà, la liste serait juste noyée sous des mouvements
// anciens déjà traités par ailleurs (retraits carte, virements internes...).
const MAX_NON_RAPPROCHEES = 25

// Libellé + couleur (marqueur) du badge "Confiance" dans l'historique,
// selon qonto_match_confiance ('exact' et 'montant' viennent de
// rapprocherFactures() dans lib/rapprochement.js, 'creation' et
// 'manuel_groupe' des actions manuelles de cet onglet — voir
// creerFactureDepuisTransaction / creerDepenseDepuisTransaction et
// appliquerRapprochementGroupe).
const BADGE_CONFIANCE = {
  exact: { label: 'Auto (n° + montant)', color: colors.focus },
  creation: { label: 'Créée depuis Qonto', color: colors.success },
  manuel_groupe: { label: 'Paiement groupé', color: '#7c4a8e' },
  montant: { label: 'Confirmé (montant)', color: colors.warning },
}

// Couleur de catégorisation par type de rapprochement (clients/fournisseurs/
// dépenses) — un simple repère visuel, pas un statut fonctionnel.
const TYPE_MARKER = { factures_cli: colors.success, factures_frs: colors.warning, depenses_generales: colors.focus, ecritures_diverses: '#7c4a8e' }

const fmtTx = cents => cents !== undefined && cents !== null
  ? (Number(cents) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €'
  : '—'

const inputUnderline = {
  width: '100%', padding: '8px 2px', background: 'transparent', border: 'none',
  borderBottom: '1px solid ' + colors.line, fontSize: 13, boxSizing: 'border-box',
  fontFamily: fonts.display, color: colors.ink,
}
const fieldLabel = { display: 'block', fontSize: 11, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 6 }
const btnPrimary = { background: colors.ink, color: colors.surface, border: 'none', padding: '10px 20px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }
const btnGhost = { background: 'none', color: colors.inkMuted, border: '1px solid ' + colors.line, padding: '10px 18px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }

// Onglet "Rapprochement" de Trésorerie — matching des transactions Qonto
// avec les factures/dépenses ouvertes, + création directe d'une dépense,
// d'une facture client ou d'une écriture diverse depuis une transaction
// sans correspondance. Anciennement la page /rapprochement à part entière
// (toujours accessible à cette URL, qui redirige maintenant vers cet
// onglet — voir App.jsx).
export default function Rapprochement() {
  // Droit par rôle (voir sql/droits_roles_migration.sql) : confirmer une
  // correspondance, ou créer une dépense/facture/écriture depuis une
  // transaction Qonto, demande rapprochement_modification.
  const { aDroit } = useDroits()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [dernierRapport, setDernierRapport] = useState(null) // { appliques, echecs }
  const [suggestionsCli, setSuggestionsCli] = useState([])
  const [suggestionsFrs, setSuggestionsFrs] = useState([])
  const [suggestionsDep, setSuggestionsDep] = useState([])
  const [nonRapprochees, setNonRapprochees] = useState([]) // transactions Qonto sans aucune facture/dépense correspondante
  const [nbNonRapprocheesTotal, setNbNonRapprocheesTotal] = useState(0) // avant troncature à MAX_NON_RAPPROCHEES
  const [projetsListe, setProjetsListe] = useState([]) // pour le sélecteur de projet de la modale "Créer une facture client"
  const [historique, setHistorique] = useState([])
  // Paiements partiels (lib/paiements.js) : table présente ou non, factures
  // ouvertes déjà payées en partie, et factures clients « Payées » dont le
  // virement est inférieur au TTC.
  const [paiementsDisponibles, setPaiementsDisponibles] = useState(true)
  const [partielles, setPartielles] = useState([]) // [{ table, facture }]
  const [aControler, setAControler] = useState([])
  const [nonVerifiables, setNonVerifiables] = useState(0)
  const [busy, setBusy] = useState(null) // clé "table:factureId:transactionId" en cours de confirmation

  // Modale "Créer une dépense" à partir d'une transaction (débit) sans
  // correspondance, modale "Créer une facture client" (crédit), et modale
  // "Décrire ce mouvement" (crédit ou débit, ex. apport en capital,
  // emprunt...) — voir ouvrirCreationDepense / ouvrirCreationFacture /
  // ouvrirCreationEcriture ci-dessous. Une seule des trois est ouverte à
  // la fois.
  const [modalDepense, setModalDepense] = useState(null)
  const [modalFacture, setModalFacture] = useState(null)
  const [modalEcriture, setModalEcriture] = useState(null)
  const [modalBusy, setModalBusy] = useState(false)
  const [modalError, setModalError] = useState('')

  // Modale "Associer plusieurs factures" — pour un virement/paiement groupé
  // qui règle plusieurs factures en une seule transaction (voir
  // appliquerRapprochementGroupe dans lib/rapprochement.js) : l'utilisateur
  // choisit lui-même les factures concernées parmi celles encore ouvertes.
  // { transaction, table ('factures_cli' | 'factures_frs'), factures,
  //   selection (Set d'ids), loading, error } ou null si fermée.
  const [modalGroupe, setModalGroupe] = useState(null)
  const [modalGroupeBusy, setModalGroupeBusy] = useState(false)
  const [solderEcart, setSolderEcart] = useState(false)

  useEffect(() => { lancerRapprochement(); chargerHistorique(); chargerProjets() }, [])

  async function chargerProjets() {
    const { data } = await supabase.from('projets').select('id, nom, client_id, clients(nom)').is('deleted_at', null).neq('statut', 'Perdu').order('nom')
    setProjetsListe(data || [])
  }

  // Historique de tout ce qui a déjà été rapproché avec Qonto (auto ou
  // confirmé manuellement), tous statuts confondus — sert de trace après
  // qu'une facture soit passée "Payée" et ait donc disparu des sections
  // "à confirmer" ci-dessus.
  async function chargerHistorique() {
    const [{ data: hCli }, { data: hFrs }, { data: hDep }, { data: hEcr }] = await Promise.all([
      supabase.from('factures_cli')
        .select('id, numero, montant_ht, qonto_transaction_id, qonto_matched_at, qonto_match_confiance, projets(nom, clients(nom))')
        .not('qonto_transaction_id', 'is', null).is('deleted_at', null),
      supabase.from('factures_frs')
        .select('id, numero, montant_ht, qonto_transaction_id, qonto_matched_at, qonto_match_confiance, projets(nom), fournisseurs(nom)')
        .not('qonto_transaction_id', 'is', null).is('deleted_at', null),
      // Dépenses générales — peut échouer si sql/depenses_generales_migration.sql
      // n'a pas encore été exécuté, `hDep` reste alors undefined (géré par `|| []`).
      supabase.from('depenses_generales')
        .select('id, libelle, categorie, montant_ht, qonto_transaction_id, qonto_matched_at, qonto_match_confiance, fournisseurs(nom)')
        .not('qonto_transaction_id', 'is', null).is('deleted_at', null),
      // Écritures diverses (apport en capital, emprunt...) — peut échouer si
      // sql/ecritures_diverses_migration.sql n'a pas encore été exécuté,
      // `hEcr` reste alors undefined (géré par `|| []`).
      supabase.from('ecritures_diverses')
        .select('id, libelle, categorie, montant, qonto_transaction_id, qonto_matched_at, qonto_match_confiance')
        .not('qonto_transaction_id', 'is', null).is('deleted_at', null),
    ])
    // `positif` indique le sens du mouvement (entrée vs sortie d'argent),
    // utilisé pour colorer le montant dans le tableau (vert/rouge, voir le
    // rendu de la colonne "Montant HT" ci-dessous) — indépendant de
    // `montant_ht` qui reste toujours une grandeur positive à l'affichage.
    const combine = [
      ...(hCli || []).map(f => ({ table: 'factures_cli', facture: f, tiers: f.projets?.clients?.nom, positif: true })),
      ...(hFrs || []).map(f => ({ table: 'factures_frs', facture: f, tiers: f.fournisseurs?.nom, positif: false })),
      ...(hDep || []).map(d => ({ table: 'depenses_generales', facture: d, tiers: d.fournisseurs?.nom || d.categorie, positif: false })),
      // montant_ht est ici l'équivalent affiché de `montant` (toujours positif à
      // l'affichage, comme pour toutes les autres lignes de l'historique — le
      // signe réel du mouvement reste en base dans `montant`, repris ici dans
      // `positif` pour la coloration).
      ...(hEcr || []).map(e => ({ table: 'ecritures_diverses', facture: { ...e, montant_ht: Math.abs(e.montant) }, tiers: e.categorie, positif: e.montant >= 0 })),
    ].sort((a, b) => new Date(b.facture.qonto_matched_at || 0) - new Date(a.facture.qonto_matched_at || 0))
    setHistorique(combine)
  }

  async function lancerRapprochement() {
    setLoading(true)
    setError('')
    setDernierRapport(null)
    try {
      // 1. Transactions Qonto — tous les comptes, plusieurs pages pour
      // couvrir un historique de paiement suffisant (pas seulement les 100
      // dernières transactions).
      const comptes = await getBankAccounts()
      const lots = await Promise.all(comptes.map(c => getTransactionsPourRapprochement(c)))
      const transactions = lots.flat()

      // 2. Factures/dépenses ouvertes (pas encore payées), avec contexte
      // projet/tiers. La requête depenses_generales peut échouer si
      // sql/depenses_generales_migration.sql n'a pas encore été exécuté —
      // dans ce cas `dep` reste undefined, géré par le `|| []` plus bas.
      const [{ data: fcli, error: fcliErr }, { data: ffrs, error: ffrsErr }, { data: dep }, { data: fpayees }, { disponible, liste: paiements }] = await Promise.all([
        supabase.from('factures_cli')
          .select('id, numero, montant_ht, statut, date_facture, projet_id, type_facture, projets(nom, taux_tva, clients(nom))')
          .neq('statut', 'Payée').is('deleted_at', null),
        // taux_tva : nécessaire pour que rapprocherFactures() teste le vrai
        // montant TTC de la facture (voir lib/rapprochement.js) au lieu de
        // supposer 20% pour toutes — sinon une facture à un taux réel
        // différent ne matchait jamais automatiquement sa transaction.
        supabase.from('factures_frs')
          .select('id, numero, montant_ht, taux_tva, statut, date_facture, projet_id, fournisseur_id, projets(nom), fournisseurs(nom, autoliquidation), commandes(regime_tva)')
          .neq('statut', 'Payée').is('deleted_at', null),
        supabase.from('depenses_generales')
          .select('id, libelle, categorie, numero, montant_ht, taux_tva, statut, date_facture, fournisseurs(nom)')
          .neq('statut', 'Payée').is('deleted_at', null),
        // Factures clients réglées, pour repérer celles dont le virement
        // n'atteint pas le TTC. '*' : paiement_verifie_le n'existe qu'une
        // fois sql/paiements_factures_migration.sql passée.
        supabase.from('factures_cli').select('*, projets(nom, taux_tva, clients(nom))')
          .eq('statut', 'Payée').is('deleted_at', null).order('date_facture', { ascending: false }),
        chargerPaiements(supabase),
      ])
      if (fcliErr) throw fcliErr
      if (ffrsErr) throw ffrsErr

      // 3. Transactions déjà liées à une facture (payée précédemment) — à ne
      // jamais reproposer sur une autre facture.
      // Important : on ignore les lignes supprimées (deleted_at) — sinon une
      // facture envoyée à la Corbeille garde sa transaction "réservée" pour
      // toujours et bloque tout rapprochement futur sur cette transaction.
      const [{ data: liensCli }, { data: liensFrs }, { data: liensDep }, { data: liensEcr }] = await Promise.all([
        supabase.from('factures_cli').select('qonto_transaction_id').not('qonto_transaction_id', 'is', null).is('deleted_at', null),
        supabase.from('factures_frs').select('qonto_transaction_id').not('qonto_transaction_id', 'is', null).is('deleted_at', null),
        supabase.from('depenses_generales').select('qonto_transaction_id').not('qonto_transaction_id', 'is', null).is('deleted_at', null),
        // Peut échouer si sql/ecritures_diverses_migration.sql n'a pas encore
        // été exécuté — `liensEcr` reste alors undefined (géré par `|| []`).
        supabase.from('ecritures_diverses').select('qonto_transaction_id').not('qonto_transaction_id', 'is', null).is('deleted_at', null),
      ])
      const exclues = new Set([
        ...(liensCli || []).map(l => l.qonto_transaction_id),
        ...(liensFrs || []).map(l => l.qonto_transaction_id),
        ...(liensDep || []).map(l => l.qonto_transaction_id),
        ...(liensEcr || []).map(l => l.qonto_transaction_id),
        ...paiements.map(p => p.qonto_transaction_id),
      ])

      // 4. Rapprochement — clients (encaissements, side "credit"),
      // fournisseurs et dépenses générales (paiements sortants, side "debit")
      // comparées à leur reste dû TTC (lib/paiements.js). Les factures
      // clients « Payées » auxquelles il manque de l'argent sont comparées
      // aussi : le virement de TVA arrivé plus tard leur est proposé.
      const cliOuvertes = avecPaiements('factures_cli', fcli, paiements)
      const frsOuvertes = avecPaiements('factures_frs', ffrs, paiements)
      const depOuvertes = avecPaiements('depenses_generales', dep, paiements)
      const controle = facturesAControler(avecPaiements('factures_cli', fpayees, paiements), transactions)
      setPaiementsDisponibles(disponible)
      setAControler(controle.aControler)
      setNonVerifiables(controle.nonVerifiables)
      const resultatsCli = rapprocherFactures([...cliOuvertes, ...(disponible ? controle.aControler : [])], transactions, 'credit', exclues)
      const resultatsFrs = rapprocherFactures(frsOuvertes, transactions, 'debit', exclues)
      const resultatsDep = rapprocherFactures(depOuvertes, transactions, 'debit', exclues)

      // 5. Application automatique des correspondances exactes
      const exactesCli = resultatsCli.filter(r => r.confiance === 'exact')
      const exactesFrs = resultatsFrs.filter(r => r.confiance === 'exact')
      const exactesDep = resultatsDep.filter(r => r.confiance === 'exact')
      let appliques = 0
      let echecs = 0
      for (const match of exactesCli) {
        const { error: err } = await appliquerRapprochement(supabase, 'factures_cli', match)
        err ? echecs++ : appliques++
      }
      for (const match of exactesFrs) {
        const { error: err } = await appliquerRapprochement(supabase, 'factures_frs', match)
        err ? echecs++ : appliques++
      }
      for (const match of exactesDep) {
        const { error: err } = await appliquerRapprochement(supabase, 'depenses_generales', match)
        err ? echecs++ : appliques++
      }
      setDernierRapport({ appliques, echecs })

      // 6. Suggestions à valider (montant seul, sans numéro trouvé) — on
      // exclut les factures déjà réglées automatiquement à l'étape 5.
      const idsAppliquesCli = new Set(exactesCli.map(r => r.facture.id))
      const idsAppliquesFrs = new Set(exactesFrs.map(r => r.facture.id))
      const idsAppliquesDep = new Set(exactesDep.map(r => r.facture.id))
      setSuggestionsCli(resultatsCli.filter(r => r.confiance !== 'exact' && !idsAppliquesCli.has(r.facture.id)))
      setSuggestionsFrs(resultatsFrs.filter(r => r.confiance !== 'exact' && !idsAppliquesFrs.has(r.facture.id)))
      setSuggestionsDep(resultatsDep.filter(r => r.confiance !== 'exact' && !idsAppliquesDep.has(r.facture.id)))

      setPartielles([
        ...cliOuvertes.filter(f => !idsAppliquesCli.has(f.id)).map(facture => ({ table: 'factures_cli', facture })),
        ...frsOuvertes.filter(f => !idsAppliquesFrs.has(f.id)).map(facture => ({ table: 'factures_frs', facture })),
        ...depOuvertes.filter(f => !idsAppliquesDep.has(f.id)).map(facture => ({ table: 'depenses_generales', facture })),
      ].filter(x => x.facture.recu > 0))
      if (exactesCli.length) setAControler(prev => prev.filter(f => !idsAppliquesCli.has(f.id)))

      // 7. Transactions sans AUCUNE correspondance (ni exacte, ni suggestion
      // par montant) — typiquement un paiement/encaissement Qonto pour
      // lequel rien n'a encore été saisi dans l'ERP. On propose de créer
      // directement la dépense (débit) ou la facture client (crédit)
      // correspondante, prérempli depuis la transaction, plutôt que de
      // laisser l'utilisateur ressaisir tout ça à la main ailleurs.
      const idsUtilisees = new Set([
        ...exclues,
        ...resultatsCli.map(r => r.transaction.transaction_id),
        ...resultatsFrs.map(r => r.transaction.transaction_id),
        ...resultatsDep.map(r => r.transaction.transaction_id),
      ])
      const nonMatchees = transactions
        .filter(t => t.status !== 'declined' && (t.side === 'credit' || t.side === 'debit') && !idsUtilisees.has(t.transaction_id))
        .sort((a, b) => new Date(b.settled_at || b.emitted_at || 0) - new Date(a.settled_at || a.emitted_at || 0))
      setNbNonRapprocheesTotal(nonMatchees.length)
      setNonRapprochees(nonMatchees.slice(0, MAX_NON_RAPPROCHEES))

      if (appliques > 0) chargerHistorique()
    } catch (err) {
      setError('Impossible de lancer le rapprochement : ' + err.message)
    }
    setLoading(false)
  }

  // solder : clore la facture malgré l'écart (facture sans TVA, geste
  // commercial...). Tout est rechargé ensuite : le même virement, ou la même
  // facture, peut apparaître dans d'autres suggestions.
  async function confirmer(table, match, solder = false) {
    if (busy) return
    if (solder && !window.confirm('Marquer ' + (match.facture.numero || match.facture.libelle) + ' payée alors qu\'il manque ' + fmt(match.reste) + ' ?\n\nÀ faire seulement si cette somme n\'est pas due (facture sans TVA, par exemple).')) return
    setBusy(table + ':' + match.facture.id + ':' + match.transaction.transaction_id)
    const { error: err } = await appliquerRapprochement(supabase, table, match, { solder })
    setBusy(null)
    if (err) { alert('Erreur : ' + err.message); return }
    await recharger()
  }

  async function recharger() {
    await lancerRapprochement()
    chargerHistorique()
  }

  async function annulerPaiement(p) {
    if (busy || !window.confirm('Annuler ce paiement de ' + fmt(p.montant) + ' ? Le virement redeviendra « non rapproché ».')) return
    setBusy('paiement:' + p.id)
    const { error: err } = await supabase.from('paiements_factures').update({ deleted_at: new Date().toISOString() }).eq('id', p.id)
    setBusy(null)
    if (err) { alert('Erreur : ' + err.message); return }
    await recharger()
  }

  // Facture « Payée » à laquelle il manque de l'argent : soit c'est normal,
  // soit elle redevient « Envoyée » avec ce qui a déjà été reçu.
  async function accepterEcart(f) {
    if (busy || !window.confirm('Confirmer que les ' + fmt(f.reste) + ' manquants sur ' + f.numero + ' ne sont pas dus ? La facture reste « Payée » et ne sera plus signalée.')) return
    setBusy('controle:' + f.id)
    const { error: err } = await supabase.from('factures_cli').update({ paiement_verifie_le: new Date().toISOString() }).eq('id', f.id)
    setBusy(null)
    if (err) { alert('Erreur : ' + err.message); return }
    setAControler(prev => prev.filter(x => x.id !== f.id))
  }

  async function rouvrir(f) {
    if (busy || !window.confirm('Rouvrir ' + f.numero + ' ? Elle repasse en « Envoyée » avec ' + fmt(f.recu) + ' reçus et ' + fmt(f.reste) + ' restant dus.')) return
    setBusy('controle:' + f.id)
    let { error: err } = await enregistrerPaiement(supabase, 'factures_cli', f)
    if (!err) ({ error: err } = await supabase.from('factures_cli').update({ statut: 'Envoyée', qonto_transaction_id: null, qonto_matched_at: null, qonto_match_confiance: null }).eq('id', f.id))
    setBusy(null)
    if (err) { alert('Erreur : ' + err.message); return }
    await recharger()
  }

  // Une transaction Qonto est toujours en TTC (mouvement bancaire réel) —
  // on préremplit le montant HT à partir d'une TVA à 20 % par défaut
  // (hypothèse la plus courante, éditable avant validation dans la modale).
  function montantHtSuggere(tx) {
    return (Math.abs(tx.amount_cents || 0) / 100 / 1.2).toFixed(2)
  }
  function dateTransaction(tx) {
    return (tx.settled_at || tx.emitted_at || '').slice(0, 10)
  }

  function ouvrirCreationDepense(tx) {
    setModalError('')
    setModalDepense({
      transaction: tx,
      libelle: tx.label || tx.reference || 'Dépense',
      categorie: CATEGORIES[0],
      montant_ht: montantHtSuggere(tx),
      taux_tva: tauxTvaDepense(CATEGORIES[0]),
      date_facture: dateTransaction(tx),
    })
  }

  function ouvrirCreationFacture(tx) {
    setModalError('')
    setModalFacture({
      transaction: tx,
      projetId: '',
      montant_ht: montantHtSuggere(tx),
      date_facture: dateTransaction(tx),
    })
  }

  // "Décrire ce mouvement" — pour une transaction qui n'est ni une facture
  // ni une dépense (apport en capital, emprunt, remboursement...). Pas de
  // TVA à déduire ici (contrairement à montantHtSuggere) : le montant
  // affiché est directement celui de la transaction, signe compris.
  function ouvrirCreationEcriture(tx) {
    setModalError('')
    setModalEcriture({
      transaction: tx,
      libelle: tx.label || tx.reference || '',
      categorie: CATEGORIES_ECRITURES[0],
      montant: (Math.abs(tx.amount_cents || 0) / 100).toFixed(2),
      date_operation: dateTransaction(tx),
    })
  }

  // Crée directement la dépense/facture "Payée" et déjà liée à la
  // transaction (qonto_transaction_id) — pas besoin de repasser par le
  // rapprochement classique ensuite, l'argent est déjà là sur le compte.
  async function creerDepenseDepuisTransaction() {
    if (!modalDepense) return
    setModalBusy(true); setModalError('')
    const { error: err } = await supabase.from('depenses_generales').insert([{
      libelle: modalDepense.libelle.trim() || 'Dépense',
      categorie: modalDepense.categorie,
      montant_ht: parseFloat(modalDepense.montant_ht) || 0,
      taux_tva: Number(modalDepense.taux_tva ?? tauxTvaDepense(modalDepense.categorie)),
      statut: 'Payée',
      date_facture: modalDepense.date_facture || null,
      qonto_transaction_id: modalDepense.transaction.transaction_id,
      qonto_matched_at: new Date().toISOString(),
      qonto_match_confiance: 'creation',
    }])
    if (err) { setModalError(err.message); setModalBusy(false); return }
    const txId = modalDepense.transaction.transaction_id
    setNonRapprochees(prev => prev.filter(t => t.transaction_id !== txId))
    setModalDepense(null)
    setModalBusy(false)
    chargerHistorique()
  }

  async function creerFactureDepuisTransaction() {
    if (!modalFacture) return
    if (!modalFacture.projetId) { setModalError('Choisis un projet.'); return }
    setModalBusy(true); setModalError('')
    const projet = projetsListe.find(p => p.id === modalFacture.projetId)
    const { data: numeroGenere, error: errNumero } = await supabase.rpc('next_facture_numero')
    if (errNumero) { setModalError(errNumero.message); setModalBusy(false); return }
    const { error: err } = await supabase.from('factures_cli').insert([{
      numero: numeroGenere,
      projet_id: modalFacture.projetId,
      client_id: projet?.client_id || null,
      montant_ht: parseFloat(modalFacture.montant_ht) || 0,
      statut: 'Payée',
      date_facture: modalFacture.date_facture || null,
      qonto_transaction_id: modalFacture.transaction.transaction_id,
      qonto_matched_at: new Date().toISOString(),
      qonto_match_confiance: 'creation',
    }])
    if (err) { setModalError(err.message); setModalBusy(false); return }
    const txId = modalFacture.transaction.transaction_id
    setNonRapprochees(prev => prev.filter(t => t.transaction_id !== txId))
    setModalFacture(null)
    setModalBusy(false)
    chargerHistorique()
  }

  // Enregistre l'écriture diverse, déjà rapprochée de la transaction — le
  // montant reprend le signe réel du mouvement bancaire (positif pour un
  // crédit comme un apport en capital, négatif pour un débit) même si le
  // champ de saisie n'affiche que la valeur absolue.
  async function creerEcritureDepuisTransaction() {
    if (!modalEcriture) return
    setModalBusy(true); setModalError('')
    const signe = modalEcriture.transaction.side === 'credit' ? 1 : -1
    const { error: err } = await supabase.from('ecritures_diverses').insert([{
      libelle: modalEcriture.libelle.trim() || 'Écriture diverse',
      categorie: modalEcriture.categorie,
      montant: signe * Math.abs(parseFloat(modalEcriture.montant) || 0),
      date_operation: modalEcriture.date_operation || null,
      qonto_transaction_id: modalEcriture.transaction.transaction_id,
      qonto_matched_at: new Date().toISOString(),
      qonto_match_confiance: 'creation',
    }])
    if (err) { setModalError(err.message); setModalBusy(false); return }
    const txId = modalEcriture.transaction.transaction_id
    setNonRapprochees(prev => prev.filter(t => t.transaction_id !== txId))
    setModalEcriture(null)
    setModalBusy(false)
    chargerHistorique()
  }

  // Ouvre la modale "Associer plusieurs factures" pour une transaction sans
  // correspondance — charge les factures encore ouvertes du bon type
  // (clients pour un crédit, fournisseurs pour un débit) à la volée, plutôt
  // que de dépendre d'une liste chargée plus tôt qui pourrait être obsolète.
  async function ouvrirAssociationGroupee(tx, table) {
    setSolderEcart(false)
    setModalGroupe({ transaction: tx, table, factures: [], selection: new Set(), loading: true, error: '' })
    const query = table === 'factures_cli'
      ? supabase.from('factures_cli').select('id, numero, montant_ht, statut, date_facture, projets(nom, taux_tva, clients(nom))').gt('montant_ht', 0).neq('statut', 'Payée').is('deleted_at', null).order('date_facture', { ascending: false })
      : supabase.from('factures_frs').select('id, numero, montant_ht, taux_tva, statut, date_facture, projets(nom), fournisseurs(nom, autoliquidation), commandes(regime_tva)').gt('montant_ht', 0).neq('statut', 'Payée').is('deleted_at', null).order('date_facture', { ascending: false })
    const [{ data, error: err }, { disponible, liste }] = await Promise.all([query, chargerPaiements(supabase).catch(() => ({ disponible: false, liste: [] }))])
    // + les factures clients « Payées » auxquelles il manque un complément.
    const factures = [...(table === 'factures_cli' && disponible ? aControler : []), ...avecPaiements(table, data, liste).filter(f => f.reste > TOLERANCE)]
    // Si l'utilisateur a déjà fermé/changé de modale pendant le chargement,
    // on ignore cette réponse devenue obsolète.
    setModalGroupe(prev => (prev && prev.transaction.transaction_id === tx.transaction_id)
      ? { ...prev, factures, loading: false, error: err ? err.message : '' }
      : prev)
  }

  function toggleFactureGroupe(id) {
    setModalGroupe(prev => {
      if (!prev) return prev
      const next = new Set(prev.selection)
      if (next.has(id)) next.delete(id); else next.add(id)
      return { ...prev, selection: next }
    })
  }

  async function confirmerAssociationGroupee() {
    if (!modalGroupe || modalGroupe.selection.size === 0) return
    setModalGroupeBusy(true)
    const facturesChoisies = modalGroupe.factures.filter(f => modalGroupe.selection.has(f.id))
    const { appliques, partiels, echecs, erreurs } = await appliquerRapprochementGroupe(supabase, modalGroupe.table, facturesChoisies, modalGroupe.transaction, { solder: solderEcart })
    setModalGroupeBusy(false)
    if (appliques + partiels === 0 && echecs > 0) {
      setModalGroupe(prev => ({ ...prev, error: 'Rien n\'a été enregistré : ' + erreurs[0] }))
      return
    }
    setModalGroupe(null)
    if (echecs > 0) alert(`${appliques + partiels} facture(s) enregistrée(s), ${echecs} échec(s) : ${erreurs[0]}`)
    await recharger()
  }

  function CarteSuggestion({ r, table }) {
    const cle = table + ':' + r.facture.id + ':' + r.transaction.transaction_id
    const tiers = table === 'factures_cli' ? r.facture.projets?.clients?.nom
      : table === 'depenses_generales' ? (r.facture.fournisseurs?.nom || r.facture.categorie)
      : r.facture.fournisseurs?.nom
    return (
      <div style={{ borderBottom: '1px solid ' + colors.line, padding: '14px 0', display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ minWidth: 220 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13 }}>
            <span style={marker(TYPE_MARKER[table])} />{r.facture.numero || r.facture.libelle}
          </div>
          <div style={{ fontSize: 12, color: colors.inkFaint, marginTop: 3 }}>
            {tiers || '—'}{r.facture.projets?.nom ? ' · ' + r.facture.projets.nom : ''}
          </div>
          <div style={{ fontFamily: fonts.mono, fontSize: 13, fontVariantNumeric: 'tabular-nums', marginTop: 4 }}>{fmt(r.facture.montant_ht)} HT</div>
        </div>
        <div style={{ fontSize: 12, color: colors.inkMuted, flex: 1, minWidth: 200 }}>
          <div style={{ marginBottom: 2 }}>↔ {r.transaction.label || r.transaction.reference || 'Transaction Qonto'}</div>
          <div>{fmtDate(r.transaction.settled_at || r.transaction.emitted_at)} · {fmtTx(r.transaction.amount_cents)} ({r.base})</div>
          {r.confiance === 'partiel' && <div style={{ color: colors.warning, fontWeight: 600, marginTop: 3 }}>Il restera {fmt(r.reste)} TTC à {table === 'factures_cli' ? 'recevoir' : 'payer'}</div>}
          {r.facture.recu > 0 && <div style={{ marginTop: 3 }}>Déjà {table === 'factures_cli' ? 'reçu' : 'payé'} : {fmt(r.facture.recu)} sur {fmt(r.facture.du)} TTC</div>}
        </div>
        {aDroit('rapprochement_modification') && (
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
            <button onClick={() => confirmer(table, r)} disabled={!!busy} style={quietLink}>
              {busy === cle ? '...' : r.confiance === 'partiel' ? 'Enregistrer ce paiement' : r.facture.recu > 0 ? 'Solder la facture' : 'Marquer payée'}
            </button>
            {r.confiance === 'partiel' && (
              <button onClick={() => confirmer(table, r, true)} disabled={!!busy} style={{ ...quietLink, color: colors.inkFaint, borderBottomColor: colors.inkFaint }}
                title="Si la somme manquante n'est pas due (facture sans TVA, par exemple)">
                Solder quand même
              </button>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div>
      {/* Modale "Créer une dépense" à partir d'une transaction Qonto (débit)
          sans correspondance — voir ouvrirCreationDepense /
          creerDepenseDepuisTransaction. */}
      {modalDepense && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(23,24,26,0.4)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14 }}>
          <div style={{ background: colors.surface, padding: 32, width: 440, maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', boxSizing: 'border-box', border: '1px solid ' + colors.line }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 17, fontWeight: 700 }}>Créer une dépense</h3>
            <div style={{ fontSize: 12, color: colors.inkMuted, marginBottom: 20 }}>
              Depuis la transaction Qonto : {modalDepense.transaction.label || modalDepense.transaction.reference} · {fmtTx(Math.abs(modalDepense.transaction.amount_cents))}
            </div>

            {modalError && (
              <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 16, fontSize: 13 }}>
                {modalError}
              </div>
            )}

            <label style={fieldLabel}>Libellé</label>
            <input value={modalDepense.libelle} onChange={e => setModalDepense(p => ({ ...p, libelle: e.target.value }))}
              style={{ ...inputUnderline, marginBottom: 16 }} />

            <label style={fieldLabel}>Catégorie</label>
            <select value={modalDepense.categorie} onChange={e => { const categorie = e.target.value; const taux_tva = tauxTvaDepense(categorie); setModalDepense(p => ({ ...p, categorie, taux_tva, montant_ht: String(htDepuisTtc(Math.abs(p.transaction.amount_cents || 0) / 100, taux_tva)) })) }}
              style={{ ...inputUnderline, marginBottom: 16, cursor: 'pointer' }}>
              {CATEGORIES.map(c => <option key={c}>{c}</option>)}
            </select>

            <div style={{ display: 'flex', gap: 16, marginBottom: 8, alignItems: 'flex-end' }}>
              <div style={{ flex: 1 }}>
                <label style={fieldLabel}>Montant</label>
                <SaisieMontantTva montantHt={modalDepense.montant_ht} tauxTva={modalDepense.taux_tva}
                  onChangeMontant={v => setModalDepense(p => ({ ...p, montant_ht: v }))}
                  // Changer le taux ici recalcule le HT à partir du VRAI TTC
                  // (le montant de la transaction bancaire, connu avec
                  // certitude) plutôt que de l'ancien HT deviné à 20% —
                  // plus utile que le comportement générique du composant,
                  // puisqu'on connaît déjà le TTC exact ici.
                  onChangeTaux={v => setModalDepense(p => ({ ...p, taux_tva: v, montant_ht: String(htDepuisTtc(Math.abs(p.transaction.amount_cents || 0) / 100, v)) }))} />
              </div>
              <div style={{ flex: 1 }}>
                <label style={fieldLabel}>Date</label>
                <input type="date" value={modalDepense.date_facture} onChange={e => setModalDepense(p => ({ ...p, date_facture: e.target.value }))}
                  style={inputUnderline} />
              </div>
            </div>
            <div style={{ fontSize: 11, color: colors.inkFaint, margin: '10px 0 22px' }}>
              Montant HT prérempli à partir du montant de la transaction (taux de TVA ci-dessus) — à corriger si besoin.
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => setModalDepense(null)} disabled={modalBusy} style={btnGhost}>Annuler</button>
              <button onClick={creerDepenseDepuisTransaction} disabled={modalBusy} style={btnPrimary}>
                {modalBusy ? 'Création...' : 'Créer la dépense'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale "Créer une facture client" à partir d'une transaction Qonto
          (crédit) sans correspondance — voir ouvrirCreationFacture /
          creerFactureDepuisTransaction. */}
      {modalFacture && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(23,24,26,0.4)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14 }}>
          <div style={{ background: colors.surface, padding: 32, width: 440, maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', boxSizing: 'border-box', border: '1px solid ' + colors.line }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 17, fontWeight: 700 }}>Créer une facture client</h3>
            <div style={{ fontSize: 12, color: colors.inkMuted, marginBottom: 20 }}>
              Depuis la transaction Qonto : {modalFacture.transaction.label || modalFacture.transaction.reference} · {fmtTx(Math.abs(modalFacture.transaction.amount_cents))}
            </div>

            {modalError && (
              <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 16, fontSize: 13 }}>
                {modalError}
              </div>
            )}

            <label style={fieldLabel}>Projet</label>
            {projetsListe.length === 0 ? (
              <div style={{ fontSize: 12, color: colors.inkFaint, marginBottom: 16 }}>Aucun projet disponible — crée d'abord un projet.</div>
            ) : (
              <select value={modalFacture.projetId} onChange={e => setModalFacture(p => ({ ...p, projetId: e.target.value }))}
                style={{ ...inputUnderline, marginBottom: 16, cursor: 'pointer' }}>
                <option value="">— Choisir un projet —</option>
                {projetsListe.map(p => <option key={p.id} value={p.id}>{p.nom}{p.clients?.nom ? ' · ' + p.clients.nom : ''}</option>)}
              </select>
            )}

            <div style={{ display: 'flex', gap: 16, marginBottom: 8 }}>
              <div style={{ flex: 1 }}>
                <label style={fieldLabel}>Montant HT (€)</label>
                <input type="number" step="0.01" value={modalFacture.montant_ht} onChange={e => setModalFacture(p => ({ ...p, montant_ht: e.target.value }))}
                  style={inputUnderline} />
              </div>
              <div style={{ flex: 1 }}>
                <label style={fieldLabel}>Date</label>
                <input type="date" value={modalFacture.date_facture} onChange={e => setModalFacture(p => ({ ...p, date_facture: e.target.value }))}
                  style={inputUnderline} />
              </div>
            </div>
            <div style={{ fontSize: 11, color: colors.inkFaint, margin: '10px 0 22px' }}>
              Montant HT prérempli à partir du montant de la transaction (TVA 20 % déduite) — à corriger si besoin. Le numéro de facture est généré automatiquement et la facture est créée directement au statut "Payée".
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => setModalFacture(null)} disabled={modalBusy} style={btnGhost}>Annuler</button>
              <button onClick={creerFactureDepuisTransaction} disabled={modalBusy || projetsListe.length === 0} style={btnPrimary}>
                {modalBusy ? 'Création...' : 'Créer la facture'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale "Décrire ce mouvement" — transaction Qonto (crédit ou débit)
          qui n'est ni une facture ni une dépense (apport en capital,
          emprunt, remboursement...) — voir ouvrirCreationEcriture /
          creerEcritureDepuisTransaction. */}
      {modalEcriture && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(23,24,26,0.4)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14 }}>
          <div style={{ background: colors.surface, padding: 32, width: 440, maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', boxSizing: 'border-box', border: '1px solid ' + colors.line }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 17, fontWeight: 700 }}>Décrire ce mouvement</h3>
            <div style={{ fontSize: 12, color: colors.inkMuted, marginBottom: 20 }}>
              Depuis la transaction Qonto : {modalEcriture.transaction.label || modalEcriture.transaction.reference} · {fmtTx(Math.abs(modalEcriture.transaction.amount_cents))}
            </div>

            {modalError && (
              <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 16, fontSize: 13 }}>
                {modalError}
              </div>
            )}

            <label style={fieldLabel}>Libellé</label>
            <input value={modalEcriture.libelle} onChange={e => setModalEcriture(p => ({ ...p, libelle: e.target.value }))}
              style={{ ...inputUnderline, marginBottom: 16 }} />

            <label style={fieldLabel}>Catégorie</label>
            <select value={modalEcriture.categorie} onChange={e => setModalEcriture(p => ({ ...p, categorie: e.target.value }))}
              style={{ ...inputUnderline, marginBottom: 16, cursor: 'pointer' }}>
              {CATEGORIES_ECRITURES.map(c => <option key={c}>{c}</option>)}
            </select>

            <div style={{ display: 'flex', gap: 16, marginBottom: 8 }}>
              <div style={{ flex: 1 }}>
                <label style={fieldLabel}>Montant (€)</label>
                <input type="number" step="0.01" value={modalEcriture.montant} onChange={e => setModalEcriture(p => ({ ...p, montant: e.target.value }))}
                  style={inputUnderline} />
              </div>
              <div style={{ flex: 1 }}>
                <label style={fieldLabel}>Date</label>
                <input type="date" value={modalEcriture.date_operation} onChange={e => setModalEcriture(p => ({ ...p, date_operation: e.target.value }))}
                  style={inputUnderline} />
              </div>
            </div>
            <div style={{ fontSize: 11, color: colors.inkFaint, margin: '10px 0 22px' }}>
              Ce mouvement n'entre pas dans le Chiffre d'affaires, les achats ou les dépenses du Compte de résultat — il sert uniquement à rapprocher ta trésorerie avec une description claire.
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => setModalEcriture(null)} disabled={modalBusy} style={btnGhost}>Annuler</button>
              <button onClick={creerEcritureDepuisTransaction} disabled={modalBusy} style={btnPrimary}>
                {modalBusy ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale "Associer plusieurs factures" — paiement groupé qui règle
          plusieurs factures en une transaction — voir ouvrirAssociationGroupee
          / confirmerAssociationGroupee. */}
      {modalGroupe && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(23,24,26,0.4)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14 }}>
          <div style={{ background: colors.surface, padding: 32, width: 520, maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', boxSizing: 'border-box', border: '1px solid ' + colors.line }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 17, fontWeight: 700 }}>Associer à des factures</h3>
            <div style={{ fontSize: 12, color: colors.inkMuted, marginBottom: 20 }}>
              Transaction Qonto : {modalGroupe.transaction.label || modalGroupe.transaction.reference || 'Transaction Qonto'} · {fmtDate(modalGroupe.transaction.settled_at || modalGroupe.transaction.emitted_at)} · {fmtTx(Math.abs(modalGroupe.transaction.amount_cents))}
            </div>

            {modalGroupe.error && (
              <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 16, fontSize: 13 }}>
                {modalGroupe.error}
              </div>
            )}

            {modalGroupe.loading ? (
              <div style={{ padding: '20px 0', textAlign: 'center', color: colors.inkFaint, fontSize: 13 }}>Chargement des factures ouvertes...</div>
            ) : modalGroupe.factures.length === 0 ? (
              <div style={{ padding: '20px 0', textAlign: 'center', color: colors.inkFaint, fontSize: 13 }}>Aucune facture ouverte de ce type pour l'instant.</div>
            ) : (
              <>
                <div style={{ fontSize: 12, color: colors.inkMuted, marginBottom: 10 }}>Coche les factures réglées, en tout ou partie, par ce virement :</div>
                <div style={{ borderTop: '1px solid ' + colors.line, marginBottom: 16, maxHeight: 280, overflowY: 'auto' }}>
                  {modalGroupe.factures.map(f => {
                    const tiers = modalGroupe.table === 'factures_cli' ? f.projets?.clients?.nom : f.fournisseurs?.nom
                    const coche = modalGroupe.selection.has(f.id)
                    return (
                      <label key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', borderBottom: '1px solid ' + colors.line, cursor: 'pointer' }}>
                        <input type="checkbox" checked={coche} onChange={() => toggleFactureGroupe(f.id)} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: coche ? 600 : 500, fontSize: 13 }}>{f.numero}</div>
                          <div style={{ fontSize: 11, color: colors.inkFaint, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {tiers || '—'}{f.projets?.nom ? ' · ' + f.projets.nom : ''}
                          </div>
                        </div>
                        <div style={{ fontFamily: fonts.mono, fontSize: 13, fontVariantNumeric: 'tabular-nums', flexShrink: 0, textAlign: 'right' }}>{fmt(f.reste)} TTC{f.recu > 0 && <div style={{ fontSize: 10.5, color: colors.inkFaint }}>reste sur {fmt(f.du)}</div>}</div>
                      </label>
                    )
                  })}
                </div>

                {(() => {
                  const choisies = modalGroupe.factures.filter(f => modalGroupe.selection.has(f.id))
                  const montantTx = montantTransaction(modalGroupe.transaction)
                  const total = choisies.reduce((t, f) => t + f.reste, 0)
                  const parts = repartirVirement(choisies, montantTx)
                  const manque = Math.max(0, total - montantTx)
                  const enTrop = Math.max(0, montantTx - total)
                  return (
                    <div style={{ borderLeft: '2px solid ' + (manque > TOLERANCE || enTrop > TOLERANCE ? colors.warning : colors.success), padding: '8px 14px', color: colors.ink, fontSize: 12, marginBottom: 22 }}>
                      {choisies.length} facture(s) · {fmt(total)} TTC à régler — virement : {fmt(montantTx)}
                      {choisies.length > 0 && manque <= TOLERANCE && enTrop <= TOLERANCE && ' — le total correspond.'}
                      {choisies.length > 0 && enTrop > TOLERANCE && ' — le virement dépasse de ' + fmt(enTrop) + ', vérifie ta sélection.'}
                      {choisies.length > 0 && manque > TOLERANCE && (
                        <>
                          {' — il manque ' + fmt(manque) + '.'}
                          {parts.map(p => <div key={p.facture.id} style={{ marginTop: 4, color: colors.inkMuted }}>{p.facture.numero} : {fmt(p.montant)}{p.soldee ? ', soldée' : ', reste ' + fmt(p.facture.reste - p.montant)}</div>)}
                          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, cursor: 'pointer' }}>
                            <input type="checkbox" checked={solderEcart} onChange={e => setSolderEcart(e.target.checked)} />
                            Marquer payées quand même (la somme manquante n'est pas due)
                          </label>
                        </>
                      )}
                    </div>
                  )
                })()}
              </>
            )}

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => setModalGroupe(null)} disabled={modalGroupeBusy} style={btnGhost}>Annuler</button>
              <button onClick={confirmerAssociationGroupee} disabled={modalGroupeBusy || modalGroupe.selection.size === 0} style={btnPrimary}>
                {modalGroupeBusy ? 'Enregistrement...' : 'Enregistrer le paiement'}
              </button>
            </div>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <p style={{ color: colors.inkMuted, fontSize: 13, margin: 0 }}>Factures ouvertes rapprochées des transactions Qonto</p>
        <button onClick={lancerRapprochement} disabled={loading} style={quietLink}>
          {loading ? 'Rapprochement...' : 'Relancer'}
        </button>
      </div>

      {error && (
        <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '10px 14px', margin: '20px 0 0', fontSize: 13 }}>
          {error}
        </div>
      )}

      {dernierRapport && (
        <div style={{ borderLeft: '2px solid ' + (dernierRapport.appliques > 0 ? colors.success : colors.line), color: colors.ink, padding: '10px 14px', margin: '20px 0 0', fontSize: 13 }}>
          {dernierRapport.appliques > 0
            ? `${dernierRapport.appliques} facture(s) marquée(s) payée(s) automatiquement (numéro de facture retrouvé dans une transaction Qonto correspondante).`
            : 'Aucune correspondance exacte trouvée automatiquement cette fois-ci.'}
          {dernierRapport.echecs > 0 ? ` (${dernierRapport.echecs} échec(s) d'enregistrement — la migration sql/qonto_migration.sql a-t-elle été exécutée dans Supabase ?)` : ''}
        </div>
      )}

      {loading ? (
        <div style={{ padding: '60px 0', textAlign: 'center', color: colors.inkFaint, fontSize: 13 }}>Chargement des transactions Qonto et des factures ouvertes...</div>
      ) : (
        <>
          {!paiementsDisponibles && (
            <div style={{ borderLeft: '2px solid ' + colors.warning, padding: '10px 14px', margin: '20px 0 0', fontSize: 13 }}>
              Pour enregistrer des paiements partiels, exécute <strong>sql/paiements_factures_migration.sql</strong> dans Supabase → SQL Editor, puis recharge la page.
            </div>
          )}

          {/* Factures clients « Payées » dont le virement n'atteint pas le
              TTC (cas KOESIO) — voir facturesAControler, lib/paiements.js. */}
          {aControler.length > 0 && (
            <div style={{ marginTop: 28 }}>
              <div style={{ ...eyebrow, marginBottom: 4, color: colors.warning }}>Factures payées à contrôler ({aControler.length})</div>
              <p style={{ fontSize: 12.5, color: colors.inkMuted, margin: '8px 0 0', maxWidth: 720 }}>
                Le virement reçu est inférieur au montant TTC. Si le complément est arrivé, il est proposé plus bas, ou associe-le depuis les transactions non rapprochées.
                {nonVerifiables > 0 && ' ' + nonVerifiables + ' autre(s) facture(s) payée(s) sans virement retrouvé : impossible à contrôler ici.'}
              </p>
              <div style={{ borderTop: '1px solid ' + colors.line, marginTop: 10 }}>
                {aControler.map(f => (
                  <div key={f.id} style={{ borderBottom: '1px solid ' + colors.line, padding: '14px 0', display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ flex: 1, minWidth: 220 }}>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{f.numero}</div>
                      <div style={{ fontSize: 12, color: colors.inkFaint, marginTop: 3 }}>{f.projets?.clients?.nom || '—'}{f.projets?.nom ? ' · ' + f.projets.nom : ''}</div>
                    </div>
                    <div style={{ fontSize: 12, color: colors.inkMuted, minWidth: 200 }}>
                      Reçu {fmt(f.recu)} sur {fmt(f.du)} TTC
                      <div style={{ color: colors.warning, fontWeight: 600, marginTop: 2 }}>Manque {fmt(f.reste)}{Math.abs(f.recu - f.montant_ht) <= TOLERANCE ? ' (la TVA)' : ''}</div>
                    </div>
                    {aDroit('rapprochement_modification') && paiementsDisponibles && (
                      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                        <button onClick={() => rouvrir(f)} disabled={!!busy} style={quietLink} title="Repasse en « Envoyée », avec le reste dû">Rouvrir</button>
                        <button onClick={() => accepterEcart(f)} disabled={!!busy} style={quietLink} title="La somme manquante n'est pas due (facture sans TVA, par exemple)">C'est normal</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {partielles.length > 0 && (
            <div style={{ marginTop: 28 }}>
              <div style={{ ...eyebrow, marginBottom: 4 }}>Factures payées en partie ({partielles.length})</div>
              <div style={{ borderTop: '1px solid ' + colors.line, marginTop: 10 }}>
                {partielles.map(({ table, facture: f }) => (
                  <div key={table + f.id} style={{ borderBottom: '1px solid ' + colors.line, padding: '14px 0', display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start', justifyContent: 'space-between' }}>
                    <div style={{ flex: 1, minWidth: 220 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13 }}><span style={marker(TYPE_MARKER[table])} />{f.numero || f.libelle}</div>
                      <div style={{ fontSize: 12, color: colors.inkFaint, marginTop: 3 }}>{f.projets?.clients?.nom || f.fournisseurs?.nom || f.categorie || '—'}{f.projets?.nom ? ' · ' + f.projets.nom : ''}</div>
                    </div>
                    <PaiementsFacture facture={f} align="right" />
                    {aDroit('rapprochement_modification') && (
                      <div>{f.paiements.map(p => <div key={p.id}><button onClick={() => annulerPaiement(p)} disabled={!!busy} style={{ ...quietLink, fontSize: 11 }}>Annuler le paiement du {fmtDate(p.date_paiement)}</button></div>)}</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={{ marginTop: 28 }}>
            <div style={{ ...eyebrow, marginBottom: 4 }}>
              Factures clients à confirmer ({suggestionsCli.length})
            </div>
            {suggestionsCli.length === 0 ? (
              <div style={{ padding: '20px 0', textAlign: 'center', color: colors.inkFaint, fontSize: 13, borderTop: '1px solid ' + colors.line, marginTop: 10 }}>
                Aucune suggestion en attente.
              </div>
            ) : <div style={{ borderTop: '1px solid ' + colors.line, marginTop: 10 }}>{suggestionsCli.map(r => <CarteSuggestion key={r.facture.id + r.transaction.transaction_id} r={r} table="factures_cli" />)}</div>}
          </div>

          <div style={{ marginTop: 32 }}>
            <div style={{ ...eyebrow, marginBottom: 4 }}>
              Factures fournisseurs à confirmer ({suggestionsFrs.length})
            </div>
            {suggestionsFrs.length === 0 ? (
              <div style={{ padding: '20px 0', textAlign: 'center', color: colors.inkFaint, fontSize: 13, borderTop: '1px solid ' + colors.line, marginTop: 10 }}>
                Aucune suggestion en attente.
              </div>
            ) : <div style={{ borderTop: '1px solid ' + colors.line, marginTop: 10 }}>{suggestionsFrs.map(r => <CarteSuggestion key={r.facture.id + r.transaction.transaction_id} r={r} table="factures_frs" />)}</div>}
          </div>

          <div style={{ marginTop: 32 }}>
            <div style={{ ...eyebrow, marginBottom: 4 }}>
              Dépenses générales à confirmer ({suggestionsDep.length})
            </div>
            {suggestionsDep.length === 0 ? (
              <div style={{ padding: '20px 0', textAlign: 'center', color: colors.inkFaint, fontSize: 13, borderTop: '1px solid ' + colors.line, marginTop: 10 }}>
                Aucune suggestion en attente.
              </div>
            ) : <div style={{ borderTop: '1px solid ' + colors.line, marginTop: 10 }}>{suggestionsDep.map(r => <CarteSuggestion key={r.facture.id + r.transaction.transaction_id} r={r} table="depenses_generales" />)}</div>}
          </div>

          {/* Transactions Qonto sans aucune facture/dépense correspondante
              en base — proposer de créer directement l'écriture (dépense ou
              facture client) plutôt que de laisser l'utilisateur ressaisir
              ça à la main ailleurs dans l'app. */}
          <div style={{ marginTop: 32 }}>
            <div style={{ ...eyebrow, marginBottom: 4 }}>
              Transactions non rapprochées ({nbNonRapprocheesTotal})
            </div>
            {nonRapprochees.length === 0 ? (
              <div style={{ padding: '20px 0', textAlign: 'center', color: colors.inkFaint, fontSize: 13, borderTop: '1px solid ' + colors.line, marginTop: 10 }}>
                Aucune transaction sans correspondance
              </div>
            ) : (
              <>
                <div style={{ borderTop: '1px solid ' + colors.line, marginTop: 10 }}>
                  {nonRapprochees.map(tx => {
                    const estCredit = tx.side === 'credit'
                    return (
                      <div key={tx.transaction_id} style={{ borderBottom: '1px solid ' + colors.line, padding: '14px 0', display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center', justifyContent: 'space-between' }}>
                        <div style={{ flex: 1, minWidth: 220 }}>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>{tx.label || tx.reference || 'Transaction Qonto'}</div>
                          <div style={{ fontSize: 12, color: colors.inkFaint, marginTop: 3 }}>{fmtDate(tx.settled_at || tx.emitted_at)}</div>
                        </div>
                        <div style={{ fontFamily: fonts.mono, fontSize: 14, fontWeight: 500, fontVariantNumeric: 'tabular-nums', color: estCredit ? colors.success : colors.ink, flexShrink: 0 }}>
                          {estCredit ? '+ ' : '− '}{fmtTx(Math.abs(tx.amount_cents))}
                        </div>
                        {aDroit('rapprochement_modification') && (
                          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                            <button onClick={() => ouvrirAssociationGroupee(tx, estCredit ? 'factures_cli' : 'factures_frs')} style={quietLink}
                              title="Ce virement règle une ou plusieurs factures, en tout ou partie">
                              Associer à des factures {estCredit ? 'clients' : 'fournisseurs'}
                            </button>
                            <button onClick={() => estCredit ? ouvrirCreationFacture(tx) : ouvrirCreationDepense(tx)} style={quietLink}>
                              {estCredit ? '+ Créer une facture client' : '+ Créer une dépense'}
                            </button>
                            <button onClick={() => ouvrirCreationEcriture(tx)} style={quietLink}
                              title="Pour un mouvement qui n'est ni une facture ni une dépense : apport en capital, emprunt, remboursement...">
                              + Décrire ce mouvement
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
                {nbNonRapprocheesTotal > nonRapprochees.length && (
                  <div style={{ fontSize: 12, color: colors.inkFaint, textAlign: 'center', marginTop: 12 }}>
                    + {nbNonRapprocheesTotal - nonRapprochees.length} autre(s) transaction(s) plus ancienne(s), non affichée(s)
                  </div>
                )}
              </>
            )}
          </div>

          <div style={{ marginTop: 40 }}>
            <div style={{ ...eyebrow, marginBottom: 4 }}>
              Historique des rapprochements ({historique.length})
            </div>
            {historique.length === 0 ? (
              <div style={{ padding: '20px 0', textAlign: 'center', color: colors.inkFaint, fontSize: 13, borderTop: '1px solid ' + colors.line, marginTop: 10 }}>
                Aucune facture rapprochée avec Qonto pour l'instant.
              </div>
            ) : (
              <div style={{ overflowX: 'auto', marginTop: 10 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead><tr>
                    {['N°', 'Tiers / Projet', 'Montant HT', 'Confiance', 'Rapproché le'].map(h => (
                      <th key={h} style={{ padding: '0 14px 10px 0', textAlign: h === 'Montant HT' ? 'right' : 'left', color: colors.inkFaint, fontWeight: 600, fontSize: 11, textTransform: 'uppercase', letterSpacing: '.05em', borderBottom: '1px solid ' + colors.line }}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {historique.map(h => (
                      <tr key={h.table + h.facture.id} style={{ borderBottom: '1px solid ' + colors.line }}>
                        <td style={{ padding: '10px 14px 10px 0', fontWeight: 600 }}>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}><span style={marker(TYPE_MARKER[h.table])} />{h.facture.numero || h.facture.libelle}</span>
                        </td>
                        <td style={{ padding: '10px 14px', color: colors.inkMuted }}>
                          {h.tiers || '—'}{h.facture.projets?.nom ? ' · ' + h.facture.projets.nom : ''}
                        </td>
                        <td style={{ padding: '10px 14px', textAlign: 'right', fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums', color: h.positif ? colors.success : colors.danger }}>
                          {h.positif ? '' : '− '}{fmt(h.facture.montant_ht)}
                        </td>
                        <td style={{ padding: '10px 14px' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: colors.inkMuted }}>
                            <span style={marker((BADGE_CONFIANCE[h.facture.qonto_match_confiance] || BADGE_CONFIANCE.montant).color)} />
                            {(BADGE_CONFIANCE[h.facture.qonto_match_confiance] || BADGE_CONFIANCE.montant).label}
                          </span>
                        </td>
                        <td style={{ padding: '10px 0 10px 14px', color: colors.inkFaint }}>{fmtDate(h.facture.qonto_matched_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
