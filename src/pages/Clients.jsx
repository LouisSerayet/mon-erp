import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useNavigate, useLocation } from 'react-router-dom'
import { fmtEUR as fmt, totalVenteNetRemise } from '../lib/calculs'
import { useIsMobile } from '../lib/useIsMobile'
import { ConditionsPaiement } from '../components/ConditionsPaiement'
import { ContactsMultiples } from '../components/ContactsMultiples'
import { colors, fonts, eyebrow, sectionTitle, quietLink, marker, statutProjetMarker } from '../lib/theme'
import { statutAffiche } from '../lib/standby'
import { caProjet } from '../lib/avenants'

// Suggestions de types de contact (voir client_contacts_migration.sql) — le
// champ reste du texte libre en base, ces valeurs ne sont qu'une <datalist>
// pour accélérer la saisie des cas courants (gérée par ContactsMultiples).
const TYPES_CONTACT_SUGGERES = ['Facturation', 'Commercial', 'Livraison', 'Personnel', 'Général', 'Technique', 'Direction']

const inputUnderline = {
  width: '100%', padding: '8px 2px', background: 'transparent', border: 'none',
  borderBottom: '1px solid ' + colors.line, fontSize: 13, boxSizing: 'border-box',
  fontFamily: fonts.display, color: colors.ink,
}
const fieldLabel = { display: 'block', fontSize: 11, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 6 }
const btnPrimary = { background: colors.ink, color: colors.surface, border: 'none', padding: '10px 20px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }
const btnGhost = { background: 'none', color: colors.inkMuted, border: '1px solid ' + colors.line, padding: '10px 18px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }
const btnPrimarySmall = { ...btnPrimary, padding: '7px 14px', fontSize: 12 }
const btnGhostSmall = { ...btnGhost, padding: '7px 12px', fontSize: 12 }

export default function Clients() {
  const isMobile = useIsMobile()
  const location = useLocation()
  const [clients, setClients] = useState([])
  const [loading, setLoading] = useState(true)
  // Pré-rempli quand on arrive depuis la recherche globale (Layout.jsx) —
  // faute de route dédiée par fiche client, c'est notre équivalent d'un
  // lien direct vers le bon résultat.
  const [search, setSearch] = useState(location.state?.q || '')
  const [showForm, setShowForm] = useState(false)
  const [clientOuvert, setClientOuvert] = useState(null)
  const [projets, setProjets] = useState([])
  // Bâtiments du client ouvert (sql/batiments_migration.sql) : ses projets
  // sont regroupés par bâtiment dans la colonne de droite.
  const [batiments, setBatiments] = useState([])
  const [nouveauBat, setNouveauBat] = useState(null) // { nom, adresse } pendant la création
  const [nouveauBatErreur, setNouveauBatErreur] = useState('')
  const [editMode, setEditMode] = useState(false)
  const [form, setForm] = useState({ nom: '', contact: '', email: '', telephone: '', adresse: '', rue: '', code_postal: '', ville: '', pays: 'FR', delai_paiement_jours: 30, delai_paiement_fin_mois: false })
  const [formEdit, setFormEdit] = useState({})
  const [error, setError] = useState('')
  const [savingClient, setSavingClient] = useState(false) // garde-fou anti double-clic
  const navigate = useNavigate()

  useEffect(() => { fetchClients() }, [])

  async function fetchClients() {
    setLoading(true)
    const { data } = await supabase.from('clients').select('*').is('deleted_at', null).order('nom')
    setClients(data || [])
    setLoading(false)
  }

  async function ouvrirClient(c) {
    const { data: p } = await supabase.from('projets').select('*').eq('client_id', c.id).is('deleted_at', null).order('created_at', { ascending: false })
    setProjets(p || [])
    // Table absente tant que la migration n'est pas passée : liste vide.
    const { data: b } = await supabase.from('batiments').select('*').eq('client_id', c.id).is('deleted_at', null).order('nom')
    setBatiments(b || [])
    setNouveauBat(null); setNouveauBatErreur('')
    setClientOuvert(c)
    setEditMode(false)
  }

  async function creerBatiment() {
    const nom = (nouveauBat?.nom || '').trim()
    if (!nom) { setNouveauBatErreur('Donne un nom au bâtiment.'); return }
    if (batiments.some(b => b.nom.trim().toLowerCase() === nom.toLowerCase())) { setNouveauBatErreur('Ce client a déjà un bâtiment « ' + nom + ' ».'); return }
    const { data, error } = await supabase.from('batiments')
      .insert([{ client_id: clientOuvert.id, nom, adresse: (nouveauBat.adresse || '').trim() || null }]).select().single()
    if (error) { setNouveauBatErreur('Bâtiment non créé : ' + error.message); return }
    setBatiments(prev => [...prev, data].sort((a, b) => a.nom.localeCompare(b.nom, 'fr')))
    setNouveauBat(null); setNouveauBatErreur('')
  }

  async function creerClient() {
    if (savingClient) return
    setError('')
    if (!form.nom.trim()) { setError('Le nom est obligatoire.'); return }
    setSavingClient(true)
    const { data, error } = await supabase.from('clients').insert([{ ...form }]).select().single()
    if (error) { setError('Erreur : ' + error.message); setSavingClient(false); return }
    setShowForm(false)
    setForm({ nom: '', contact: '', email: '', telephone: '', adresse: '', rue: '', code_postal: '', ville: '', pays: 'FR', delai_paiement_jours: 30, delai_paiement_fin_mois: false })
    await fetchClients()
    setSavingClient(false)
    ouvrirClient(data)
  }

  async function sauvegarderClient() {
    const { error } = await supabase.from('clients').update(formEdit).eq('id', clientOuvert.id)
    if (error) { alert('Erreur lors de l\'enregistrement : ' + error.message); return }
    setClientOuvert(prev => ({ ...prev, ...formEdit }))
    setClients(prev => prev.map(c => c.id === clientOuvert.id ? { ...c, ...formEdit } : c))
    setEditMode(false)
  }

  async function supprimerClient(id) {
    if (!confirm('Déplacer ce client vers la corbeille ? Tu pourras le restaurer depuis la Corbeille pendant 30 jours.')) return
    // Suppression douce (deleted_at) au lieu d'un DELETE définitif — voir
    // sql/06_corbeille_soft_delete.sql et la page Corbeille.
    const { error } = await supabase.from('clients').update({ deleted_at: new Date().toISOString() }).eq('id', id)
    if (error) { alert('Erreur lors de la suppression : ' + error.message); return }
    setClientOuvert(null)
    fetchClients()
  }

  const filtered = clients.filter(c =>
    c.nom?.toLowerCase().includes(search.toLowerCase()) ||
    c.contact?.toLowerCase().includes(search.toLowerCase())
  )

  // ── Fiche client ─────────────────────────────────────────────
  if (clientOuvert) {
    // totalVenteNetRemise : le CA d'un projet avec remise exceptionnelle
    // active (voir lib/calculs.js) doit compter net, pas le total brut des
    // lignes — sinon le CA client affiché ici ne correspond plus à ce qui
    // sera réellement facturé.
    const totalCA = projets.reduce((s, p) => s + totalVenteNetRemise(p, p.montant_ht), 0)
    return (
      <div style={{ padding: isMobile ? '28px 18px 60px' : '48px 40px 80px', fontFamily: fonts.display, color: colors.ink, maxWidth: 1180, margin: '0 auto' }}>
        {/* Header */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 16, marginBottom: 40 }}>
          <button onClick={() => setClientOuvert(null)} style={{ ...quietLink, marginBottom: 4 }}>← Clients</button>
          <div style={{ flex: 1, minWidth: 160 }}>
            <p style={eyebrow}>Client</p>
            <h1 style={{ margin: '10px 0 0', fontSize: isMobile ? 24 : 30, fontWeight: 700, letterSpacing: '-0.015em' }}>{clientOuvert.nom}</h1>
            {clientOuvert.adresse && <div style={{ fontSize: 12, color: colors.inkMuted, marginTop: 6 }}>{clientOuvert.adresse}</div>}
          </div>
          <div style={{ display: 'flex', gap: 18 }}>
            <button onClick={() => { setEditMode(true); setFormEdit({ nom: clientOuvert.nom, contact: clientOuvert.contact || '', email: clientOuvert.email || '', telephone: clientOuvert.telephone || '', adresse: clientOuvert.adresse || '', rue: clientOuvert.rue || '', code_postal: clientOuvert.code_postal || '', ville: clientOuvert.ville || '', pays: clientOuvert.pays || 'FR', delai_paiement_jours: clientOuvert.delai_paiement_jours ?? 30, delai_paiement_fin_mois: clientOuvert.delai_paiement_fin_mois ?? false, libelle_facturation: clientOuvert.libelle_facturation || '' }) }}
              style={quietLink}>Modifier</button>
            <button onClick={() => supprimerClient(clientOuvert.id)} style={quietLink}>Supprimer</button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 2fr', gap: isMobile ? 36 : 48 }}>
          {/* Colonne gauche — infos */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 36 }}>

            {/* Infos contact */}
            <div>
              <h2 style={sectionTitle}>Contact</h2>
              <div style={{ borderTop: '1px solid ' + colors.line, marginTop: 12, paddingTop: 16 }}>
                {editMode ? (
                  <div>
                    {[['nom', 'Nom'], ['contact', 'Contact'], ['email', 'Email'], ['telephone', 'Téléphone'], ['adresse', 'Adresse']].map(([key, lbl]) => (
                      <div key={key} style={{ marginBottom: 16 }}>
                        <label style={fieldLabel}>{lbl}</label>
                        <input value={formEdit[key] || ''} onChange={e => setFormEdit(p => ({ ...p, [key]: e.target.value }))}
                          style={inputUnderline} />
                      </div>
                    ))}
                    {/* Adresse de facturation — un seul intitulé au lieu de
                        répéter "(pour Pennylane)" sur 4 champs séparés (retour
                        de Louis : pas logique). Distincte du champ "Adresse"
                        libre ci-dessus, utilisée pour l'export comptable. Code
                        postal + ville sur la même ligne, comme une adresse
                        classique. */}
                    <div style={{ marginBottom: 16 }}>
                      <label style={fieldLabel}>Adresse de facturation</label>
                      <input value={formEdit.rue || ''} onChange={e => setFormEdit(p => ({ ...p, rue: e.target.value }))} placeholder="Rue"
                        style={{ ...inputUnderline, marginBottom: 12 }} />
                      <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
                        <input value={formEdit.code_postal || ''} onChange={e => setFormEdit(p => ({ ...p, code_postal: e.target.value }))} placeholder="Code postal"
                          style={{ ...inputUnderline, width: 110 }} />
                        <input value={formEdit.ville || ''} onChange={e => setFormEdit(p => ({ ...p, ville: e.target.value }))} placeholder="Ville"
                          style={{ ...inputUnderline, flex: 1 }} />
                      </div>
                      <input value={formEdit.pays || ''} onChange={e => setFormEdit(p => ({ ...p, pays: e.target.value }))} placeholder="Pays (code, ex: FR)"
                        style={{ ...inputUnderline, width: 110 }} />
                    </div>
                    <ConditionsPaiement jours={formEdit.delai_paiement_jours} finMois={formEdit.delai_paiement_fin_mois}
                      onChange={(j, f) => setFormEdit(p => ({ ...p, delai_paiement_jours: j, delai_paiement_fin_mois: f }))} />
                    <div style={{ marginBottom: 16 }}>
                      <label style={fieldLabel}>Libellé de facturation (optionnel)</label>
                      <div style={{ fontSize: 11.5, color: colors.inkFaint, marginBottom: 6 }}>
                        Si un client impose une entité/adresse de facturation précise (ex: "C/O...", code de routage e-facturation),
                        colle-la ici ligne par ligne — elle remplacera le nom et l'adresse habituels sur toutes ses factures.
                      </div>
                      <textarea rows={4} value={formEdit.libelle_facturation || ''} onChange={e => setFormEdit(p => ({ ...p, libelle_facturation: e.target.value }))}
                        placeholder={'SL MAP THREE\nC/O SWISS LIFE ASSET MANAGERS FRANCE\n122 RUE LA BOETIE\n75008 PARIS'}
                        style={{ ...inputUnderline, resize: 'vertical', fontFamily: fonts.mono, fontSize: 12, lineHeight: 1.5 }} />
                    </div>
                    <div style={{ display: 'flex', gap: 10 }}>
                      <button onClick={() => setEditMode(false)} style={btnGhostSmall}>Annuler</button>
                      <button onClick={sauvegarderClient} style={btnPrimarySmall}>Sauvegarder</button>
                    </div>
                  </div>
                ) : (
                  <div>
                    {[
                      ['Contact', clientOuvert.contact],
                      ['Email', clientOuvert.email],
                      ['Téléphone', clientOuvert.telephone],
                      ['Adresse', clientOuvert.adresse],
                      ['Rue', clientOuvert.rue],
                      ['Code postal', clientOuvert.code_postal],
                      ['Ville', clientOuvert.ville],
                    ].map(([lbl, val]) => val ? (
                      <div key={lbl} style={{ marginBottom: 12 }}>
                        <div style={fieldLabel}>{lbl}</div>
                        <div style={{ fontSize: 13, color: colors.ink, fontWeight: 500 }}>{val}</div>
                      </div>
                    ) : null)}
                    {!clientOuvert.contact && !clientOuvert.email && !clientOuvert.telephone && (
                      <div style={{ fontSize: 13, color: colors.inkFaint, fontStyle: 'italic' }}>Aucune info de contact</div>
                    )}
                    <div>
                      <div style={fieldLabel}>Conditions</div>
                      <div style={{ fontSize: 13, color: colors.ink, fontWeight: 500 }}>
                        {(clientOuvert.delai_paiement_jours ?? 30) === 0 ? 'Comptant' : (clientOuvert.delai_paiement_jours ?? 30) + ' jours' + (clientOuvert.delai_paiement_fin_mois ? ' fin de mois' : '')}
                      </div>
                    </div>
                    {clientOuvert.libelle_facturation && (
                      <div style={{ marginTop: 12 }}>
                        <div style={fieldLabel}>Libellé de facturation</div>
                        <div style={{ fontSize: 13, color: colors.ink, fontWeight: 500, whiteSpace: 'pre-wrap', fontFamily: fonts.mono, lineHeight: 1.5 }}>
                          {clientOuvert.libelle_facturation}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Contacts multiples (facturation, commercial, livraison...) */}
            <div>
              <ContactsMultiples table="client_contacts" ownerIdColumn="client_id" ownerId={clientOuvert.id} typesSuggeres={TYPES_CONTACT_SUGGERES} />
            </div>

            {/* Stats */}
            <div>
              <h2 style={sectionTitle}>Statistiques</h2>
              <div style={{ borderTop: '1px solid ' + colors.line, marginTop: 12 }}>
                {[
                  ['Projets', projets.length],
                  ['CA total', fmt(totalCA)],
                  ['En cours', projets.filter(p => statutAffiche(p) === 'En cours').length],
                ].map(([lbl, val]) => (
                  <div key={lbl} style={{ borderBottom: '1px solid ' + colors.line, padding: '10px 0', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <span style={{ fontSize: 13, color: colors.inkMuted }}>{lbl}</span>
                    <span style={{ fontFamily: fonts.mono, fontSize: 15, fontVariantNumeric: 'tabular-nums' }}>{val}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Colonne droite — projets */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={sectionTitle}>Projets ({projets.length})</h2>
              <button onClick={() => navigate('/projets')} style={quietLink}>+ Nouveau projet</button>
            </div>
            {/* Nouveau bâtiment pour ce client (voir Batiment.jsx) */}
            {nouveauBat ? (
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 12 }}>
                <input autoFocus value={nouveauBat.nom} onChange={e => setNouveauBat(n => ({ ...n, nom: e.target.value }))} placeholder="Nom du bâtiment" style={{ ...inputUnderline, flex: '1 1 160px', width: 'auto' }} />
                <input value={nouveauBat.adresse} onChange={e => setNouveauBat(n => ({ ...n, adresse: e.target.value }))} placeholder="Adresse (facultatif)" style={{ ...inputUnderline, flex: '2 1 220px', width: 'auto' }} />
                <button onClick={creerBatiment} style={btnPrimarySmall}>Créer</button>
                <button onClick={() => { setNouveauBat(null); setNouveauBatErreur('') }} style={btnGhostSmall}>Annuler</button>
                {nouveauBatErreur && <div style={{ width: '100%', fontSize: 12, color: colors.danger }}>{nouveauBatErreur}</div>}
              </div>
            ) : (
              <button onClick={() => setNouveauBat({ nom: '', adresse: '' })} style={{ ...quietLink, fontSize: 12, marginTop: 10 }}>+ Nouveau bâtiment</button>
            )}
            {projets.length === 0 && batiments.length === 0 ? (
              <div style={{ borderTop: '1px solid ' + colors.line, marginTop: 12, padding: '40px 0', textAlign: 'center', color: colors.inkFaint, fontSize: 13 }}>
                Aucun projet pour ce client
              </div>
            ) : [...batiments.map(b => ({ b, ps: projets.filter(p => p.batiment_id === b.id) })), { b: null, ps: projets.filter(p => !batiments.some(b => b.id === p.batiment_id)) }]
              .filter(g => g.b || g.ps.length)
              .map(({ b, ps }) => (
                <div key={b ? b.id : 'sans'} style={{ marginTop: 22 }}>
                  {/* En-tête de groupe : affiché seulement si le client a des bâtiments */}
                  {batiments.length > 0 && (
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
                      <span style={{ ...eyebrow, margin: 0 }}>{b ? b.nom : 'Sans bâtiment'}</span>
                      {b?.adresse && <span style={{ fontSize: 11.5, color: colors.inkFaint }}>{b.adresse}</span>}
                      <span style={{ fontSize: 11.5, color: colors.inkFaint }}>
                        {ps.length} projet{ps.length > 1 ? 's' : ''}
                        {ps.length ? ' · ' + fmt(ps.filter(p => p.statut !== 'Perdu').reduce((s, p) => s + caProjet(p, p.montant_ht), 0)) : ''}
                      </span>
                      {b && <button onClick={() => navigate('/batiments/' + b.id)} style={{ ...quietLink, fontSize: 11.5, marginLeft: 'auto' }}>Fiche du bâtiment</button>}
                    </div>
                  )}
                  <div style={{ borderTop: '1px solid ' + colors.line }}>
                    {ps.length === 0 && (
                      <div style={{ padding: '12px 0', color: colors.inkFaint, fontSize: 12.5, borderBottom: '1px solid ' + colors.line }}>Aucun projet rattaché pour l'instant.</div>
                    )}
                    {ps.map(p => (
                <div key={p.id} onClick={() => navigate('/projets/' + p.id)}
                  style={{ padding: '14px 0', borderBottom: '1px solid ' + colors.line, display: 'flex', alignItems: 'center', gap: 16, cursor: 'pointer' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{p.nom}</div>
                    <div style={{ fontSize: 11.5, color: colors.inkMuted, marginTop: 3 }}>
                      {p.date_debut ? new Date(p.date_debut).toLocaleDateString('fr-FR') : ''}
                      {p.date_fin_prevue ? ' → ' + new Date(p.date_fin_prevue).toLocaleDateString('fr-FR') : ''}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontFamily: fonts.mono, fontWeight: 500, fontSize: 14, fontVariantNumeric: 'tabular-nums', marginBottom: 4 }}>{fmt(caProjet(p, p.montant_ht))}</div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: colors.inkMuted, justifyContent: 'flex-end' }}>
                      <span style={marker(statutProjetMarker[statutAffiche(p)])} />{statutAffiche(p)}
                    </div>
                  </div>
                </div>
                    ))}
                  </div>
                </div>
              ))}
          </div>
        </div>
      </div>
    )
  }

  // ── Liste clients ─────────────────────────────────────────────
  return (
    <div style={{ padding: isMobile ? '28px 18px 60px' : '48px 40px 80px', fontFamily: fonts.display, color: colors.ink, maxWidth: 1180, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 40, gap: 14, flexWrap: 'wrap' }}>
        <div>
          <p style={eyebrow}>Partenaires Particuliers</p>
          <h1 style={{ margin: '14px 0 0', fontSize: isMobile ? 26 : 34, fontWeight: 700, letterSpacing: '-0.015em' }}>Clients</h1>
        </div>
        <button onClick={() => { setShowForm(true); setError('') }} style={btnPrimary}>
          + Nouveau client
        </button>
      </div>

      <input value={search} onChange={e => setSearch(e.target.value)}
        placeholder="Rechercher un client..."
        style={{ ...inputUnderline, marginBottom: 32, paddingBottom: 12 }} />

      {showForm && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(23,24,26,0.4)', zIndex: 100, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center' }}>
          <div style={{ background: colors.surface, padding: isMobile ? 22 : 32, width: isMobile ? '100%' : 480, maxWidth: '100%', maxHeight: isMobile ? '90vh' : 'none', overflow: 'auto', boxSizing: 'border-box', border: '1px solid ' + colors.line }}>
            <h3 style={{ margin: '0 0 22px', fontSize: 17, fontWeight: 700 }}>Nouveau client</h3>
            {error && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 16, fontSize: 13 }}>{error}</div>}
            {[['nom', 'Nom *'], ['contact', 'Contact'], ['email', 'Email'], ['telephone', 'Téléphone'], ['adresse', 'Adresse']].map(([key, lbl]) => (
              <div key={key} style={{ marginBottom: 16 }}>
                <label style={fieldLabel}>{lbl}</label>
                <input value={form[key]} onChange={e => setForm(prev => ({ ...prev, [key]: e.target.value }))}
                  style={inputUnderline} />
              </div>
            ))}
            {/* Adresse de facturation — voir le même bloc en mode édition
                ci-dessus pour le détail du choix. */}
            <div style={{ marginBottom: 16 }}>
              <label style={fieldLabel}>Adresse de facturation</label>
              <input value={form.rue} onChange={e => setForm(prev => ({ ...prev, rue: e.target.value }))} placeholder="Rue"
                style={{ ...inputUnderline, marginBottom: 12 }} />
              <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
                <input value={form.code_postal} onChange={e => setForm(prev => ({ ...prev, code_postal: e.target.value }))} placeholder="Code postal"
                  style={{ ...inputUnderline, width: 110 }} />
                <input value={form.ville} onChange={e => setForm(prev => ({ ...prev, ville: e.target.value }))} placeholder="Ville"
                  style={{ ...inputUnderline, flex: 1 }} />
              </div>
              <input value={form.pays} onChange={e => setForm(prev => ({ ...prev, pays: e.target.value }))} placeholder="Pays (code, ex: FR)"
                style={{ ...inputUnderline, width: 110 }} />
            </div>
            <ConditionsPaiement jours={form.delai_paiement_jours} finMois={form.delai_paiement_fin_mois}
              onChange={(j, f) => setForm(prev => ({ ...prev, delai_paiement_jours: j, delai_paiement_fin_mois: f }))} />
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 6 }}>
              <button onClick={() => { setShowForm(false); setError('') }} style={btnGhost}>Annuler</button>
              <button onClick={creerClient} disabled={savingClient}
                style={{ ...btnPrimary, cursor: savingClient ? 'default' : 'pointer', opacity: savingClient ? 0.6 : 1 }}>{savingClient ? 'Création...' : 'Créer'}</button>
            </div>
          </div>
        </div>
      )}

      {loading ? <div style={{ textAlign: 'center', padding: 60, color: colors.inkFaint, fontSize: 13 }}>Chargement...</div>
        : filtered.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '60px 20px', color: colors.inkFaint, borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: colors.ink }}>Aucun client</div>
          </div>
        ) : (
          <div>
            {filtered.map(c => (
              <div key={c.id} onClick={() => ouvrirClient(c)}
                style={{ borderTop: '1px solid ' + colors.line, padding: '16px 0', display: 'flex', alignItems: 'center', gap: 16, cursor: 'pointer' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{c.nom}</div>
                  <div style={{ fontSize: 12, color: colors.inkMuted, marginTop: 3 }}>
                    {[c.contact, c.email, c.telephone].filter(Boolean).join(' · ')}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
    </div>
  )
}
