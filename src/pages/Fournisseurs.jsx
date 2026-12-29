import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useLocation } from 'react-router-dom'
import { fmtEUR as fmt } from '../lib/calculs'
import { useIsMobile } from '../lib/useIsMobile'
import { useTri, appliquerTri } from '../lib/useTri'
import { ThTri } from '../components/ThTri'
import { ConditionsPaiement } from '../components/ConditionsPaiement'
import { ContactsMultiples } from '../components/ContactsMultiples'
import { colors, fonts, eyebrow, sectionTitle, quietLink, marker } from '../lib/theme'
import { ibanValide, normaliserIban, formaterIban } from '../lib/virements'

const METIERS = ['Électricité', 'Plomberie', 'CVC', 'Menuiserie', 'Cloisons', 'Sols', 'Peinture', 'Serrurerie', 'Informatique', 'Autre']

// Suggestions de types de contact (voir fournisseur_contacts_migration.sql)
// — le champ reste du texte libre en base, ces valeurs ne sont qu'une
// <datalist> pour accélérer la saisie des cas courants (gérée par
// ContactsMultiples, partagé avec Clients.jsx).
const TYPES_CONTACT_SUGGERES = ['Facturation', 'Commercial', 'Livraison', 'Personnel', 'Général', 'Technique', 'Direction']

// Couleur de statut commande, cohérente avec le reste de l'app (voir
// statutProjetMarker dans theme.js pour l'équivalent projets).
const STATUT_COMMANDE_MARKER = { 'Validée': colors.success, 'Annulée': colors.danger, 'Brouillon': colors.inkFaint }

// Tri par clic sur les en-têtes de colonne — voir lib/useTri.js.
const COLONNES_TRI_FOURNISSEURS = {
  nom: f => f.nom || '',
  contact: f => f.contact || '',
  email: f => f.email || '',
  telephone: f => f.telephone || '',
  metier: f => f.metier || '',
}
const COLONNES_TRI_COMMANDES = {
  projet: c => c.projets?.nom || '',
  numero: c => c.numero || '',
  description: c => c.description || '',
  date: c => c.date_commande || null,
  montant: c => c.montant_ht || 0,
  statut: c => c.statut || '',
}

