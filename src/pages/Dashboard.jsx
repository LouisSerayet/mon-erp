import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useNavigate } from 'react-router-dom'
import { fmtEUR as fmt, fmtDateFr as fmtDate } from '../lib/calculs'
import { useRelance } from '../lib/useRelance'
import { ModalRelance } from '../components/ModalRelance'
import { getBankAccounts } from '../lib/useQonto'
import { useIsMobile } from '../lib/useIsMobile'
import { colors, fonts, eyebrow, sectionTitle, quietLink, marker, couleurAvatar, initiales, statutProjetMarker } from '../lib/theme'
import { chargerPaiements, avecPaiements } from '../lib/paiements'
import { statutAffiche } from '../lib/standby'
import { estAvoir, resteApresAvoirs } from '../lib/avoirsFrs'

export default function Dashboard() {
  const isMobile = useIsMobile()
  const [stats, setStats] = useState(null)
  const [cmdEnAttente, setCmdEnAttente] = useState([])
  const [facturesFrsAPayer, setFacturesFrsAPayer] = useState([])
  const [facturesCliAEncaisser, setFacturesCliAEncaisser] = useState([])
  const [depensesAPayer, setDepensesAPayer] = useState([])
  // Projets "favoris" (étoile épinglée depuis Projets.jsx) qui sont "En
  // cours" — section "Favoris" tout en bas, pour y accéder sans repasser
  // par la recherche (demande de Louis, nov. 2026). Voir
  // sql/projet_favori_migration.sql.
  const [favoris, setFavoris] = useState([])
  const [relances, setRelances] = useState([])
  const [loading, setLoading] = useState(true)
  // Bouton "Relancer" (facture client en retard) — logique partagée avec
  // la page "Factures clients" et l'onglet "Factures cli" d'un projet, voir
  // src/lib/useRelance.js et components/ModalRelance.jsx.
  const relance = useRelance()
  // Mini-widget "Solde bancaire" — appel Qonto séparé de fetchAll() (données
  // Supabase) : un souci Qonto (clé absente/expirée, voir Financier.jsx qui
  // a le même appel) ne doit pas empêcher le reste du dashboard de
  // s'afficher, d'où le try/catch dédié et son propre état de chargement.
  const [soldeQonto, setSoldeQonto] = useState(null) // en centimes, ou null tant que pas chargé
  const [soldeQontoError, setSoldeQontoError] = useState('')
  const [loadingSoldeQonto, setLoadingSoldeQonto] = useState(true)
  const navigate = useNavigate()

  useEffect(() => { fetchAll() }, [])
  useEffect(() => {
    (async () => {
      setLoadingSoldeQonto(true)
      setSoldeQontoError('')
      try {
        const accs = await getBankAccounts()
        setSoldeQonto(accs.reduce((s, a) => s + (a.balance_cents || 0), 0))
      } catch (err) {
        setSoldeQontoError(err.message)
      }
      setLoadingSoldeQonto(false)
    })()
  }, [])

  async function fetchAll() {
    setLoading(true)
    const [{ data: cmd }, { data: ffrs }, { data: fcli }, { data: dep }, { data: favs }] = await Promise.all([
      supabase.from('commandes').select('*, projets(nom), fournisseurs(nom)').is('deleted_at', null).eq('statut', 'Brouillon').order('created_at', { ascending: false }),
      supabase.from('factures_frs').select('*, projets(nom), fournisseurs(nom, autoliquidation), commandes(regime_tva)').is('deleted_at', null).eq('statut', 'À payer').order('date_echeance', { ascending: true }),
      // Le client vient du projet (projets → clients), pas du client_id
      // propre à la facture : celui-ci n'est qu'une copie figée au moment
      // de la création de la facture (voir ProjetDetail.jsx) — si le
      // client est rattaché au projet après coup, une facture déjà créée
      // reste orpheline pour toujours si on la lit directement (même
      // correctif que FacturesClients.jsx, voir ce fichier pour le détail).
      supabase.from('factures_cli').select('*, projets(nom, taux_tva, clients(id, nom, email, telephone))').is('deleted_at', null).in('statut', ['À envoyer', 'Envoyée']).order('date_echeance', { ascending: true }),
      // Dépenses générales (loyer, compta, assurance...) — non liées à un
      // projet, voir src/pages/Depenses.jsx. La table peut ne pas encore
      // exister si sql/depenses_generales_migration.sql n'a pas été
      // exécuté — dans ce cas Supabase renvoie une erreur et `dep` reste
      // undefined, géré par le `|| []` ci-dessous, sans planter le dashboard.
      supabase.from('depenses_generales').select('*, fournisseurs(nom)').is('deleted_at', null).eq('statut', 'À payer').order('date_echeance', { ascending: true }),
      // Favoris — voir toggleFavori dans Projets.jsx et la section
      // "Favoris" plus bas. Tous statuts confondus (pas seulement "En
      // cours") : un favori épinglé doit toujours ressortir ici, quel que
      // soit son stade — sinon l'étoile ne "fait rien" de visible tant que
      // le projet n'a pas changé de statut, ce qui a dérouté Louis à
      // l'usage (nov. 2026).
      supabase.from('projets').select('*, clients(nom)').is('deleted_at', null).eq('favori', true).order('nom'),
    ])

    const cmdData = cmd || []
    // Factures fournisseurs à payer, avoirs déduits (voir lib/avoirsFrs.js) :
    // chaque facture n'apparaît que pour ce qui reste dû après ses avoirs
    // (une facture soldée par avoir disparaît), et un avoir déjà imputé
    // n'est pas listé à part. Un avoir pas encore rattaché à une facture
    // reste visible (montant négatif) pour ne pas l'oublier.
    // Factures payées en partie : seul le reste dû compte (lib/paiements.js).
    const { liste: paiements } = await chargerPaiements(supabase).catch(() => ({ liste: [] }))
    const resteDu = (table, l) => avecPaiements(table, l, paiements).map(f => ({ ...f, montant_ht: f.resteHt }))
    const ffrsBrut = resteDu('factures_frs', ffrs)
    const ffrsData = [
      ...ffrsBrut.filter(f => !estAvoir(f))
        .map(f => ({ ...f, montant_ht: resteApresAvoirs(f, ffrsBrut) }))
        .filter(f => f.montant_ht > 0.01),
      ...ffrsBrut.filter(f => estAvoir(f) && !f.facture_origine_id),
    ]
    const fcliData = resteDu('factures_cli', fcli)
    const depData = resteDu('depenses_generales', dep)
    setFavoris(favs || [])

    const today = new Date()
    const totalFfrs = ffrsData.reduce((s, x) => s + (x.montant_ht || 0), 0)
    const totalFcli = fcliData.reduce((s, x) => s + (x.montant_ht || 0), 0)
    const totalDepenses = depData.reduce((s, x) => s + (x.montant_ht || 0), 0)
    const ffrsEnRetard = ffrsData.filter(f => !estAvoir(f) && f.date_echeance && new Date(f.date_echeance) < today)
    const fcliEnRetard = fcliData.filter(f => f.statut === 'Envoyée' && f.date_echeance && new Date(f.date_echeance) < today)
    const depEnRetard = depData.filter(d => d.date_echeance && new Date(d.date_echeance) < today)

    // "Commandes en attente" (carte + total affiché) : même périmètre que la
    // liste réellement montrée juste en dessous (statuts En attente/Envoyée),
    // pas le total de toutes les commandes jamais passées.
    const totalCmdEnAttente = cmdData.reduce((s, x) => s + (x.montant_ht || 0), 0)

    setStats({
      totalCommandes: totalCmdEnAttente,
      totalFfrsAPayer: totalFfrs,
      totalFcliAEncaisser: totalFcli,
      totalDepensesAPayer: totalDepenses,
      nbFfrsEnRetard: ffrsEnRetard.length,
      nbFcliEnRetard: fcliEnRetard.length,
      nbDepEnRetard: depEnRetard.length,
    })
    setCmdEnAttente(cmdData.slice(0, 5))
    // Pas de slice(0, 5) sur ces trois listes : au-delà de 5 éléments, la
    // carte devient défilante (voir le style maxHeight/overflowY plus bas)
    // plutôt que de cacher silencieusement le reste — avec un lien "Voir
    // tout" vers Recherche avancée, préfiltrée sur le même statut.
    setFacturesFrsAPayer(ffrsData)
    setFacturesCliAEncaisser(fcliData)
    setDepensesAPayer(depData)
    // Liste complète (pas limitée à 5) pour la section "Relances à faire" —
    // c'est celle-là qu'on veut pouvoir suivre jusqu'au bout, pas un aperçu.
    setRelances(fcliEnRetard)
    setLoading(false)
  }



  if (loading) return <div style={{ padding: 40, textAlign: 'center', color: colors.inkFaint, fontFamily: fonts.display }}>Chargement...</div>

  // Chaque zone du tableau de bord dans son propre cadre blanc sur le fond
  // crème (demandé par Louis, déc. 2026) — pour distinguer les blocs d'un
  // coup d'œil. La dernière ligne d'une liste n'a pas de trait du bas : le
  // bord du cadre suffit (voir la règle .zone-liste plus bas).
  const zone = { background: colors.surface, border: '1px solid ' + colors.line, padding: isMobile ? '16px 16px 6px' : '20px 22px 8px', minWidth: 0 }

  return (
    <div style={{ padding: isMobile ? '28px 18px 60px' : '48px 40px 80px', fontFamily: fonts.display, color: colors.ink, maxWidth: 1180, margin: '0 auto' }}>
      <style>{'.zone-liste > div:last-child { border-bottom: none !important; }'}</style>
      {/* Header */}
      <p style={eyebrow}>Partenaires Particuliers</p>
      <h1 style={{ margin: '14px 0 0', fontSize: isMobile ? 26 : 34, fontWeight: 700, letterSpacing: '-0.015em' }}>Tableau de bord</h1>
      <p style={{ color: colors.inkMuted, fontSize: 13, margin: '10px 0 0', textTransform: 'capitalize' }}>
        {new Date().toLocaleDateString('fr-FR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
      </p>

      {/* Solde bancaire (Qonto) — juste le solde, rien d'autre : pas de
          bouton/lien (Rapprocher, Voir le financier...), ces actions vivent
          dans Financier (voir Layout.jsx pour l'accès depuis le menu). */}
      <div style={{ ...zone, marginTop: isMobile ? 28 : 40, padding: isMobile ? '22px 16px' : '28px 22px', textAlign: 'center' }}>
        <div style={{ ...eyebrow, marginBottom: 14 }}>Solde bancaire — Qonto</div>
        {loadingSoldeQonto ? (
          <div style={{ fontSize: 13, color: colors.inkFaint }}>Chargement...</div>
        ) : soldeQontoError ? (
          <div style={{ fontSize: 12, color: colors.danger }} title={soldeQontoError}>Indisponible — {soldeQontoError}</div>
        ) : (
          <div style={{ fontFamily: fonts.mono, fontSize: isMobile ? 34 : 44, fontWeight: 500, letterSpacing: '-0.01em', fontVariantNumeric: 'tabular-nums' }}>{fmt(soldeQonto / 100)}</div>
        )}
      </div>

      {/* Alertes */}
      {(stats.nbFfrsEnRetard > 0 || stats.nbDepEnRetard > 0) && (
        <div className="zone-liste" style={{ ...zone, marginTop: 16, padding: isMobile ? '0 16px' : '0 22px', borderLeft: '3px solid ' + colors.danger }}>
          {stats.nbFfrsEnRetard > 0 && (
            <div style={{ borderBottom: '1px solid ' + colors.line, padding: '14px 0', display: 'flex', gap: 14, alignItems: 'baseline', fontSize: 13 }}>
              <span style={{ ...marker(colors.danger), marginTop: 5 }} />
              <span>{stats.nbFfrsEnRetard} facture(s) fournisseur en retard <span style={{ color: colors.inkMuted }}>— voir « Factures frs. à payer » ci-dessous</span></span>
            </div>
          )}
          {stats.nbDepEnRetard > 0 && (
            <div style={{ borderBottom: '1px solid ' + colors.line, padding: '14px 0', display: 'flex', gap: 14, alignItems: 'baseline', fontSize: 13 }}>
              <span style={{ ...marker(colors.warning), marginTop: 5 }} />
              <span>{stats.nbDepEnRetard} dépense(s) générale(s) en retard <span style={{ color: colors.inkMuted }}>— voir « Dépenses à payer » ci-dessous</span></span>
            </div>
          )}
        </div>
      )}

      {/* Modale d'aperçu/édition avant envoi — voir src/lib/useRelance.js et
          components/ModalRelance.jsx (partagée avec Factures clients et
          l'onglet Factures cli d'un projet). L'email ne part jamais tant
          qu'on n'a pas validé son contenu ici. */}
      <ModalRelance {...relance} />

      {/* Relances à faire — factures clients en retard ; le bouton ouvre un
          aperçu/édition avant tout envoi (voir modale ci-dessus). */}
      {relances.length > 0 && (
        <div style={{ ...zone, marginTop: 24, borderTop: '3px solid ' + colors.danger }}>
          <div style={{ ...sectionTitle, marginBottom: 18, color: colors.danger }}>
            Relances à faire <span style={{ color: colors.inkFaint, fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>— {relances.length} facture(s) client en retard</span>
          </div>
          <div className="zone-liste" style={{ borderTop: '1px solid ' + colors.line }}>
            {relances.map(f => {
              const joursRetard = f.date_echeance ? Math.floor((new Date() - new Date(f.date_echeance)) / 86400000) : null
              return (
                <div key={f.id} style={{ borderLeft: '2px solid ' + colors.danger, paddingLeft: 14, marginLeft: -16, borderBottom: '1px solid ' + colors.line, padding: '13px 0 13px 14px', display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                  <div style={{ flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => navigate('/projets/' + f.projet_id, { state: { tab: 'factures_cli', focusId: f.id } })}>
                    <div style={{ fontWeight: 500, fontSize: 13.5 }}>{f.projets?.clients?.nom || 'Client inconnu'} · {f.numero}</div>
                    <div style={{ fontSize: 11.5, color: colors.danger, marginTop: 2 }}>
                      {f.projets?.nom ? f.projets.nom + ' · ' : ''}Échue depuis {joursRetard} jour(s) ({fmtDate(f.date_echeance)})
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div style={{ fontFamily: fonts.mono, fontSize: 13.5, fontVariantNumeric: 'tabular-nums', color: colors.danger }}>{fmt(f.montant_ht)}</div>
                    {f.projets?.clients?.email ? (
                      relance.envoiRelance[f.id] === 'envoye' ? (
                        <span style={{ fontSize: 11, color: colors.success, fontWeight: 500 }}>Envoyé</span>
                      ) : (
                        <a onClick={() => relance.ouvrirRelance(f, f.projets?.clients?.id)} style={{ ...quietLink, fontSize: 11 }}>Relancer</a>
                      )
                    ) : (
                      <span style={{ fontSize: 11, color: colors.inkFaint }} title="Aucun email renseigné pour ce client">pas d'email</span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Favoris — projets épinglés (étoile dans Projets.jsx), tous statuts
          confondus, pour y accéder directement plutôt que de les rechercher
          (demande de Louis, nov. 2026 — d'abord limité aux projets "En
          cours", élargi à tous les statuts suite à son retour : l'étoile
          doit toujours faire apparaître le projet ici, pas seulement à
          certains stades). Juste sous les Relances (même demande) : les
          deux sont des raccourcis "ce qui me concerne en priorité", avant
          le reste du tableau de bord. Badge coloré + initiales du client
          plutôt qu'un vrai logo, pour repérer le projet plus vite d'un
          coup d'œil sans avoir à gérer un fichier par client. */}
      {favoris.length > 0 && (
        <div style={{ ...zone, marginTop: 24, paddingBottom: isMobile ? 16 : 22 }}>
          <h2 style={{ ...sectionTitle, marginBottom: 18 }}>
            Favoris <span style={{ color: colors.inkFaint, fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>— projets épinglés</span>
          </h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            {favoris.map(p => {
              const nomClient = p.clients?.nom || 'Sans client'
              return (
                <div key={p.id} onClick={() => navigate('/projets/' + p.id)}
                  style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', border: '1px solid ' + colors.line, background: colors.bg, cursor: 'pointer', minWidth: 220, flex: isMobile ? '1 1 100%' : '0 1 auto' }}>
                  <div style={{ width: 36, height: 36, borderRadius: '50%', background: couleurAvatar(nomClient), color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 600, flexShrink: 0 }}>
                    {initiales(nomClient)}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.nom}</div>
                    <div style={{ fontSize: 11.5, color: colors.inkMuted, marginTop: 2, display: 'flex', alignItems: 'center', gap: 6, overflow: 'hidden' }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{nomClient}</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                        <span style={marker(statutProjetMarker[statutAffiche(p)])} />{statutAffiche(p)}
                      </span>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Commandes en attente, factures frs./cli., dépenses — la "Vue
          globale des projets" (filtres par statut, prévu/engagé) et
          "Projets actifs" ont été retirés de ce tableau de bord, remplacés
          respectivement par le bouton "Vue globale" de l'onglet Projets
          (voir Projets.jsx) et par le hub Financier (qui regroupe déjà
          tout le suivi financier). */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: isMobile ? 16 : 24, marginTop: 24, alignItems: 'start' }}>

        {/* Commandes en attente */}
        <div style={zone}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, marginBottom: 16 }}>
            <h2 style={sectionTitle}>Commandes en attente</h2>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 14 }}>
              <span style={{ fontSize: 12, color: colors.inkFaint }}>{fmt(stats.totalCommandes)} total</span>
              <a onClick={() => navigate('/commandes-fournisseurs', { state: { statuts: ['Brouillon'] } })} style={quietLink}>Voir tout</a>
            </div>
          </div>
          <div className="zone-liste" style={{ borderTop: '1px solid ' + colors.line }}>
            {cmdEnAttente.length === 0 ? (
              <div style={{ padding: '20px 0', color: colors.inkFaint, fontSize: 13, borderBottom: '1px solid ' + colors.line }}>Aucune commande en attente</div>
            ) : cmdEnAttente.map(c => (
              <div key={c.id} onClick={() => navigate('/projets/' + c.projet_id, { state: { tab: 'commandes', focusId: c.id } })}
                style={{ padding: '13px 0', borderBottom: '1px solid ' + colors.line, display: 'flex', alignItems: 'flex-start', gap: 12, cursor: 'pointer' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 500, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.fournisseurs?.nom || '—'}</div>
                  <div style={{ fontSize: 11.5, color: colors.inkMuted, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.projets?.nom} · {c.numero}</div>
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <div style={{ fontFamily: fonts.mono, fontSize: 13.5, fontVariantNumeric: 'tabular-nums' }}>{fmt(c.montant_ht)}</div>
                  <div style={{ fontSize: 10.5, color: colors.inkFaint, marginTop: 3 }}>{c.statut}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Factures frs à payer */}
        <div style={zone}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 16 }}>
            <h2 style={sectionTitle}>Factures frs. à payer</h2>
            <span style={{ fontSize: 12, color: colors.warning }}>{fmt(stats.totalFfrsAPayer)}</span>
          </div>
          <div className="zone-liste" style={{ borderTop: '1px solid ' + colors.line }}>
            {facturesFrsAPayer.length === 0 ? (
              <div style={{ padding: '20px 0', color: colors.inkFaint, fontSize: 13, borderBottom: '1px solid ' + colors.line }}>Aucune facture à payer</div>
            ) : (
              <>
                {facturesFrsAPayer.map(f => {
                  const enRetard = !estAvoir(f) && f.date_echeance && new Date(f.date_echeance) < new Date()
                  return (
                    <div key={f.id} onClick={() => navigate('/projets/' + f.projet_id, { state: { tab: 'factures_frs', focusId: f.id } })}
                      style={{ padding: '12px 0', borderBottom: '1px solid ' + colors.line, display: 'flex', alignItems: 'flex-start', gap: 12, cursor: 'pointer', borderLeft: enRetard ? '2px solid ' + colors.danger : 'none', paddingLeft: enRetard ? 12 : 0, marginLeft: enRetard ? -14 : 0 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 500, fontSize: 13 }}>{f.fournisseurs?.nom || '—'}</div>
                        <div style={{ fontSize: 11, color: enRetard ? colors.danger : colors.inkMuted, marginTop: 2 }}>
                          {estAvoir(f) ? 'Avoir ' + (f.numero || '') + ' à imputer sur une facture' : (enRetard ? 'En retard · ' : '') + 'Échéance : ' + fmtDate(f.date_echeance)}
                        </div>
                      </div>
                      <div style={{ fontFamily: fonts.mono, fontSize: 13, fontVariantNumeric: 'tabular-nums', color: enRetard ? colors.danger : colors.warning, flexShrink: 0 }}>{fmt(f.montant_ht)}</div>
                    </div>
                  )
                })}
                <VoirTout count={facturesFrsAPayer.length} onClick={() => navigate('/factures-fournisseurs', { state: { statuts: ['À payer'] } })} />
              </>
            )}
          </div>
        </div>

        {/* Factures clients à encaisser */}
        <div style={zone}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 16 }}>
            <h2 style={sectionTitle}>Factures cli. à encaisser</h2>
            <span style={{ fontSize: 12, color: colors.success }}>{fmt(stats.totalFcliAEncaisser)}</span>
          </div>
          <div className="zone-liste" style={{ borderTop: '1px solid ' + colors.line }}>
            {facturesCliAEncaisser.length === 0 ? (
              <div style={{ padding: '20px 0', color: colors.inkFaint, fontSize: 13, borderBottom: '1px solid ' + colors.line }}>Aucune facture en attente</div>
            ) : (
              <>
                {facturesCliAEncaisser.map(f => {
                  const enRetard = f.statut === 'Envoyée' && f.date_echeance && new Date(f.date_echeance) < new Date()
                  return (
                    <div key={f.id} onClick={() => navigate('/projets/' + f.projet_id, { state: { tab: 'factures_cli', focusId: f.id } })}
                      style={{ padding: '12px 0', borderBottom: '1px solid ' + colors.line, display: 'flex', alignItems: 'flex-start', gap: 12, cursor: 'pointer', borderLeft: enRetard ? '2px solid ' + colors.danger : 'none', paddingLeft: enRetard ? 12 : 0, marginLeft: enRetard ? -14 : 0 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 500, fontSize: 13 }}>{f.projets?.nom || '—'}</div>
                        <div style={{ fontSize: 11, color: enRetard ? colors.danger : colors.inkMuted, marginTop: 2 }}>
                          {f.numero} · {enRetard ? 'En retard · ' : ''}{f.statut === 'À envoyer' ? 'À envoyer' : 'Échéance : ' + fmtDate(f.date_echeance)}{f.recu > 0 ? ' · reste ' + fmt(f.reste) + ' TTC' : ''}
                        </div>
                      </div>
                      <div style={{ fontFamily: fonts.mono, fontSize: 13, fontVariantNumeric: 'tabular-nums', color: enRetard ? colors.danger : colors.success, flexShrink: 0 }}>{fmt(f.montant_ht)}</div>
                    </div>
                  )
                })}
                <VoirTout count={facturesCliAEncaisser.length} onClick={() => navigate('/factures-clients', { state: { statuts: ['À envoyer', 'Envoyée'] } })} />
              </>
            )}
          </div>
        </div>

        {/* Dépenses générales à payer */}
        <div style={zone}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 16 }}>
            <h2 style={sectionTitle}>Dépenses à payer</h2>
            <span style={{ fontSize: 12, color: colors.warning }}>{fmt(stats.totalDepensesAPayer)}</span>
          </div>
          <div className="zone-liste" style={{ borderTop: '1px solid ' + colors.line }}>
            {depensesAPayer.length === 0 ? (
              <div style={{ padding: '20px 0', color: colors.inkFaint, fontSize: 13, borderBottom: '1px solid ' + colors.line }}>Aucune dépense à payer</div>
            ) : (
              <>
                {depensesAPayer.map(d => {
                  const enRetard = d.date_echeance && new Date(d.date_echeance) < new Date()
                  // L'onglet "Dépenses" de Financier a été retiré (voir
                  // Financier.jsx) — ce widget reste affiché ici, mais
                  // renvoie désormais vers Rapprochement plutôt que vers un
                  // onglet qui n'existe plus.
                  return (
                    <div key={d.id} onClick={() => navigate('/financier/rapprochement')}
                      style={{ padding: '12px 0', borderBottom: '1px solid ' + colors.line, display: 'flex', alignItems: 'flex-start', gap: 12, cursor: 'pointer', borderLeft: enRetard ? '2px solid ' + colors.danger : 'none', paddingLeft: enRetard ? 12 : 0, marginLeft: enRetard ? -14 : 0 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 500, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.libelle}</div>
                        <div style={{ fontSize: 11, color: enRetard ? colors.danger : colors.inkMuted, marginTop: 2 }}>
                          {enRetard ? 'En retard · ' : ''}{d.categorie}{d.date_echeance ? ' · Échéance : ' + fmtDate(d.date_echeance) : ''}
                        </div>
                      </div>
                      <div style={{ fontFamily: fonts.mono, fontSize: 13, fontVariantNumeric: 'tabular-nums', color: enRetard ? colors.danger : colors.warning, flexShrink: 0 }}>{fmt(d.montant_ht)}</div>
                    </div>
                  )
                })}
                <VoirTout count={depensesAPayer.length} onClick={() => navigate('/recherche', { state: { types: ['depenses'], statuts: ['À payer'] } })} />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// Lien "Voir tout (N)" affiché au pied d'une liste du Dashboard quand elle
// contient plus d'éléments que ce qui tient sans défiler — renvoie vers la
// page dédiée (ou Recherche avancée pour les dépenses), préfiltrée sur le
// même statut que la liste, pour une vue complète et filtrable.
function VoirTout({ count, onClick }) {
  if (count <= 5) return null
  return (
    <div style={{ padding: '12px 0 0' }}>
      <a onClick={onClick} style={{ ...quietLink, fontSize: 12 }}>Voir tout ({count})</a>
    </div>
  )
}
