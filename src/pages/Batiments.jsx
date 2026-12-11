import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useIsMobile } from '../lib/useIsMobile'
import { fmtEUR as fmt } from '../lib/calculs'
import { agregatsParProjet, syntheseProjets } from '../lib/batiments'
import { colors, fonts, eyebrow, quietLink } from '../lib/theme'

// Onglet « Bâtiments » (demandé par Louis, déc. 2026) : tous les bâtiments,
// regroupés par client, avec pour chacun ses projets et ses chiffres
// (signé, facturé, reste à facturer, en devis). Un clic ouvre la fiche du
// bâtiment (Batiment.jsx). Voir sql/batiments_migration.sql et
// lib/batiments.js.

const inputUnderline = {
  width: '100%', padding: '8px 2px', background: 'transparent', border: 'none',
  borderBottom: '1px solid ' + colors.line, fontSize: 13, boxSizing: 'border-box',
  fontFamily: fonts.display, color: colors.ink,
}
const btnPrimary = { background: colors.ink, color: colors.surface, border: 'none', padding: '10px 20px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }
const btnGhost = { background: 'none', color: colors.inkMuted, border: '1px solid ' + colors.line, padding: '10px 18px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }
const num = { fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }
const COLONNES = '1fr 90px 120px 120px 130px 120px'

export default function Batiments() {
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const [batiments, setBatiments] = useState([])
  const [clients, setClients] = useState([])
  const [projets, setProjets] = useState([])
  const [agg, setAgg] = useState(null)
  const [loading, setLoading] = useState(true)
  const [erreur, setErreur] = useState('')
  const [search, setSearch] = useState('')
  const [masquerInactifs, setMasquerInactifs] = useState(false)
  const [nouveau, setNouveau] = useState(null) // { client_id, nom, adresse }

  async function charger() {
    setLoading(true)
    const [{ data: b, error }, { data: c }, { data: p }, { data: lg }, { data: fc }, { data: ff }, { data: cmd }] = await Promise.all([
      supabase.from('batiments').select('*').is('deleted_at', null).order('nom'),
      supabase.from('clients').select('id, nom').is('deleted_at', null).order('nom'),
      supabase.from('projets').select('id, client_id, batiment_id, statut, montant_ht, montant_signe_ht, remise_active, remise_type, remise_valeur').is('deleted_at', null),
      supabase.from('projet_lignes').select('projet_id, type, lot, total_ht, total_achat, categorie_ligne, variante_active').is('deleted_at', null),
      supabase.from('factures_cli').select('projet_id, montant_ht').is('deleted_at', null),
      supabase.from('factures_frs').select('projet_id, montant_ht').is('deleted_at', null),
      supabase.from('commandes').select('projet_id, montant_ht, statut').is('deleted_at', null),
    ])
    if (error) setErreur('Bâtiments indisponibles : ' + error.message)
    setBatiments(b || []); setClients(c || []); setProjets(p || [])
    setAgg(agregatsParProjet({ lignes: lg, facturesCli: fc, facturesFrs: ff, commandes: cmd }))
    setLoading(false)
  }

  useEffect(() => { const t = setTimeout(charger, 0); return () => clearTimeout(t) }, [])

  async function creer() {
    const nom = (nouveau.nom || '').trim()
    if (!nouveau.client_id) { setErreur('Choisis le client du bâtiment.'); return }
    if (!nom) { setErreur('Donne un nom au bâtiment.'); return }
    if (batiments.some(b => b.client_id === nouveau.client_id && b.nom.trim().toLowerCase() === nom.toLowerCase())) { setErreur('Ce client a déjà un bâtiment « ' + nom + ' ».'); return }
    const { data, error } = await supabase.from('batiments')
      .insert([{ client_id: nouveau.client_id, nom, adresse: (nouveau.adresse || '').trim() || null }]).select().single()
    if (error) { setErreur('Bâtiment non créé : ' + error.message); return }
    navigate('/batiments/' + data.id)
  }

  const nomClient = id => clients.find(c => c.id === id)?.nom || 'Client inconnu'
  const terme = search.trim().toLowerCase()
  const lignes = batiments.map(b => {
    const ps = projets.filter(p => p.batiment_id === b.id)
    return { b, s: syntheseProjets(ps, agg), nbTotal: ps.length }
  }).filter(({ b, s }) => {
    if (masquerInactifs && !s.nbActifs) return false
    if (!terme) return true
    return [b.nom, b.adresse, nomClient(b.client_id)].some(v => (v || '').toLowerCase().includes(terme))
  })
  const parClient = clients
    .map(c => ({ c, items: lignes.filter(l => l.b.client_id === c.id) }))
    .filter(g => g.items.length)
  const total = syntheseProjets(projets.filter(p => lignes.some(l => l.b.id === p.batiment_id)), agg)
  const sansBatiment = projets.filter(p => !p.batiment_id && p.statut !== 'Perdu').length

  return (
    <div style={{ padding: isMobile ? '28px 18px 60px' : '48px 40px 80px', fontFamily: fonts.display, color: colors.ink, maxWidth: 1180, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 32, gap: 14, flexWrap: 'wrap' }}>
        <div>
          <p style={eyebrow}>Partenaires Particuliers</p>
          <h1 style={{ margin: '14px 0 0', fontSize: isMobile ? 26 : 34, fontWeight: 700, letterSpacing: '-0.015em' }}>Bâtiments</h1>
        </div>
        {!nouveau && <button onClick={() => { setNouveau({ client_id: '', nom: '', adresse: '' }); setErreur('') }} style={btnPrimary}>+ Nouveau bâtiment</button>}
      </div>

      {erreur && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 20, fontSize: 13 }}>{erreur}</div>}

      {nouveau && (
        <div style={{ border: '1px solid ' + colors.line, padding: 20, marginBottom: 32, display: 'flex', gap: 16, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <select value={nouveau.client_id} onChange={e => setNouveau(n => ({ ...n, client_id: e.target.value }))} style={{ ...inputUnderline, flex: '1 1 180px', width: 'auto', cursor: 'pointer' }}>
            <option value=''>Client…</option>
            {clients.map(c => <option key={c.id} value={c.id}>{c.nom}</option>)}
          </select>
          <input autoFocus value={nouveau.nom} onChange={e => setNouveau(n => ({ ...n, nom: e.target.value }))} placeholder="Nom (ex. 112 La Boétie)" style={{ ...inputUnderline, flex: '1 1 180px', width: 'auto' }} />
          <input value={nouveau.adresse} onChange={e => setNouveau(n => ({ ...n, adresse: e.target.value }))} placeholder="Adresse (facultatif)" style={{ ...inputUnderline, flex: '2 1 240px', width: 'auto' }}
            onKeyDown={e => { if (e.key === 'Enter') creer() }} />
          <div style={{ display: 'flex', gap: 10 }}>
            <button onClick={() => { setNouveau(null); setErreur('') }} style={btnGhost}>Annuler</button>
            <button onClick={creer} style={btnPrimary}>Créer</button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 24, alignItems: 'center', flexWrap: 'wrap', marginBottom: 28, borderBottom: '1px solid ' + colors.line, paddingBottom: 20 }}>
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Rechercher un bâtiment, une adresse, un client..." style={{ ...inputUnderline, flex: '1 1 260px', width: 'auto' }} />
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: colors.inkMuted, cursor: 'pointer', whiteSpace: 'nowrap' }}>
          <input type="checkbox" checked={masquerInactifs} onChange={e => setMasquerInactifs(e.target.checked)} />
          Seulement avec un projet actif
        </label>
      </div>

      {!loading && lignes.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(4, 1fr)', borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line, marginBottom: 36 }}>
          {[
            ['Bâtiments', String(lignes.length), total.nb + ' projet' + (total.nb > 1 ? 's' : '')],
            ['Signé', fmt(total.signe), null],
            ['Reste à facturer', fmt(total.resteAFacturer), fmt(total.facture) + ' déjà facturés'],
            ['En devis', fmt(total.enDevis), 'pas encore signé'],
          ].map(([l, v, sous], i) => (
            <div key={l} style={{ padding: '16px 14px', borderLeft: i % (isMobile ? 2 : 4) ? '1px solid ' + colors.line : 'none' }}>
              <div style={{ fontSize: 11, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 6 }}>{l}</div>
              <div style={{ ...num, fontSize: 18, fontWeight: 600 }}>{v}</div>
              {sous && <div style={{ fontSize: 11, color: colors.inkFaint, marginTop: 3 }}>{sous}</div>}
            </div>
          ))}
        </div>
      )}

      {loading ? <div style={{ textAlign: 'center', padding: 60, color: colors.inkFaint, fontSize: 13 }}>Chargement...</div>
        : parClient.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '60px 20px', color: colors.inkFaint, borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line }}>
            <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6, color: colors.ink }}>Aucun bâtiment</div>
            <div style={{ fontSize: 13 }}>Crée un bâtiment pour regrouper les projets d'un client sur un même immeuble ou site.</div>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: isMobile ? 640 : 0 }}>
              <div style={{ display: 'grid', gridTemplateColumns: COLONNES, gap: 12, fontSize: 11, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '.05em', padding: '0 0 8px' }}>
                <span>Bâtiment</span>
                <span style={{ textAlign: 'right' }}>Projets</span>
                <span style={{ textAlign: 'right' }}>Signé</span>
                <span style={{ textAlign: 'right' }}>Facturé</span>
                <span style={{ textAlign: 'right' }}>Reste à facturer</span>
                <span style={{ textAlign: 'right' }}>En devis</span>
              </div>
              {parClient.map(({ c, items }) => (
                <div key={c.id} style={{ marginBottom: 26 }}>
                  <div style={{ ...eyebrow, margin: '0 0 6px' }}>{c.nom}</div>
                  {items.map(({ b, s, nbTotal }) => (
                    <div key={b.id} onClick={() => navigate('/batiments/' + b.id)}
                      style={{ display: 'grid', gridTemplateColumns: COLONNES, gap: 12, alignItems: 'center', borderTop: '1px solid ' + colors.line, padding: '13px 0', cursor: 'pointer' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>{b.nom}</div>
                        {b.adresse && <div style={{ fontSize: 11.5, color: colors.inkMuted, marginTop: 2 }}>{b.adresse}</div>}
                      </div>
                      <div style={{ textAlign: 'right', fontSize: 13 }}>
                        {nbTotal}
                        {s.nbActifs ? <div style={{ fontSize: 10.5, color: colors.success }}>{s.nbActifs} actif{s.nbActifs > 1 ? 's' : ''}</div> : null}
                      </div>
                      <div style={{ textAlign: 'right', ...num, fontSize: 13 }}>{s.signe ? fmt(s.signe) : '—'}</div>
                      <div style={{ textAlign: 'right', ...num, fontSize: 13 }}>{s.facture ? fmt(s.facture) : '—'}</div>
                      <div style={{ textAlign: 'right', ...num, fontSize: 13, color: s.resteAFacturer > 0.01 ? colors.ink : colors.inkFaint }}>{s.signe ? fmt(s.resteAFacturer) : '—'}</div>
                      <div style={{ textAlign: 'right', ...num, fontSize: 13, color: colors.inkMuted }}>{s.enDevis ? fmt(s.enDevis) : '—'}</div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}

      {!loading && sansBatiment > 0 && (
        <div style={{ fontSize: 12, color: colors.inkFaint, marginTop: 10 }}>
          {sansBatiment} projet{sansBatiment > 1 ? 's' : ''} (hors perdus) sans bâtiment — à rattacher depuis la fiche du projet (« Modifier ») ou depuis la fiche d'un bâtiment.{' '}
          <button onClick={() => navigate('/projets')} style={{ ...quietLink, fontSize: 12 }}>Voir les projets</button>
        </div>
      )}
    </div>
  )
}