const inputUnderline = {
  width: '100%', padding: '8px 2px', background: 'transparent', border: 'none',
  borderBottom: '1px solid ' + colors.line, fontSize: 13, boxSizing: 'border-box',
  fontFamily: fonts.display, color: colors.ink,
}
const fieldLabel = { display: 'block', fontSize: 11, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 6 }
const btnPrimary = { background: colors.ink, color: colors.surface, border: 'none', padding: '10px 20px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }
const btnGhost = { background: 'none', color: colors.inkMuted, border: '1px solid ' + colors.line, padding: '10px 18px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }

export default function Fournisseurs() {
  const isMobile = useIsMobile()
  const location = useLocation()
  const [fournisseurs, setFournisseurs] = useState([])
  const [loading, setLoading] = useState(true)
  // Pré-rempli quand on arrive depuis la recherche globale (Layout.jsx).
  const [search, setSearch] = useState(location.state?.q || '')
  const [filtreMetier, setFiltreMetier] = useState('Tous')
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState(null) // id du fournisseur en cours de modification, null = création
  const [fournisseurOuvert, setFournisseurOuvert] = useState(null)
  const [commandes, setCommandes] = useState([])
  const [form, setForm] = useState({ nom: '', contact: '', email: '', telephone: '', metier: '', rue: '', code_postal: '', ville: '', pays: 'FR', delai_paiement_jours: 30, delai_paiement_fin_mois: false, autoliquidation: false })
  const [error, setError] = useState('')
  const [savingFournisseur, setSavingFournisseur] = useState(false) // garde-fou anti double-clic
  // true = le champ Métier est en saisie libre (nouveau métier hors liste),
  // false = choix dans la liste déroulante existante.
  const [metierLibre, setMetierLibre] = useState(false)
  const { cle: triCle, sens: triSens, trierPar } = useTri()
  const { cle: triCmdCle, sens: triCmdSens, trierPar: trierParCmd } = useTri('date', 'desc')
  // "Grouper par" sur la liste des fournisseurs — même principe que dans
  // ProjetDetail.jsx (Commandes/Factures) : '' = pas de regroupement,
  // sinon 'metier'. Groupé par Métier par défaut (demande de Louis que ce
  // genre de vue soit regroupée par défaut, pas juste disponible en option).
  const [groupeFournisseur, setGroupeFournisseur] = useState('metier')
  const [groupesFournisseurReduits, setGroupesFournisseurReduits] = useState({})

  const FORM_VIDE = { nom: '', contact: '', email: '', telephone: '', metier: '', rue: '', code_postal: '', ville: '', pays: 'FR', delai_paiement_jours: 30, delai_paiement_fin_mois: false, autoliquidation: false }

  useEffect(() => { fetchFournisseurs() }, [])

  async function fetchFournisseurs() {
    setLoading(true)
    const { data } = await supabase.from('fournisseurs').select('*').is('deleted_at', null).order('nom')
    setFournisseurs(data || [])
    setLoading(false)
  }

  async function ouvrirFournisseur(f) {
    const { data } = await supabase
      .from('commandes')
      .select('*, projets(nom)')
      .eq('fournisseur_id', f.id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
    setCommandes(data || [])
    setFournisseurOuvert(f)
  }

  async function sauvegarderFournisseur() {
    if (savingFournisseur) return
    setError('')
    if (!form.nom.trim()) { setError('Le nom est obligatoire.'); return }
    if (form.iban && !ibanValide(form.iban)) { setError('IBAN invalide : vérifie la saisie.'); return }
    const payload = { ...form, ...('iban' in form ? { iban: normaliserIban(form.iban) || null } : {}) }
    setSavingFournisseur(true)
    if (editingId) {
      const { data, error } = await supabase.from('fournisseurs').update(payload).eq('id', editingId).select().single()
      if (error) { setError('Erreur : ' + error.message); setSavingFournisseur(false); return }
      setShowForm(false); setEditingId(null); setForm(FORM_VIDE)
      setFournisseurOuvert(data) // rafraîchit la vue détail sans repasser par la liste
      fetchFournisseurs()
    } else {
      const { error } = await supabase.from('fournisseurs').insert([payload])
      if (error) { setError('Erreur : ' + error.message); setSavingFournisseur(false); return }
      setShowForm(false)
      setForm(FORM_VIDE)
      fetchFournisseurs()
    }
    setSavingFournisseur(false)
  }

  function ouvrirEdition(f) {
    setForm({ nom: f.nom || '', contact: f.contact || '', email: f.email || '', telephone: f.telephone || '', metier: f.metier || '', rue: f.rue || '', code_postal: f.code_postal || '', ville: f.ville || '', pays: f.pays || 'FR', delai_paiement_jours: f.delai_paiement_jours ?? 30, delai_paiement_fin_mois: f.delai_paiement_fin_mois ?? false, autoliquidation: f.autoliquidation ?? false, ...('iban' in f ? { iban: formaterIban(f.iban) } : {}) })
    setEditingId(f.id)
    setError('')
    // Si son métier actuel n'est pas dans la liste connue, on ouvre directement en saisie libre.
    setMetierLibre(!!f.metier && !metiersConnus.includes(f.metier))
    setShowForm(true)
  }

  async function supprimerFournisseur(id) {
    if (!confirm('Déplacer ce fournisseur vers la corbeille ? Tu pourras le restaurer depuis la Corbeille pendant 30 jours.')) return
    // Suppression douce (deleted_at) au lieu d'un DELETE définitif — voir
    // sql/06_corbeille_soft_delete.sql et la page Corbeille.
    const { error } = await supabase.from('fournisseurs').update({ deleted_at: new Date().toISOString() }).eq('id', id)
    if (error) { alert('Erreur lors de la suppression : ' + error.message); return }
    setFournisseurOuvert(null)
    fetchFournisseurs()
  }

  // Colonne ajoutée par sql/virement_groupe_migration.sql : champ masqué
  // tant qu'elle n'existe pas.
  const ibanDisponible = fournisseurs.some(f => 'iban' in f)

  // Union de la liste de base et des métiers déjà utilisés (permet de proposer
  // dans le menu déroulant les métiers ajoutés en saisie libre par le passé).
  const metiersConnus = [...new Set([...METIERS, ...fournisseurs.map(f => f.metier).filter(Boolean)])].sort((a, b) => a.localeCompare(b, 'fr'))
  const metiersDispos = ['Tous', ...new Set(fournisseurs.map(f => f.metier).filter(Boolean))]
  const filtered = fournisseurs.filter(f => {
    const matchSearch = f.nom?.toLowerCase().includes(search.toLowerCase()) ||
      f.metier?.toLowerCase().includes(search.toLowerCase()) ||
      f.contact?.toLowerCase().includes(search.toLowerCase())
    return matchSearch && (filtreMetier === 'Tous' || f.metier === filtreMetier)
  })
  const filteredTries = appliquerTri(filtered, triCle, triSens, COLONNES_TRI_FOURNISSEURS)
  // Regroupement par Métier — le tri (ThTri/useTri ci-dessus) s'applique
  // avant le regroupement, donc l'ordre à l'intérieur de chaque groupe
  // suit déjà la colonne triée (tri à deux niveaux : groupe puis colonne).
  const groupesFournisseurTries = !groupeFournisseur ? null : (() => {
    const groupes = new Map()
    filteredTries.forEach(f => {
      const label = f.metier || 'Sans métier'
      if (!groupes.has(label)) groupes.set(label, [])
      groupes.get(label).push(f)
    })
    return Array.from(groupes.entries()).sort((a, b) => a[0].localeCompare(b[0], 'fr'))
  })()

  const totalCommandes = commandes.reduce((s, c) => s + (c.montant_ht || 0), 0)
  const commandesTriees = appliquerTri(commandes, triCmdCle, triCmdSens, COLONNES_TRI_COMMANDES)

  // Modale de création/modification — partagée entre la vue liste et la vue
  // détail (toutes deux peuvent l'ouvrir : "+ Nouveau fournisseur" côté
  // liste, "Modifier" côté détail). Un simple élément JSX (pas un
  // composant déclaré dans le rendu) pour éviter que React ne le
  // recrée/réinitialise à chaque re-rendu (react-hooks/static-components).
  const modalFournisseur = showForm && (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(23,24,26,0.4)', zIndex: 100, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center' }}>
      <div style={{ background: colors.surface, padding: isMobile ? 22 : 32, width: isMobile ? '100%' : 480, maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', boxSizing: 'border-box', border: '1px solid ' + colors.line }}>
        <h3 style={{ margin: '0 0 22px', fontSize: 17, fontWeight: 700 }}>{editingId ? 'Modifier le fournisseur' : 'Nouveau fournisseur'}</h3>
        {error && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 16, fontSize: 13 }}>{error}</div>}

        <div style={{ marginBottom: 16 }}>
          <label style={fieldLabel}>Nom *</label>
          <input value={form.nom} onChange={e => setForm(p => ({ ...p, nom: e.target.value }))} style={inputUnderline} />
        </div>

        {/* Métier — identité du fournisseur au même titre que le nom, donc
            remonté ici plutôt qu'après paiement/TVA (voir demande de Louis). */}
        <div style={{ marginBottom: 16 }}>
          <label style={fieldLabel}>Métier</label>
          {metierLibre ? (
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end' }}>
              <input value={form.metier} onChange={e => setForm(p => ({ ...p, metier: e.target.value }))} placeholder="Nouveau métier..." autoFocus
                style={{ ...inputUnderline, flex: 1 }} />
              <button type="button" onClick={() => { setMetierLibre(false); setForm(p => ({ ...p, metier: '' })) }} style={{ ...quietLink, whiteSpace: 'nowrap' }}>
                Liste
              </button>
            </div>
          ) : (
            <select value={form.metier} onChange={e => {
              if (e.target.value === '__NOUVEAU__') { setMetierLibre(true); setForm(p => ({ ...p, metier: '' })) }
              else setForm(p => ({ ...p, metier: e.target.value }))
            }} style={{ ...inputUnderline, cursor: 'pointer' }}>
              <option value=''>— Sélectionner —</option>
              {metiersConnus.map(m => <option key={m}>{m}</option>)}
              <option value='__NOUVEAU__'>+ Ajouter un nouveau métier...</option>
            </select>
          )}
        </div>

        {[['contact', 'Contact'], ['email', 'Email'], ['telephone', 'Téléphone']].map(([key, label]) => (
          <div key={key} style={{ marginBottom: 16 }}>
            <label style={fieldLabel}>{label}</label>
            <input value={form[key]} onChange={e => setForm(p => ({ ...p, [key]: e.target.value }))}
              style={inputUnderline} />
          </div>
        ))}

        {/* Adresse — un seul intitulé de section au lieu de répéter "(pour
            Pennylane)" sur chacun des 4 champs (retour de Louis : pas
            logique). Code postal + ville sur la même ligne, comme une
            adresse classique. */}
        <div style={{ marginBottom: 20 }}>
          <label style={fieldLabel}>Adresse</label>
          <input value={form.rue} onChange={e => setForm(p => ({ ...p, rue: e.target.value }))} placeholder="Rue"
            style={{ ...inputUnderline, marginBottom: 12 }} />
          <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
            <input value={form.code_postal} onChange={e => setForm(p => ({ ...p, code_postal: e.target.value }))} placeholder="Code postal"
              style={{ ...inputUnderline, width: 110 }} />
            <input value={form.ville} onChange={e => setForm(p => ({ ...p, ville: e.target.value }))} placeholder="Ville"
              style={{ ...inputUnderline, flex: 1 }} />
          </div>
          <input value={form.pays} onChange={e => setForm(p => ({ ...p, pays: e.target.value }))} placeholder="Pays (code, ex: FR)"
            style={{ ...inputUnderline, width: 110 }} />
        </div>

        {ibanDisponible && (
          <div style={{ marginBottom: 20 }}>
            <label style={fieldLabel}>IBAN (virement groupé Qonto)</label>
            <input value={form.iban || ''} onChange={e => setForm(p => ({ ...p, iban: e.target.value }))} placeholder="FR76 ..." style={{ ...inputUnderline, fontFamily: fonts.mono }} />
          </div>
        )}
        <ConditionsPaiement jours={form.delai_paiement_jours} finMois={form.delai_paiement_fin_mois}
          onChange={(j, f) => setForm(p => ({ ...p, delai_paiement_jours: j, delai_paiement_fin_mois: f }))} />
        <div style={{ marginBottom: 22 }}>
          <label style={fieldLabel}>TVA sur les commandes</label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: colors.inkMuted, cursor: 'pointer' }}>
            <input type="checkbox" checked={!!form.autoliquidation} onChange={e => setForm(p => ({ ...p, autoliquidation: e.target.checked }))} />
            Autoliquidation par défaut (sous-traitance BTP, article 283 du CGI)
          </label>
          <div style={{ fontSize: 11, color: colors.inkFaint, marginTop: 4 }}>
            Pré-sélectionne automatiquement ce régime de TVA à chaque nouvelle commande pour ce fournisseur.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button onClick={() => { setShowForm(false); setEditingId(null); setError(''); setForm(FORM_VIDE); setMetierLibre(false) }} style={btnGhost}>Annuler</button>
          <button onClick={sauvegarderFournisseur} disabled={savingFournisseur}
            style={{ ...btnPrimary, cursor: savingFournisseur ? 'default' : 'pointer', opacity: savingFournisseur ? 0.6 : 1 }}>{savingFournisseur ? 'Enregistrement...' : (editingId ? 'Enregistrer' : 'Créer')}</button>
        </div>
      </div>
    </div>
  )

  // ── Vue détail fournisseur ────────────────────────────────────
  if (fournisseurOuvert) {
    return (
      <div style={{ padding: isMobile ? '28px 18px 60px' : '48px 40px 80px', fontFamily: fonts.display, color: colors.ink, maxWidth: 1180, margin: '0 auto' }}>
        {modalFournisseur}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 16, marginBottom: 40 }}>
          <button onClick={() => setFournisseurOuvert(null)} style={{ ...quietLink, marginBottom: 4 }}>← Fournisseurs</button>
          <div style={{ flex: 1, minWidth: 160 }}>
            <p style={eyebrow}>{fournisseurOuvert.metier || 'Fournisseur'}</p>
            <h1 style={{ margin: '10px 0 0', fontSize: isMobile ? 24 : 30, fontWeight: 700, letterSpacing: '-0.015em' }}>{fournisseurOuvert.nom}</h1>
          </div>
          <div style={{ display: 'flex', gap: 18 }}>
            <button onClick={() => ouvrirEdition(fournisseurOuvert)} style={quietLink}>Modifier</button>
            <button onClick={() => supprimerFournisseur(fournisseurOuvert.id)} style={quietLink}>Supprimer</button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: isMobile ? 36 : 48, marginBottom: 48 }}>
          {/* Infos contact */}
          <div>
            <h2 style={sectionTitle}>Contact</h2>
            <div style={{ borderTop: '1px solid ' + colors.line, marginTop: 12 }}>
              {[
                ['Contact', fournisseurOuvert.contact],
                ['Email', fournisseurOuvert.email],
                ['Téléphone', fournisseurOuvert.telephone],
                ['Métier', fournisseurOuvert.metier],
                ['Rue', fournisseurOuvert.rue],
                ['Code postal', fournisseurOuvert.code_postal],
                ['Ville', fournisseurOuvert.ville],
                ['IBAN', formaterIban(fournisseurOuvert.iban)],
              ].map(([label, val]) => val ? (
                <div key={label} style={{ borderBottom: '1px solid ' + colors.line, padding: '10px 0', display: 'flex', gap: 16, alignItems: 'baseline' }}>
                  <span style={{ fontSize: 12, color: colors.inkMuted, minWidth: 100 }}>{label}</span>
                  <span style={{ fontSize: 13, color: colors.ink, fontWeight: 500 }}>{val}</span>
                </div>
              ) : null)}
              <div style={{ borderBottom: '1px solid ' + colors.line, padding: '10px 0', display: 'flex', gap: 16, alignItems: 'baseline' }}>
                <span style={{ fontSize: 12, color: colors.inkMuted, minWidth: 100 }}>Conditions</span>
                <span style={{ fontSize: 13, color: colors.ink, fontWeight: 500 }}>
                  {(fournisseurOuvert.delai_paiement_jours ?? 30) === 0 ? 'Comptant' : (fournisseurOuvert.delai_paiement_jours ?? 30) + ' jours' + (fournisseurOuvert.delai_paiement_fin_mois ? ' fin de mois' : '')}
                </span>
              </div>
              <div style={{ borderBottom: '1px solid ' + colors.line, padding: '10px 0', display: 'flex', gap: 16, alignItems: 'baseline' }}>
                <span style={{ fontSize: 12, color: colors.inkMuted, minWidth: 100 }}>TVA</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: colors.ink, fontWeight: 500 }}>
                  <span style={marker(fournisseurOuvert.autoliquidation ? colors.warning : colors.inkFaint)} />
                  {fournisseurOuvert.autoliquidation ? 'Autoliquidation par défaut' : 'Normale par défaut'}
                </span>
              </div>
            </div>
          </div>

          {/* Stats */}
          <div>
            <h2 style={sectionTitle}>Statistiques</h2>
            <div style={{ borderTop: '1px solid ' + colors.line, marginTop: 12 }}>
              {[
                ['Commandes', commandes.length],
                ['Total commandé', fmt(totalCommandes)],
              ].map(([label, val]) => (
                <div key={label} style={{ borderBottom: '1px solid ' + colors.line, padding: '10px 0', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <span style={{ fontSize: 13, color: colors.inkMuted }}>{label}</span>
                  <span style={{ fontFamily: fonts.mono, fontSize: 15, fontVariantNumeric: 'tabular-nums' }}>{val}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Contacts multiples (facturation, commercial, livraison...) */}
        <div style={{ marginBottom: 48 }}>
          <ContactsMultiples table="fournisseur_contacts" ownerIdColumn="fournisseur_id" ownerId={fournisseurOuvert.id} typesSuggeres={TYPES_CONTACT_SUGGERES} />
        </div>

        {/* Historique commandes */}
        <div>
          <h2 style={sectionTitle}>Commandes liées</h2>
          {commandes.length === 0 ? (
            <div style={{ padding: '30px 0', textAlign: 'center', color: colors.inkFaint, fontSize: 13, borderTop: '1px solid ' + colors.line, marginTop: 12 }}>
              Aucune commande pour ce fournisseur
            </div>
          ) : (
            <div style={{ overflowX: 'auto', marginTop: 12 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: isMobile ? 560 : 'auto' }}>
                <thead>
                  <tr>
                    <ThTri col="projet" label="Projet" triActuel={{ cle: triCmdCle, sens: triCmdSens }} onClick={trierParCmd} />
                    <ThTri col="numero" label="N°" triActuel={{ cle: triCmdCle, sens: triCmdSens }} onClick={trierParCmd} />
                    <ThTri col="description" label="Description" triActuel={{ cle: triCmdCle, sens: triCmdSens }} onClick={trierParCmd} />
                    <ThTri col="date" label="Date" triActuel={{ cle: triCmdCle, sens: triCmdSens }} onClick={trierParCmd} />
                    <ThTri col="montant" label="Montant HT" triActuel={{ cle: triCmdCle, sens: triCmdSens }} onClick={trierParCmd} align="right" />
                    <ThTri col="statut" label="Statut" triActuel={{ cle: triCmdCle, sens: triCmdSens }} onClick={trierParCmd} />
                  </tr>
                </thead>
                <tbody>
                  {commandesTriees.map(c => (
                    <tr key={c.id} style={{ borderBottom: '1px solid ' + colors.line }}>
                      <td style={{ padding: '11px 14px 11px 0', fontWeight: 500 }}>{c.projets?.nom || '—'}</td>
                      <td style={{ padding: '11px 14px', color: colors.inkFaint, fontSize: 12 }}>{c.numero || '—'}</td>
                      <td style={{ padding: '11px 14px', color: colors.inkMuted }}>{c.description}</td>
                      <td style={{ padding: '11px 14px', color: colors.inkMuted }}>{c.date_commande ? new Date(c.date_commande).toLocaleDateString('fr-FR') : '—'}</td>
                      <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{fmt(c.montant_ht)}</td>
                      <td style={{ padding: '11px 0 11px 14px' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: colors.inkMuted }}>
                          <span style={marker(STATUT_COMMANDE_MARKER[c.statut] || colors.inkFaint)} />{c.statut}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    )
  }

  // ── Liste fournisseurs ────────────────────────────────────────
  return (
    <div style={{ padding: isMobile ? '28px 18px 60px' : '48px 40px 80px', fontFamily: fonts.display, color: colors.ink, maxWidth: 1180, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 40, gap: 14, flexWrap: 'wrap' }}>
        <div>
          <p style={eyebrow}>Partenaires Particuliers</p>
          <h1 style={{ margin: '14px 0 0', fontSize: isMobile ? 26 : 34, fontWeight: 700, letterSpacing: '-0.015em' }}>Fournisseurs</h1>
        </div>
        <button onClick={() => { setForm(FORM_VIDE); setEditingId(null); setMetierLibre(false); setShowForm(true); setError('') }} style={btnPrimary}>
          + Nouveau fournisseur
        </button>
      </div>

      {/* Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr 1fr' : 'repeat(3, 1fr)', gap: 24, marginBottom: 32, paddingBottom: 24, borderBottom: '1px solid ' + colors.line }}>
        {[
          { label: 'Total fournisseurs', value: fournisseurs.length },
          { label: 'Métiers', value: metiersDispos.length - 1 },
          { label: 'Ce mois', value: fournisseurs.filter(f => new Date(f.created_at) > new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)).length },
        ].map(k => (
          <div key={k.label}>
            <div style={eyebrow}>{k.label}</div>
            <div style={{ fontFamily: fonts.mono, fontSize: 26, fontWeight: 500, marginTop: 8, fontVariantNumeric: 'tabular-nums' }}>{k.value}</div>
          </div>
        ))}
      </div>

      {/* Filtres */}
      <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: 24, marginBottom: 14 }}>
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Rechercher..."
          style={{ ...inputUnderline, flex: 2 }} />
        <select value={filtreMetier} onChange={e => setFiltreMetier(e.target.value)}
          style={{ ...inputUnderline, flex: 1, cursor: 'pointer' }}>
          {metiersDispos.map(m => <option key={m}>{m}</option>)}
        </select>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 18 }}>
        <label style={{ fontSize: 11, color: colors.inkMuted, display: 'flex', alignItems: 'center', gap: 8 }}>
          Grouper par
          <select value={groupeFournisseur} onChange={e => setGroupeFournisseur(e.target.value)}
            style={{ ...inputUnderline, cursor: 'pointer', fontSize: 12, paddingTop: 2, paddingBottom: 2 }}>
            <option value="">Aucun</option>
            <option value="metier">Métier</option>
          </select>
        </label>
      </div>

      {/* Modal nouveau fournisseur */}
      {modalFournisseur}

      {/* Liste */}
      {loading ? <div style={{ textAlign: 'center', padding: 60, color: colors.inkFaint, fontSize: 13 }}>Chargement...</div>
        : filteredTries.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '60px 20px', color: colors.inkFaint, borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: colors.ink }}>Aucun fournisseur</div>
          </div>
        ) : isMobile ? (
          // Lignes empilées plutôt qu'un tableau large — un tableau à 5
          // colonnes ne rentre pas sur un écran de téléphone, alors que
          // c'est justement le cas d'usage principal ici (retrouver le
          // téléphone d'un fournisseur depuis le chantier).
          (() => {
            const renderCarteFournisseur = f => (
              <div key={f.id} onClick={() => ouvrirFournisseur(f)}
                style={{ borderTop: '1px solid ' + colors.line, padding: '14px 0', cursor: 'pointer' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 4 }}>
                  <span style={{ fontWeight: 600, fontSize: 14 }}>{f.nom}</span>
                  {f.metier && <span style={{ fontSize: 11, color: colors.inkFaint, flexShrink: 0 }}>{f.metier}</span>}
                </div>
                <div style={{ fontSize: 12, color: colors.inkMuted }}>
                  {[f.contact, f.email, f.telephone].filter(Boolean).join(' · ') || '—'}
                </div>
              </div>
            )
            if (!groupesFournisseurTries) return <div>{filteredTries.map(renderCarteFournisseur)}</div>
            return (
              <div>
                {groupesFournisseurTries.map(([label, items]) => {
                  const reduit = !!groupesFournisseurReduits[label]
                  return (
                    <div key={label}>
                      <div onClick={() => setGroupesFournisseurReduits(p => ({ ...p, [label]: !p[label] }))}
                        style={{ background: colors.bg, borderTop: '1px solid ' + colors.line, padding: '10px 0', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 12, color: colors.inkFaint, transition: 'transform 0.2s', display: 'inline-block', transform: reduit ? 'rotate(-90deg)' : 'rotate(0deg)' }}>▼</span>
                        <span style={{ fontWeight: 600, fontSize: 12 }}>{label}</span>
                        <span style={{ fontSize: 11, color: colors.inkFaint }}>({items.length})</span>
                      </div>
                      {!reduit && items.map(renderCarteFournisseur)}
                    </div>
                  )
                })}
              </div>
            )
          })()
        ) : (
          (() => {
            const renderLigneFournisseur = f => (
              <tr key={f.id} onClick={() => ouvrirFournisseur(f)} style={{ borderBottom: '1px solid ' + colors.line, cursor: 'pointer' }}>
                <td style={{ padding: '12px 14px 12px 0', fontWeight: 600 }}>{f.nom}</td>
                <td style={{ padding: '12px 14px', color: colors.inkMuted }}>{f.contact || '—'}</td>
                <td style={{ padding: '12px 14px', color: colors.inkMuted }}>{f.email || '—'}</td>
                <td style={{ padding: '12px 14px', color: colors.inkMuted }}>{f.telephone || '—'}</td>
                <td style={{ padding: '12px 0 12px 14px', color: colors.inkMuted }}>{f.metier || '—'}</td>
              </tr>
            )
            return (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr>
                    <ThTri col="nom" label="Nom" triActuel={{ cle: triCle, sens: triSens }} onClick={trierPar} />
                    <ThTri col="contact" label="Contact" triActuel={{ cle: triCle, sens: triSens }} onClick={trierPar} />
                    <ThTri col="email" label="Email" triActuel={{ cle: triCle, sens: triSens }} onClick={trierPar} />
                    <ThTri col="telephone" label="Téléphone" triActuel={{ cle: triCle, sens: triSens }} onClick={trierPar} />
                    <ThTri col="metier" label="Métier" triActuel={{ cle: triCle, sens: triSens }} onClick={trierPar} />
                  </tr>
                </thead>
                <tbody>
                  {!groupesFournisseurTries ? filteredTries.map(renderLigneFournisseur) : groupesFournisseurTries.flatMap(([label, items]) => {
                    const reduit = !!groupesFournisseurReduits[label]
                    return [
                      <tr key={'grp-' + label} onClick={() => setGroupesFournisseurReduits(p => ({ ...p, [label]: !p[label] }))}
                        style={{ background: colors.bg, borderBottom: '1px solid ' + colors.line, cursor: 'pointer' }}>
                        <td colSpan={5} style={{ padding: '8px 14px' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ fontSize: 12, color: colors.inkFaint, transition: 'transform 0.2s', display: 'inline-block', transform: reduit ? 'rotate(-90deg)' : 'rotate(0deg)' }}>▼</span>
                            <span style={{ fontWeight: 600, fontSize: 12 }}>{label}</span>
                            <span style={{ fontSize: 11, color: colors.inkFaint }}>({items.length})</span>
                          </span>
                        </td>
                      </tr>,
                      ...(reduit ? [] : items.map(renderLigneFournisseur)),
                    ]
                  })}
                </tbody>
              </table>
            )
          })()
        )}
    </div>
  )
}
