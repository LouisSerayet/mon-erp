import { useState } from 'react'
import { colors, fonts, quietLink } from '../lib/theme'
import { fmtEUR as fmt, fmtDateFr as fmtDate } from '../lib/calculs'

// Suivi des avenants d'un projet signé (onglet Lignes de ProjetDetail.jsx) —
// voir lib/avenants.js pour le principe. Trois choses ici :
//   * le bandeau « Avenant en attente » dès que les lignes enregistrées ne
//     correspondent plus au dernier montant signé, avec le détail des
//     changements, le PDF d'avenant à envoyer au client et le bouton de
//     validation ;
//   * la modale de validation (document signé obligatoire, comme pour le
//     passage en « Devis signé ») ;
//   * l'historique des versions validées (devis signé puis avenants).
// Toute l'écriture en base reste dans ProjetDetail.jsx (onValider) : ce
// composant ne fait qu'afficher et collecter la saisie.

const fieldLabel = { display: 'block', fontSize: 11, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 6 }
const btnPrimary = { background: colors.ink, color: colors.surface, border: 'none', padding: '9px 18px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }
const btnGhost = { background: 'none', color: colors.inkMuted, border: '1px solid ' + colors.line, padding: '9px 16px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }
const mono = { fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }

const signe = n => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n))

function ListeChangements({ titre, lignes, rendu }) {
  if (!lignes?.length) return null
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ fontSize: 11, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 4 }}>{titre}</div>
      {lignes.map(l => (
        <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12.5, padding: '3px 0', borderBottom: '1px solid ' + colors.line }}>
          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            {l.numero && <span style={{ color: colors.inkFaint, marginRight: 6 }}>{l.numero}</span>}
            {l.designation || '(sans désignation)'}
          </span>
          <span style={{ ...mono, whiteSpace: 'nowrap', flexShrink: 0 }}>{rendu(l)}</span>
        </div>
      ))}
    </div>
  )
}

export function DetailChangements({ detail }) {
  const qtePu = l => (l.qte ?? 0) + ' ' + (l.unite || '') + ' × ' + fmt(l.prix_unit_ht)
  return (
    <>
      <ListeChangements titre="Ajouts" lignes={detail.ajouts} rendu={l => signe(l.total_ht)} />
      <ListeChangements titre="Suppressions" lignes={detail.suppressions} rendu={l => signe(-l.total_ht)} />
      <ListeChangements titre="Modifications" lignes={detail.modifications}
        rendu={l => <>{qtePu(l.avant || {})} → {qtePu(l)} <strong style={{ marginLeft: 6 }}>{signe(l.ecart)}</strong></>} />
      {detail.remiseModifiee && (
        <div style={{ marginTop: 10, fontSize: 12.5 }}>
          Remise exceptionnelle : {fmt(detail.remiseAvant)} avant, <strong>{fmt(detail.remiseApres)}</strong> maintenant
        </div>
      )}
    </>
  )
}

