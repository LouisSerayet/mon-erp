import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { colors, fonts, quietLink } from '../lib/theme'
import { batimentsDuClient, libelleBatiment } from '../lib/batiments'

// Choix du bâtiment d'un projet (voir sql/batiments_migration.sql et
// lib/batiments.js) : les bâtiments du client choisi, plus « + Nouveau
// bâtiment… » pour en créer un sans quitter le formulaire (nom + adresse).
// Utilisé à la création d'un projet (Projets.jsx) et dans « Modifier les
// infos » d'un projet (ProjetDetail.jsx).
//
// `batiments` = tous les bâtiments chargés ; `clientId` = client du projet
// (sans client, pas de bâtiment possible) ; `value` / `onChange(id, bat)` ;
// `onCree(bat)` pour que la page ajoute le nouveau bâtiment à sa liste.
const NOUVEAU = '__nouveau__'

export function SelecteurBatiment({ batiments, clientId, value, onChange, onCree, style, inputStyle }) {
  const [creation, setCreation] = useState(null) // { nom, adresse } pendant la création
  const [busy, setBusy] = useState(false)
  const [erreur, setErreur] = useState('')
  const liste = batimentsDuClient(batiments, clientId)

  if (!clientId) {
    return <div style={{ fontSize: 12, color: colors.inkFaint, padding: '8px 2px', ...style }}>Choisis d'abord le client.</div>
  }

  async function creer() {
    const nom = (creation?.nom || '').trim()
    if (!nom) { setErreur('Donne un nom au bâtiment (ex. « 112 La Boétie »).'); return }
    if (liste.some(b => b.nom.trim().toLowerCase() === nom.toLowerCase())) { setErreur('Ce client a déjà un bâtiment « ' + nom + ' ».'); return }
    setBusy(true); setErreur('')
    const { data, error } = await supabase.from('batiments')
      .insert([{ client_id: clientId, nom, adresse: (creation.adresse || '').trim() || null }])
      .select().single()
    setBusy(false)
    if (error) { setErreur('Bâtiment non créé : ' + error.message); return }
    onCree?.(data)
    onChange(data.id, data)
    setCreation(null)
  }

  if (creation) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, ...style }}>
        <input autoFocus value={creation.nom} onChange={e => setCreation(c => ({ ...c, nom: e.target.value }))}
          placeholder="Nom du bâtiment (ex. 112 La Boétie, Cœur Défense)" style={inputStyle} />
        <input value={creation.adresse} onChange={e => setCreation(c => ({ ...c, adresse: e.target.value }))}
          placeholder="Adresse (facultatif)" style={inputStyle}
          onKeyDown={e => { if (e.key === 'Enter') creer() }} />
        {erreur && <div style={{ fontSize: 12, color: colors.danger }}>{erreur}</div>}
        <div style={{ display: 'flex', gap: 16 }}>
          <button type="button" onClick={creer} disabled={busy} style={{ ...quietLink, fontSize: 12 }}>{busy ? 'Création...' : 'Créer le bâtiment'}</button>
          <button type="button" onClick={() => { setCreation(null); setErreur('') }} style={{ ...quietLink, fontSize: 12, color: colors.inkFaint, borderBottomColor: colors.inkFaint }}>Annuler</button>
        </div>
      </div>
    )
  }

  // Le choix « + Nouveau bâtiment… » dans la liste ne réagissait pas dans
  // Safari pour Louis (déc. 2026) : un lien visible à côté de la liste fait
  // la même chose, sans dépendre du menu déroulant.
  const ouvrirCreation = () => { setErreur(''); setCreation({ nom: '', adresse: '' }) }
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14, ...style }}>
      <select value={value || ''} onChange={e => {
        if (e.target.value === NOUVEAU) { ouvrirCreation(); return }
        onChange(e.target.value, liste.find(b => b.id === e.target.value) || null)
      }} style={{ cursor: 'pointer', fontFamily: fonts.display, ...inputStyle, flex: 1, minWidth: 0 }}>
        <option value=''>{liste.length ? '— Aucun bâtiment —' : '— Aucun bâtiment pour ce client —'}</option>
        {liste.map(b => <option key={b.id} value={b.id}>{libelleBatiment(b)}</option>)}
        <option value={NOUVEAU}>+ Nouveau bâtiment…</option>
      </select>
      <button type="button" onClick={ouvrirCreation} style={{ ...quietLink, fontSize: 12, whiteSpace: 'nowrap', flexShrink: 0, marginBottom: 6 }}>+ Nouveau bâtiment</button>
    </div>
  )
}
