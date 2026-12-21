import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { colors, fonts, quietLink } from '../lib/theme'

// Création d'un client sans quitter la page (demandé par Louis, déc. 2026 :
// « éviter de sortir et devoir tout recommencer »). Mêmes champs de base
// que la fiche client (Clients.jsx) ; le reste (conditions de paiement,
// contacts multiples...) se complète ensuite dans l'onglet Clients.
//
// `initial` pré-remplit le formulaire (ex. le nom d'un prospect),
// `onCree(client)` reçoit le client créé, `onAnnuler()` referme.
export function ClientRapide({ initial = {}, clients = [], onCree, onAnnuler, inputStyle, libelleBouton = 'Créer le client' }) {
  const [f, setF] = useState({ nom: '', contact: '', email: '', telephone: '', rue: '', code_postal: '', ville: '', ...initial })
  const [busy, setBusy] = useState(false)
  const [erreur, setErreur] = useState('')
  const champ = (cle, placeholder, extra = {}) => (
    <input value={f[cle] || ''} onChange={e => setF(p => ({ ...p, [cle]: e.target.value }))} placeholder={placeholder}
      style={{ ...inputStyle, ...extra }} />
  )

  async function creer() {
    const nom = (f.nom || '').trim()
    if (!nom) { setErreur('Le nom du client est obligatoire.'); return }
    const existant = clients.find(c => (c.nom || '').trim().toLowerCase() === nom.toLowerCase())
    if (existant) { onCree?.(existant); return } // déjà client : on le reprend tel quel
    setBusy(true); setErreur('')
    const ligne = { nom, pays: 'FR' }
    for (const k of ['contact', 'email', 'telephone', 'rue', 'code_postal', 'ville']) if ((f[k] || '').trim()) ligne[k] = f[k].trim()
    const { data, error } = await supabase.from('clients').insert([ligne]).select('id, nom').single()
    setBusy(false)
    if (error) { setErreur('Client non créé : ' + error.message); return }
    onCree?.(data)
  }

  return (
    <div style={{ border: '1px solid ' + colors.line, background: colors.bg, padding: 14, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 14px' }}>
      <div style={{ gridColumn: '1 / -1', fontSize: 11, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '.06em' }}>Nouveau client</div>
      <div style={{ gridColumn: '1 / -1' }}>{champ('nom', 'Nom du client *')}</div>
      {champ('contact', 'Contact (nom)')}
      {champ('telephone', 'Téléphone')}
      <div style={{ gridColumn: '1 / -1' }}>{champ('email', 'Email')}</div>
      <div style={{ gridColumn: '1 / -1' }}>{champ('rue', 'Rue')}</div>
      {champ('code_postal', 'Code postal')}
      {champ('ville', 'Ville')}
      {erreur && <div style={{ gridColumn: '1 / -1', fontSize: 12, color: colors.danger }}>{erreur}</div>}
      <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 16, marginTop: 4 }}>
        <button type="button" onClick={creer} disabled={busy} style={{ ...quietLink, fontSize: 12.5, color: colors.ink, borderBottomColor: colors.ink }}>{busy ? 'Création...' : libelleBouton}</button>
        {onAnnuler && <button type="button" onClick={onAnnuler} style={{ ...quietLink, fontSize: 12.5, color: colors.inkFaint, borderBottomColor: colors.inkFaint }}>Annuler</button>}
      </div>
    </div>
  )
}

// Liste des clients + « + Nouveau client » qui ouvre ClientRapide sur place.
// `value`/`onChange(id, client)` comme un <select> ; `onCree(client)` pour
// que la page ajoute le client créé à sa liste.
const NOUVEAU = '__nouveau_client__'
export function SelecteurClient({ clients, value, onChange, onCree, inputStyle, libelleVide = '— Aucun —', initialCreation = {} }) {
  const [creation, setCreation] = useState(false)
  if (creation) {
    return (
      <ClientRapide initial={initialCreation} clients={clients} inputStyle={inputStyle}
        onCree={c => { setCreation(false); if (!clients.some(x => x.id === c.id)) onCree?.(c); onChange(c.id, c) }}
        onAnnuler={() => setCreation(false)} />
    )
  }
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14 }}>
      <select value={value || ''} onChange={e => {
        if (e.target.value === NOUVEAU) { setCreation(true); return }
        onChange(e.target.value, clients.find(c => c.id === e.target.value) || null)
      }} style={{ cursor: 'pointer', fontFamily: fonts.display, ...inputStyle, flex: 1, minWidth: 0 }}>
        <option value=''>{libelleVide}</option>
        {clients.map(c => <option key={c.id} value={c.id}>{c.nom}</option>)}
        <option value={NOUVEAU}>+ Nouveau client…</option>
      </select>
      <button type="button" onClick={() => setCreation(true)} style={{ ...quietLink, fontSize: 12, whiteSpace: 'nowrap', flexShrink: 0, marginBottom: 6 }}>+ Nouveau client</button>
    </div>
  )
}