export function SuiviAvenants({ comparaison, avenants, prochainNumero, lignesNonSauvegardees, isMobile, onApercuAvenant, onApercuDocument, onValider }) {
  const [detailOuvert, setDetailOuvert] = useState(false)
  const [historiqueOuvert, setHistoriqueOuvert] = useState(false)
  const [modaleOuverte, setModaleOuverte] = useState(false)
  const [fichier, setFichier] = useState(null)
  const [description, setDescription] = useState('')
  const [erreur, setErreur] = useState('')
  const [busy, setBusy] = useState(false)

  if (!comparaison) return null
  const enAttente = comparaison.enAttente
  const nbChangements = comparaison.ajouts.length + comparaison.suppressions.length + comparaison.modifications.length + (comparaison.remiseModifiee ? 1 : 0)
  // Historique des versions validées : sous le détail quand un avenant est
  // en attente, sinon derrière le lien « Historique ».
  const afficherHistorique = avenants.length > 0 && (enAttente ? detailOuvert : historiqueOuvert)

  async function confirmer() {
    if (busy) return
    setErreur('')
    if (lignesNonSauvegardees > 0) { setErreur('Enregistre d\'abord les lignes modifiées (bouton « Enregistrer » en bas de l\'onglet) : l\'avenant porte sur les lignes enregistrées.'); return }
    if (!fichier) { setErreur('Joins l\'avenant signé par le client (PDF ou photo).'); return }
    setBusy(true)
    const err = await onValider({ fichier, description: description.trim() })
    setBusy(false)
    if (err) { setErreur(err); return }
    setModaleOuverte(false); setFichier(null); setDescription(''); setDetailOuvert(false)
  }

  return (
    <div style={{ marginBottom: 16 }}>
      {enAttente ? (
        <div style={{ borderLeft: '3px solid ' + colors.warning, background: colors.warningBg, padding: '12px 16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 13, color: colors.ink, minWidth: 0 }}>
              <strong>Avenant n°{prochainNumero} en attente de validation</strong>
              {' · '}<span style={{ ...mono, fontWeight: 600, color: comparaison.ecart < 0 ? colors.danger : colors.warning }}>{signe(comparaison.ecart)} HT</span>
              <div style={{ fontSize: 12, color: colors.inkMuted, marginTop: 3 }}>
                Montant signé : <span style={mono}>{fmt(comparaison.montantSigne)}</span>
                {' → '}lignes actuelles : <span style={mono}>{fmt(comparaison.nouveauMontant)}</span>
                {' · '}{nbChangements} changement{nbChangements > 1 ? 's' : ''}.
                {' '}Tant que l'avenant n'est pas validé, la facturation reste limitée au montant signé.
              </div>
            </div>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
              <button onClick={() => setDetailOuvert(v => !v)} style={quietLink}>{detailOuvert ? 'Masquer le détail' : 'Voir le détail'}</button>
              <button onClick={() => onApercuAvenant('fr')} style={quietLink}>PDF FR</button>
              <button onClick={() => onApercuAvenant('en')} style={quietLink}>PDF EN</button>
              <button onClick={() => { setErreur(''); setModaleOuverte(true) }} style={{ ...btnPrimary, padding: '7px 14px', fontSize: 12 }}>Valider l'avenant</button>
            </div>
          </div>
          {detailOuvert && <div style={{ marginTop: 8 }}><DetailChangements detail={comparaison} /></div>}
        </div>
      ) : (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 12, color: colors.inkMuted, borderLeft: '2px solid ' + colors.line, padding: '6px 12px' }}>
          <span>
            Devis signé{avenants.length > 1 ? ' + ' + (avenants.length - 1) + ' avenant' + (avenants.length > 2 ? 's' : '') : ''} · montant signé{' '}
            <span style={{ ...mono, color: colors.ink, fontWeight: 600 }}>{fmt(comparaison.montantSigne)}</span>.
            {' '}Toute modification des lignes devra être validée par un avenant.
          </span>
          <button onClick={() => setHistoriqueOuvert(v => !v)} style={quietLink}>{historiqueOuvert ? 'Masquer l\'historique' : 'Historique'}</button>
        </div>
      )}

      {afficherHistorique && (
        <div style={{ marginTop: 10, fontSize: 12.5 }}>
          <div style={{ fontSize: 11, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 4 }}>Versions validées</div>
          {avenants.map(a => (
            <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: '5px 0', borderBottom: '1px solid ' + colors.line }}>
              <span>
                <strong>{a.numero === 0 ? 'Devis signé' : 'Avenant n°' + a.numero}</strong>
                <span style={{ color: colors.inkMuted }}> · {fmtDate(a.valide_le)}{a.valide_par && a.valide_par !== 'système' ? ' par ' + a.valide_par : ''}</span>
                {a.description && <span style={{ color: colors.inkMuted }}> · {a.description}</span>}
              </span>
              <span style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                {a.numero > 0 && <span style={{ ...mono, color: a.ecart_ht < 0 ? colors.danger : colors.success }}>{signe(Number(a.ecart_ht) || 0)}</span>}
                <span style={{ ...mono, fontWeight: 600 }}>{fmt(a.montant_ht)}</span>
                {a.numero > 0 && a.detail && <button onClick={() => onApercuAvenant('fr', a)} style={{ ...quietLink, fontSize: 11 }}>PDF</button>}
                {a.fichier_path && <button onClick={() => onApercuDocument(a)} style={{ ...quietLink, fontSize: 11 }}>Document signé</button>}
              </span>
            </div>
          ))}
        </div>
      )}

      {modaleOuverte && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(23,24,26,0.5)', zIndex: 200, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center' }}>
          <div style={{ background: colors.surface, padding: isMobile ? 20 : 28, width: isMobile ? '100%' : 540, maxWidth: '100%', maxHeight: '90vh', overflow: 'auto', boxSizing: 'border-box', border: '1px solid ' + colors.line }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 600 }}>Valider l'avenant n°{prochainNumero}</h3>
            <p style={{ fontSize: 13, color: colors.inkMuted, margin: '0 0 14px' }}>
              Le montant signé passe de <span style={mono}>{fmt(comparaison.montantSigne)}</span> à <strong style={mono}>{fmt(comparaison.nouveauMontant)}</strong> HT
              {' '}(<span style={{ ...mono, color: comparaison.ecart < 0 ? colors.danger : colors.success }}>{signe(comparaison.ecart)}</span>).
              Les lignes actuelles deviennent la nouvelle référence signée.
            </p>
            <div style={{ maxHeight: 220, overflow: 'auto', marginBottom: 16 }}><DetailChangements detail={comparaison} /></div>
            {erreur && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 14, fontSize: 13 }}>{erreur}</div>}
            <div style={{ marginBottom: 14 }}>
              <label style={fieldLabel} htmlFor="avenant-fichier">Avenant signé par le client *</label>
              <input id="avenant-fichier" type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={e => setFichier(e.target.files[0] || null)} style={{ fontSize: 13, fontFamily: fonts.display }} />
              {fichier && <div style={{ fontSize: 12, color: colors.success, marginTop: 6 }}>{fichier.name}</div>}
            </div>
            <div style={{ marginBottom: 18 }}>
              <label style={fieldLabel} htmlFor="avenant-objet">Objet (facultatif)</label>
              <input id="avenant-objet" value={description} onChange={e => setDescription(e.target.value)} placeholder="Ex : ajout d'un second écran de contrôle"
                style={{ width: '100%', padding: '8px 2px', background: 'transparent', border: 'none', borderBottom: '1px solid ' + colors.line, fontSize: 13, boxSizing: 'border-box', fontFamily: fonts.display, color: colors.ink }} />
              <div style={{ fontSize: 11, color: colors.inkFaint, marginTop: 4 }}>Repris sur le PDF de l'avenant et dans l'historique.</div>
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => { setModaleOuverte(false); setErreur('') }} disabled={busy} style={btnGhost}>Annuler</button>
              <button onClick={confirmer} disabled={busy} style={{ ...btnPrimary, opacity: busy ? 0.6 : 1, cursor: busy ? 'default' : 'pointer' }}>{busy ? 'Validation...' : 'Valider l\'avenant'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
