import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useIsMobile } from '../lib/useIsMobile'
import { fmtEUR as fmt, calculerMarge } from '../lib/calculs'
import { agregatsParProjet, chiffresProjet, syntheseProjets } from '../lib/batiments'
import { colors, fonts, eyebrow, sectionTitle, quietLink, marker, statutProjetMarker } from '../lib/theme'
import { statutAffiche } from '../lib/standby'

// Fiche d'un bâtiment (demandé par Louis, déc. 2026 — voir
// sql/batiments_migration.sql et lib/batiments.js) : tous les projets d'un
// client sur ce bâtiment, avec ce qui est signé, facturé, reste à facturer
// et la marge prévue. On peut y rattacher un projet existant du client ou
// en retirer un, et modifier le nom/l'adresse du bâtiment.

const STATUTS_ORDRE = ['En cours', 'Devis signé', 'Finalisation', 'Devis envoyé', 'Brouillon', 'Standby', 'Clôturé', 'Perdu']

const inputUnderline = {
  width: '100%', padding: '8px 2px', background: 'transparent', border: 'none',
  borderBottom: '1px solid ' + colors.line, fontSize: 13, boxSizing: 'border-box',
  fontFamily: fonts.display, color: colors.ink,
}
const fieldLabel = { display: 'block', fontSize: 11, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 6 }
const btnPrimary = { background: colors.ink, color: colors.surface, border: 'none', padding: '8px 16px', fontSize: 12.5, fontFamily: fonts.display, cursor: 'pointer' }
const btnGhost = { background: 'none', color: colors.inkMuted, border: '1px solid ' + colors.line, padding: '8px 14px', fontSize: 12.5, fontFamily: fonts.display, cursor: 'pointer' }
const num = { fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }

