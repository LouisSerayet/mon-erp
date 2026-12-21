import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useIsMobile } from '../lib/useIsMobile'
import { fmtEUR as fmt, fmtDateFr as fmtDate } from '../lib/calculs'
import { STATUTS_OPPORTUNITE, STATUTS_ACTIFS, aRelancer, nomTiers, trierOpportunites, aujourdhuiIso } from '../lib/opportunites'
import { colors, fonts, eyebrow, quietLink, marker } from '../lib/theme'
import { SelecteurClient, ClientRapide } from '../components/SelecteurClient'

// Onglet « Opportunités » (demandé par Louis, déc. 2026) : toutes les
// nouvelles pistes notées au fil de l'eau pour ne pas les oublier, avec
// une date de relance, puis « Créer le projet » quand elles se
// concrétisent. Voir sql/opportunites_migration.sql et lib/opportunites.js.

const inputUnderline = {
  width: '100%', padding: '8px 2px', background: 'transparent', border: 'none',
  borderBottom: '1px solid ' + colors.line, fontSize: 13, boxSizing: 'border-box',
  fontFamily: fonts.display, color: colors.ink,
}
const fieldLabel = { display: 'block', fontSize: 11, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 6 }
const btnPrimary = { background: colors.ink, color: colors.surface, border: 'none', padding: '10px 20px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }
const btnGhost = { background: 'none', color: colors.inkMuted, border: '1px solid ' + colors.line, padding: '10px 18px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }
const MARQUEUR = { 'À traiter': colors.warning, 'En discussion': colors.focus, 'Projet créé': colors.success, 'Abandonnée': colors.inkFaint }
const FILTRES = [
  { id: 'actives', label: 'En cours', statuts: STATUTS_ACTIFS },
  { id: 'gagnees', label: 'Projet créé', statuts: ['Projet créé'] },
  { id: 'abandonnees', label: 'Abandonnées', statuts: ['Abandonnée'] },
  { id: 'toutes', label: 'Toutes', statuts: STATUTS_OPPORTUNITE },
]
const VIDE = { titre: '', client_id: '', prospect: '', contact: '', montant_estime: '', date_relance: '', notes: '' }

export default function Opportunites() {
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const [ops, setOps] = useState([])
  const [clients, setClients] = useState([])
  const [loading, setLoading] = useState(true)
  const [erreur, setErreur] = useState('')
  const [tableAbsente, setTableAbsente] = useState(false)
  const [filtre, setFiltre] = useState('actives')
  const [search, setSearch] = useState('')
  const [form, setForm] = useState(null) // { ...VIDE, id? } : création ou modification
  const [busy, setBusy] = useState(null)
  // « Créer le projet » d'une piste sans client : panneau sous la ligne pour
  // créer le client sur place (pré-rempli avec le prospect) ou en choisir
  // un existant, sans quitter la page. { id, clientExistant }
  const [conversion, setConversion] = useState(null)

  async function charger() {
    setLoading(true)
    const [{ data: o, error }, { data: c }] = await Promise.all([
      supabase.from('opportunites').select('*').is('deleted_at', null).order('created_at', { ascending: false }),
      supabase.from('clients').select('id, nom').is('deleted_at', null).order('nom'),
    ])
    setTableAbsente(!!error && /opportunites/.test(error.message || ''))
    if (error && !/opportunites/.test(error.message || '')) setErreur(error.message)
    setOps(o || []); setClients(c || [])
    setLoading(false)
  }
  useEffect(() => { const t = setTimeout(charger, 0); return () => clearTimeout(t) }, [])

  async function enregistrer() {
    const titre = (form.titre || '').trim()
    if (!titre) { setErreur('Donne un titre à l\'opportunité (ex. « Réfection hall R+2 »).'); return }
    setBusy('form'); setErreur('')
    const ligne = {
      titre,
      client_id: form.client_id || null,
      prospect: form.client_id ? null : ((form.prospect || '').trim() || null),
      contact: (form.contact || '').trim() || null,
      montant_estime: form.montant_estime === '' || form.montant_estime == null ? null : Number(String(form.montant_estime).replace(/\s/g, '').replace(',', '.')) || null,
      date_relance: form.date_relance || null,
      notes: (form.notes || '').trim() || null,
    }
    const { error } = form.id
      ? await supabase.from('opportunites').update(ligne).eq('id', form.id)
      : await supabase.from('opportunites').insert([ligne])
    setBusy(null)
    if (error) { setErreur('Non enregistré : ' + error.message); return }
    setForm(null)
    charger()
  }

  async function changerStatut(op, statut) {
    const { error } = await supabase.from('opportunites').update({ statut }).eq('id', op.id)
    if (error) { setErreur(error.message); return }
    setOps(prev => prev.map(o => (o.id === op.id ? { ...o, statut } : o)))
  }

  async function supprimer(op) {
    if (!window.confirm('Supprimer l\'opportunité « ' + op.titre + ' » ?')) return
    const { error } = await supabase.from('opportunites').update({ deleted_at: new Date().toISOString() }).eq('id', op.id)
    if (error) { setErreur(error.message); return }
    setOps(prev => prev.filter(o => o.id !== op.id))
  }

  // Transforme la piste en projet (brouillon) : client existant, ou client
  // créé à partir du prospect si Louis le confirme ; les notes et le
  // contact suivent dans les notes du projet.
  // Clic sur « Créer le projet » : directement si la piste a déjà un client
  // (ou si le prospect porte exactement le nom d'un client existant),
  // sinon ouverture du panneau de création du client.
  function demanderProjet(op) {
    setErreur('')
    if (op.client_id) { creerProjet(op, op.client_id); return }
    const existant = op.prospect && clients.find(c => c.nom.trim().toLowerCase() === op.prospect.trim().toLowerCase())
    if (existant) { creerProjet(op, existant.id); return }
    setConversion({ id: op.id, clientExistant: '' })
  }

  // Crée le projet (brouillon) avec le client choisi ou créé (ou sans client)
  // ; notes, contact et montant estimé suivent dans les notes du projet.
  async function creerProjet(op, clientId) {
    setBusy(op.id); setErreur('')
    const notes = [op.notes, op.contact ? 'Contact : ' + op.contact : null, op.montant_estime ? 'Montant estimé (opportunité) : ' + fmt(op.montant_estime) + ' HT' : null].filter(Boolean).join('\n')
    const { data: projet, error } = await supabase.from('projets').insert([{
      nom: op.titre, client_id: clientId || null, statut: 'Brouillon', taux_tva: 20, montant_ht: 0, notes: notes || null,
    }]).select('id').single()
    if (error) { setErreur('Projet non créé : ' + error.message); setBusy(null); return }
    await supabase.from('opportunites').update({ statut: 'Projet créé', projet_id: projet.id, ...(clientId && !op.client_id ? { client_id: clientId, prospect: null } : {}) }).eq('id', op.id)
    setBusy(null)
    navigate('/projets/' + projet.id)
  }

  const page = { padding: isMobile ? '28px 18px 60px' : '48px 40px 80px', fontFamily: fonts.display, color: colors.ink, maxWidth: 1180, margin: '0 auto' }
  const aujourdhui = aujourdhuiIso()
  const statutsFiltre = FILTRES.find(f => f.id === filtre).statuts
  const terme = search.trim().toLowerCase()
  const visibles = trierOpportunites(ops.filter(op => statutsFiltre.includes(op.statut) && (!terme
    || [op.titre, nomTiers(op, clients), op.contact, op.notes].some(v => (v || '').toLowerCase().includes(terme)))), aujourdhui)
  const actives = ops.filter(op => STATUTS_ACTIFS.includes(op.statut))
  const nbARelancer = actives.filter(op => aRelancer(op, aujourdhui)).length
  const totalEstime = actives.reduce((s, op) => s + (Number(op.montant_estime) || 0), 0)

  return (
    <div style={page}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 28, gap: 14, flexWrap: 'wrap' }}>
        <div>
          <p style={eyebrow}>Partenaires Particuliers</p>
          <h1 style={{ margin: '14px 0 0', fontSize: isMobile ? 26 : 34, fontWeight: 700, letterSpacing: '-0.015em' }}>Opportunités</h1>
          {!loading && !tableAbsente && (
            <div style={{ fontSize: 13, color: colors.inkMuted, marginTop: 8 }}>
              {actives.length} piste{actives.length > 1 ? 's' : ''} en cours{totalEstime ? ' · ' + fmt(totalEstime) + ' HT estimés' : ''}
              {nbARelancer > 0 && <span style={{ color: colors.danger }}> · {nbARelancer} à relancer</span>}
            </div>
          )}
        </div>
        {!form && !tableAbsente && <button onClick={() => { setForm({ ...VIDE }); setErreur('') }} style={btnPrimary}>+ Nouvelle opportunité</button>}
      </div>

      {tableAbsente && (
        <div style={{ borderLeft: '2px solid ' + colors.warning, padding: '10px 14px', marginBottom: 24, fontSize: 13 }}>
          L'onglet est prêt, mais la base n'a pas encore sa table : lance <code>sql/opportunites_migration.sql</code> dans Supabase (SQL Editor).
        </div>
      )}
      {erreur && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 20, fontSize: 13 }}>{erreur}</div>}

      {form && (
        <div style={{ border: '1px solid ' + colors.line, padding: isMobile ? 16 : 22, marginBottom: 32, display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 16 }}>
          <div style={{ gridColumn: '1 / -1' }}>
            <label style={fieldLabel}>Titre *</label>
            <input autoFocus value={form.titre} onChange={e => setForm(f => ({ ...f, titre: e.target.value }))} placeholder="Ex : Réfection du hall R+2, appel du gestionnaire" style={inputUnderline} />
          </div>
          <div>
            <label style={fieldLabel}>Client</label>
            <SelecteurClient clients={clients} value={form.client_id} libelleVide="— Prospect (pas encore client) —"
              initialCreation={{ nom: form.prospect, contact: form.contact }}
              onChange={client_id => setForm(f => ({ ...f, client_id }))}
              onCree={c => setClients(prev => [...prev, c].sort((a, b) => a.nom.localeCompare(b.nom, 'fr')))}
              inputStyle={inputUnderline} />
          </div>
          {!form.client_id ? (
            <div>
              <label style={fieldLabel}>Nom du prospect</label>
              <input value={form.prospect} onChange={e => setForm(f => ({ ...f, prospect: e.target.value }))} placeholder="Société ou personne" style={inputUnderline} />
            </div>
          ) : <div />}
          <div>
            <label style={fieldLabel}>Contact</label>
            <input value={form.contact} onChange={e => setForm(f => ({ ...f, contact: e.target.value }))} placeholder="Nom, téléphone, email..." style={inputUnderline} />
          </div>
          <div style={{ display: 'flex', gap: 16 }}>
            <div style={{ flex: 1 }}>
              <label style={fieldLabel}>Montant estimé HT</label>
              <input value={form.montant_estime ?? ''} onChange={e => setForm(f => ({ ...f, montant_estime: e.target.value }))} inputMode="decimal" placeholder="15000" style={inputUnderline} />
            </div>
            <div style={{ flex: 1 }}>
              <label style={fieldLabel}>Relancer le</label>
              <input type="date" value={form.date_relance || ''} onChange={e => setForm(f => ({ ...f, date_relance: e.target.value }))} style={inputUnderline} />
            </div>
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label style={fieldLabel}>Notes</label>
            <textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={3} placeholder="Ce qui est demandé, contexte, prochaine étape..." style={{ ...inputUnderline, resize: 'vertical', fontFamily: fonts.display }} />
          </div>
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <button onClick={() => { setForm(null); setErreur('') }} style={btnGhost}>Annuler</button>
            <button onClick={enregistrer} disabled={busy === 'form'} style={{ ...btnPrimary, opacity: busy === 'form' ? 0.6 : 1 }}>{busy === 'form' ? 'Enregistrement...' : form.id ? 'Enregistrer' : 'Ajouter'}</button>
          </div>
        </div>
      )}

      {!tableAbsente && (
        <div style={{ display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap', marginBottom: 20, borderBottom: '1px solid ' + colors.line, paddingBottom: 16 }}>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            {FILTRES.map(f => (
              <button key={f.id} onClick={() => setFiltre(f.id)} style={{ ...quietLink, fontSize: 13, color: filtre === f.id ? colors.ink : colors.inkFaint, fontWeight: filtre === f.id ? 600 : 400, borderBottomColor: filtre === f.id ? colors.ink : 'transparent' }}>
                {f.label} ({ops.filter(o => f.statuts.includes(o.statut)).length})
              </button>
            ))}
          </div>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Rechercher..." style={{ ...inputUnderline, flex: '1 1 200px', width: 'auto', marginLeft: 'auto', maxWidth: 320 }} />
        </div>
      )}

      {loading ? <div style={{ textAlign: 'center', padding: 60, color: colors.inkFaint, fontSize: 13 }}>Chargement...</div>
        : !tableAbsente && visibles.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '50px 20px', color: colors.inkFaint, borderBottom: '1px solid ' + colors.line }}>
            <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6, color: colors.ink }}>Aucune opportunité ici</div>
            <div style={{ fontSize: 13 }}>Note chaque nouvelle piste dès qu'elle arrive — un appel, un mail, une visite — avec une date de relance.</div>
          </div>
        ) : visibles.map(op => {
          const relance = aRelancer(op, aujourdhui)
          const tiers = nomTiers(op, clients)
          return (
            <div key={op.id} style={{ borderBottom: '1px solid ' + colors.line, padding: '16px 0', display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: isMobile ? 10 : 20, alignItems: isMobile ? 'stretch' : 'flex-start' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 15 }}>{op.titre}</div>
                <div style={{ fontSize: 12, color: colors.inkMuted, marginTop: 3 }}>
                  {tiers || 'Sans client'}{!op.client_id && op.prospect ? ' (prospect)' : ''}
                  {op.contact ? ' · ' + op.contact : ''}
                </div>
                {op.notes && <div style={{ fontSize: 12.5, color: colors.inkMuted, marginTop: 6, whiteSpace: 'pre-line', maxWidth: 640 }}>{op.notes}</div>}
                <div style={{ fontSize: 11, color: colors.inkFaint, marginTop: 6 }}>
                  Notée le {fmtDate(op.created_at)}{op.created_by_email ? ' par ' + op.created_by_email.split('@')[0] : ''}
                </div>
                {conversion?.id === op.id && (
                  <div style={{ marginTop: 14, maxWidth: 560 }}>
                    <div style={{ fontSize: 13, marginBottom: 10 }}>
                      {op.prospect ? <>« {op.prospect} » n'est pas encore client : crée-le ici, le projet suivra.</> : <>Cette piste n'a pas de client : crée-le ici ou choisis-en un.</>}
                    </div>
                    <ClientRapide clients={clients} inputStyle={inputUnderline} libelleBouton="Créer le client et le projet"
                      initial={{ nom: op.prospect || '', contact: op.contact || '' }}
                      onCree={c => { if (!clients.some(x => x.id === c.id)) setClients(prev => [...prev, c]); setConversion(null); creerProjet(op, c.id) }}
                      onAnnuler={() => setConversion(null)} />
                    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 12, fontSize: 12.5 }}>
                      <span style={{ color: colors.inkMuted }}>ou</span>
                      <select value={conversion.clientExistant} onChange={e => setConversion(cv => ({ ...cv, clientExistant: e.target.value }))} style={{ ...inputUnderline, width: 'auto', minWidth: 200, cursor: 'pointer' }}>
                        <option value=''>Choisir un client existant…</option>
                        {clients.map(c => <option key={c.id} value={c.id}>{c.nom}</option>)}
                      </select>
                      <button onClick={() => { const id = conversion.clientExistant; setConversion(null); creerProjet(op, id) }} disabled={!conversion.clientExistant} style={{ ...quietLink, opacity: conversion.clientExistant ? 1 : 0.4 }}>Créer le projet</button>
                      <button onClick={() => { setConversion(null); creerProjet(op, null) }} style={{ ...quietLink, color: colors.inkFaint, borderBottomColor: colors.inkFaint }}>Créer sans client</button>
                    </div>
                  </div>
                )}
              </div>
              <div style={{ width: isMobile ? 'auto' : 150, textAlign: isMobile ? 'left' : 'right', flexShrink: 0 }}>
                <div style={{ fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums', fontSize: 14 }}>{op.montant_estime ? fmt(op.montant_estime) : '—'}</div>
                {op.date_relance && (
                  <div style={{ fontSize: 11.5, marginTop: 4, color: relance ? colors.danger : colors.inkMuted }}>
                    {relance ? 'À relancer depuis le ' : 'Relance le '}{fmtDate(op.date_relance)}
                  </div>
                )}
              </div>
              <div style={{ width: isMobile ? 'auto' : 220, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 8, alignItems: isMobile ? 'flex-start' : 'flex-end' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={marker(MARQUEUR[op.statut])} />
                  {op.statut === 'Projet créé' ? (
                    <span style={{ fontSize: 12.5 }}>Projet créé</span>
                  ) : (
                    <select value={op.statut} onChange={e => changerStatut(op, e.target.value)} style={{ ...inputUnderline, width: 'auto', padding: '2px', fontSize: 12.5, cursor: 'pointer' }}>
                      {STATUTS_OPPORTUNITE.filter(s => s !== 'Projet créé').map(s => <option key={s}>{s}</option>)}
                    </select>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', justifyContent: isMobile ? 'flex-start' : 'flex-end' }}>
                  {op.projet_id ? (
                    <button onClick={() => navigate('/projets/' + op.projet_id)} style={{ ...quietLink, color: colors.success, borderBottomColor: colors.success }}>Voir le projet</button>
                  ) : op.statut !== 'Abandonnée' && (
                    <button onClick={() => demanderProjet(op)} disabled={busy === op.id} style={{ ...quietLink, color: colors.ink, borderBottomColor: colors.ink }}>{busy === op.id ? 'Création...' : 'Créer le projet'}</button>
                  )}
                  <button onClick={() => { setForm({ ...VIDE, ...op, client_id: op.client_id || '', prospect: op.prospect || '', contact: op.contact || '', notes: op.notes || '', date_relance: op.date_relance || '', montant_estime: op.montant_estime ?? '' }); setErreur(''); window.scrollTo({ top: 0, behavior: 'smooth' }) }} style={quietLink}>Modifier</button>
                  <button onClick={() => supprimer(op)} style={{ ...quietLink, color: colors.inkFaint, borderBottomColor: colors.inkFaint }}>Supprimer</button>
                </div>
              </div>
            </div>
          )
        })}
    </div>
  )
}