export default function Batiment() {
  const { id } = useParams()
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const [batiment, setBatiment] = useState(null)
  const [projets, setProjets] = useState([])
  const [projetsClient, setProjetsClient] = useState([]) // projets du client sans bâtiment, à rattacher
  const [agg, setAgg] = useState(null)
  const [loading, setLoading] = useState(true)
  const [erreur, setErreur] = useState('')
  const [edition, setEdition] = useState(null) // { nom, adresse, notes }
  const [aRattacher, setARattacher] = useState('')
  // Création d'un projet directement dans ce bâtiment (client, bâtiment et
  // adresse de chantier repris du bâtiment) — même point de départ qu'à la
  // création depuis la liste des projets (Projets.jsx) : un brouillon.
  const [nouveauProjet, setNouveauProjet] = useState(null) // { nom }
  const [creationBusy, setCreationBusy] = useState(false)

  useEffect(() => { charger() }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  async function charger() {
    setLoading(true); setErreur('')
    const { data: b, error } = await supabase.from('batiments').select('*, clients(id, nom)').eq('id', id).is('deleted_at', null).maybeSingle()
    if (error || !b) { setErreur(error ? error.message : 'Bâtiment introuvable (supprimé ?).'); setLoading(false); return }
    const [{ data: ps }, { data: autres }] = await Promise.all([
      supabase.from('projets').select('*').eq('batiment_id', id).is('deleted_at', null).order('created_at', { ascending: false }),
      supabase.from('projets').select('*').eq('client_id', b.client_id).is('batiment_id', null).is('deleted_at', null).order('nom'),
    ])
    const ids = (ps || []).map(p => p.id)
    let a = agregatsParProjet({})
    if (ids.length) {
      const [{ data: lg }, { data: fc }, { data: ff }, { data: cmd }] = await Promise.all([
        supabase.from('projet_lignes').select('projet_id, type, lot, total_ht, total_achat, categorie_ligne, variante_active').in('projet_id', ids).is('deleted_at', null),
        supabase.from('factures_cli').select('projet_id, montant_ht').in('projet_id', ids).is('deleted_at', null),
        supabase.from('factures_frs').select('projet_id, montant_ht').in('projet_id', ids).is('deleted_at', null),
        supabase.from('commandes').select('projet_id, montant_ht, statut').in('projet_id', ids).is('deleted_at', null),
      ])
      a = agregatsParProjet({ lignes: lg, facturesCli: fc, facturesFrs: ff, commandes: cmd })
    }
    setBatiment(b); setProjets(ps || []); setProjetsClient(autres || []); setAgg(a)
    setLoading(false)
  }

  async function enregistrer() {
    const nom = (edition.nom || '').trim()
    if (!nom) { setErreur('Le nom du bâtiment est obligatoire.'); return }
    const { error } = await supabase.from('batiments')
      .update({ nom, adresse: (edition.adresse || '').trim() || null, notes: (edition.notes || '').trim() || null }).eq('id', id)
    if (error) { setErreur('Non enregistré : ' + error.message); return }
    setEdition(null)
    charger()
  }

  async function creerProjet() {
    const nom = (nouveauProjet?.nom || '').trim()
    if (!nom) { setErreur('Donne un nom au projet.'); return }
    if (creationBusy) return
    setCreationBusy(true); setErreur('')
    const { data, error } = await supabase.from('projets').insert([{
      nom,
      client_id: batiment.client_id,
      batiment_id: id,
      adresse_chantier: batiment.adresse || null,
      statut: 'Brouillon',
      taux_tva: 20,
      montant_ht: 0,
    }]).select().single()
    setCreationBusy(false)
    if (error) { setErreur('Projet non créé : ' + error.message); return }
    navigate('/projets/' + data.id)
  }

  async function rattacher() {
    if (!aRattacher) return
    const p = projetsClient.find(x => x.id === aRattacher)
    // L'adresse du bâtiment devient l'adresse de chantier si le projet n'en a pas.
    const { data: actuel } = await supabase.from('projets').select('adresse_chantier').eq('id', aRattacher).single()
    const { error } = await supabase.from('projets')
      .update({ batiment_id: id, ...(!actuel?.adresse_chantier && batiment.adresse ? { adresse_chantier: batiment.adresse } : {}) })
      .eq('id', aRattacher)
    if (error) { setErreur('« ' + (p?.nom || '') + ' » non rattaché : ' + error.message); return }
    setARattacher('')
    charger()
  }

  async function retirer(p) {
    if (!window.confirm('Retirer « ' + p.nom + ' » de ce bâtiment ? Le projet n\'est pas supprimé, il redevient « sans bâtiment ».')) return
    const { error } = await supabase.from('projets').update({ batiment_id: null }).eq('id', p.id)
    if (error) { setErreur(error.message); return }
    charger()
  }

  async function supprimer() {
    const n = projets.length
    if (!window.confirm('Supprimer le bâtiment « ' + batiment.nom + ' » ?' + (n ? ' Ses ' + n + ' projet(s) ne sont pas supprimés, ils redeviennent « sans bâtiment ».' : ''))) return
    if (n) {
      const { error } = await supabase.from('projets').update({ batiment_id: null }).eq('batiment_id', id)
      if (error) { setErreur(error.message); return }
    }
    const { error } = await supabase.from('batiments').update({ deleted_at: new Date().toISOString() }).eq('id', id)
    if (error) { setErreur(error.message); return }
    navigate('/batiments')
  }

  const page = { padding: isMobile ? '28px 18px 60px' : '48px 40px 80px', fontFamily: fonts.display, color: colors.ink, maxWidth: 1180, margin: '0 auto' }
  if (loading) return <div style={{ ...page, textAlign: 'center', color: colors.inkFaint }}>Chargement...</div>
  if (!batiment) return (
    <div style={page}>
      <button onClick={() => navigate('/batiments')} style={quietLink}>← Bâtiments</button>
      <p style={{ color: colors.danger, marginTop: 20 }}>{erreur}</p>
    </div>
  )

  const s = syntheseProjets(projets, agg)
  const tries = [...projets].sort((a, b) => STATUTS_ORDRE.indexOf(statutAffiche(a)) - STATUTS_ORDRE.indexOf(statutAffiche(b)))
  const pct = (part, total) => (total > 0 ? Math.round(part / total * 100) + ' %' : '—')

  const chiffres = [
    { label: 'Signé', valeur: fmt(s.signe), sous: s.nb + ' projet' + (s.nb > 1 ? 's' : '') + (s.nbActifs ? ' · ' + s.nbActifs + ' actif' + (s.nbActifs > 1 ? 's' : '') : '') },
    { label: 'Facturé', valeur: fmt(s.facture), sous: pct(s.facture, s.signe) + ' du signé' },
    { label: 'Reste à facturer', valeur: fmt(s.resteAFacturer) },
    { label: 'Marge prévue', valeur: fmt(s.margePrevue), sous: s.signe ? s.tauxMargePrevue + ' % du signé' : null },
    { label: 'En devis', valeur: fmt(s.enDevis), sous: 'pas encore signé' },
  ]

  return (
    <div style={page}>
      <button onClick={() => navigate('/batiments')} style={{ ...quietLink, marginBottom: 28 }}>← Bâtiments</button>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap', marginBottom: 32 }}>
        <div style={{ minWidth: 0 }}>
          <p style={eyebrow}>Bâtiment · {batiment.clients?.nom || 'Client'}</p>
          <h1 style={{ margin: '12px 0 4px', fontSize: isMobile ? 26 : 32, fontWeight: 700, letterSpacing: '-0.015em', textWrap: 'balance' }}>{batiment.nom}</h1>
          {batiment.adresse && <div style={{ fontSize: 14, color: colors.inkMuted }}>{batiment.adresse}</div>}
          {batiment.notes && <div style={{ fontSize: 13, color: colors.inkMuted, marginTop: 8, maxWidth: 640 }}>{batiment.notes}</div>}
        </div>
        {!edition && (
          <div style={{ display: 'flex', gap: 18 }}>
            <button onClick={() => setEdition({ nom: batiment.nom, adresse: batiment.adresse || '', notes: batiment.notes || '' })} style={quietLink}>Modifier</button>
            <button onClick={supprimer} style={{ ...quietLink, color: colors.danger, borderBottomColor: colors.danger }}>Supprimer</button>
          </div>
        )}
      </div>

      {erreur && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 20, fontSize: 13 }}>{erreur}</div>}

      {edition && (
        <div style={{ border: '1px solid ' + colors.line, padding: 20, marginBottom: 32, display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 2fr', gap: 16 }}>
          <div><label style={fieldLabel}>Nom</label><input value={edition.nom} onChange={e => setEdition(x => ({ ...x, nom: e.target.value }))} style={inputUnderline} /></div>
          <div><label style={fieldLabel}>Adresse</label><input value={edition.adresse} onChange={e => setEdition(x => ({ ...x, adresse: e.target.value }))} placeholder="112 rue La Boétie, 75008 Paris" style={inputUnderline} /></div>
          <div style={{ gridColumn: '1 / -1' }}><label style={fieldLabel}>Notes (accès, gardien, contraintes...)</label><input value={edition.notes} onChange={e => setEdition(x => ({ ...x, notes: e.target.value }))} style={inputUnderline} /></div>
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <button onClick={() => { setEdition(null); setErreur('') }} style={btnGhost}>Annuler</button>
            <button onClick={enregistrer} style={btnPrimary}>Enregistrer</button>
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(5, 1fr)', gap: 0, borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line, marginBottom: 40 }}>
        {chiffres.map((c, i) => (
          <div key={c.label} style={{ padding: '16px 14px', borderLeft: i % (isMobile ? 2 : 5) ? '1px solid ' + colors.line : 'none' }}>
            <div style={fieldLabel}>{c.label}</div>
            <div style={{ ...num, fontSize: 18, fontWeight: 600 }}>{c.valeur}</div>
            {c.sous && <div style={{ fontSize: 11, color: colors.inkFaint, marginTop: 3 }}>{c.sous}</div>}
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={sectionTitle}>Projets ({projets.length})</h2>
        <div style={{ display: 'flex', gap: 24, alignItems: 'center', flexWrap: 'wrap' }}>
        {!nouveauProjet && (
          <button onClick={() => { setNouveauProjet({ nom: '' }); setErreur('') }} style={btnPrimary}>+ Nouveau projet</button>
        )}
        {projetsClient.length > 0 && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <select value={aRattacher} onChange={e => setARattacher(e.target.value)} style={{ ...inputUnderline, width: 'auto', minWidth: 220, cursor: 'pointer' }}>
              <option value=''>Rattacher un projet de {batiment.clients?.nom || 'ce client'}…</option>
              {projetsClient.map(p => <option key={p.id} value={p.id}>{p.nom} ({statutAffiche(p)})</option>)}
            </select>
            <button onClick={rattacher} disabled={!aRattacher} style={{ ...quietLink, opacity: aRattacher ? 1 : 0.4 }}>Rattacher</button>
          </div>
        )}
        </div>
      </div>

      {nouveauProjet && (
        <div style={{ border: '1px solid ' + colors.line, padding: 16, marginTop: 14, display: 'flex', gap: 14, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 280px' }}>
            <label style={fieldLabel}>Nom du nouveau projet</label>
            <input autoFocus value={nouveauProjet.nom} onChange={e => setNouveauProjet({ nom: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter') creerProjet() }}
              placeholder="Ex : Remplacement des stores R+2" style={inputUnderline} />
          </div>
          <div style={{ fontSize: 11.5, color: colors.inkFaint, flex: '1 1 220px' }}>
            Client {batiment.clients?.nom || ''}, bâtiment {batiment.nom}{batiment.adresse ? ', adresse ' + batiment.adresse : ''} — tu complètes le reste dans la fiche du projet.
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button onClick={() => { setNouveauProjet(null); setErreur('') }} style={btnGhost}>Annuler</button>
            <button onClick={creerProjet} disabled={creationBusy} style={{ ...btnPrimary, opacity: creationBusy ? 0.6 : 1 }}>{creationBusy ? 'Création...' : 'Créer le projet'}</button>
          </div>
        </div>
      )}

      <div style={{ overflowX: 'auto', marginTop: 12 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 720 }}>
          <thead>
            <tr style={{ borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line, color: colors.inkFaint, fontSize: 11, textTransform: 'uppercase', letterSpacing: '.05em' }}>
              <th style={{ textAlign: 'left', padding: '10px 8px 10px 0', fontWeight: 500 }}>Projet</th>
              <th style={{ textAlign: 'left', padding: 10, fontWeight: 500 }}>Statut</th>
              <th style={{ textAlign: 'right', padding: 10, fontWeight: 500 }}>Montant HT</th>
              <th style={{ textAlign: 'right', padding: 10, fontWeight: 500 }}>Facturé</th>
              <th style={{ textAlign: 'right', padding: 10, fontWeight: 500 }}>Commandé</th>
              <th style={{ textAlign: 'right', padding: 10, fontWeight: 500 }}>Marge prévue</th>
              <th style={{ padding: 10 }} />
            </tr>
          </thead>
          <tbody>
            {tries.length === 0 && (
              <tr><td colSpan={7} style={{ padding: '30px 0', textAlign: 'center', color: colors.inkFaint }}>Aucun projet rattaché à ce bâtiment.</td></tr>
            )}
            {tries.map(p => {
              const c = chiffresProjet(p, agg)
              const { marge, taux } = calculerMarge(c.ca, c.coutPrevu)
              const perdu = p.statut === 'Perdu'
              return (
                <tr key={p.id} onClick={() => navigate('/projets/' + p.id)} style={{ borderBottom: '1px solid ' + colors.line, cursor: 'pointer', color: perdu ? colors.inkFaint : colors.ink }}>
                  <td style={{ padding: '12px 8px 12px 0', fontWeight: 600 }}>{p.nom}</td>
                  <td style={{ padding: 10, whiteSpace: 'nowrap', fontSize: 12, color: colors.inkMuted }}><span style={marker(statutProjetMarker[statutAffiche(p)])} /> {statutAffiche(p)}</td>
                  <td style={{ padding: 10, textAlign: 'right', ...num }}>{fmt(c.ca)}</td>
                  <td style={{ padding: 10, textAlign: 'right', ...num }}>{c.factClient ? fmt(c.factClient) : '—'}<div style={{ fontSize: 10.5, color: colors.inkFaint }}>{c.factClient ? pct(c.factClient, c.ca) : ''}</div></td>
                  <td style={{ padding: 10, textAlign: 'right', ...num }}>{c.coutEngage ? fmt(c.coutEngage) : '—'}<div style={{ fontSize: 10.5, color: colors.inkFaint }}>{c.coutPrevu ? pct(c.coutEngage, c.coutPrevu) + ' du prévu' : ''}</div></td>
                  <td style={{ padding: 10, textAlign: 'right', ...num }}>{c.coutPrevu ? fmt(marge) : '—'}<div style={{ fontSize: 10.5, color: colors.inkFaint }}>{c.coutPrevu ? taux + ' %' : ''}</div></td>
                  <td style={{ padding: 10, textAlign: 'right' }}>
                    <button onClick={e => { e.stopPropagation(); retirer(p) }} style={{ ...quietLink, fontSize: 11.5, color: colors.inkFaint, borderBottomColor: colors.inkFaint }}>Retirer</button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
