import { useEffect, useState } from 'react'
import JSZip from 'jszip'
import { supabase } from '../lib/supabase'
import { fmtEUR as fmt, fmtDateFr as fmtDate } from '../lib/calculs'
import { lienDocument } from '../lib/documents'
import { chargerPaiements, avecPaiements } from '../lib/paiements'
import { ENTREPRISE } from '../lib/entreprise'
import { colors, fonts, sectionTitle, quietLink } from '../lib/theme'
import { MAX_VIREMENTS, lignesAVirer, ibanValide, normaliserIban, formaterIban, ibansDansTexte, csvQonto, referenceVirement, nomPiece } from '../lib/virements'

// Préparation d'un virement groupé Qonto (demandé par Louis, déc. 2026) :
// on coche les factures fournisseurs à payer, l'ERP produit un ZIP avec le
// fichier CSV à déposer dans Qonto et les PDF des factures. Aucun paiement
// ne part d'ici — voir lib/virements.js.

const champ = {
  padding: '6px 2px', background: 'transparent', border: 'none', borderBottom: '1px solid ' + colors.line,
  fontSize: 12.5, boxSizing: 'border-box', fontFamily: fonts.mono, color: colors.ink,
}
const btnPrimary = { background: colors.ink, color: colors.surface, border: 'none', padding: '10px 20px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }
const cellule = { padding: '12px 14px 12px 0', verticalAlign: 'top' }
const petit = { fontSize: 11, marginTop: 4 }

const jourLocal = (decalage = 0) => {
  const d = new Date(); d.setDate(d.getDate() + decalage)
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

const estPdf = f => /\.pdf$/i.test(f.fichier_path || '')

export function VirementGroupe({ onFermer }) {
  const [factures, setFactures] = useState([])
  const [loading, setLoading] = useState(true)
  const [erreur, setErreur] = useState('')
  const [resume, setResume] = useState(null) // { nb, total, sansPiece: [] }
  const [selection, setSelection] = useState(() => new Set())
  const [montants, setMontants] = useState({}) // { [factureId]: saisie } — montant TTC corrigé à la main
  const [ibans, setIbans] = useState({}) // { [fournisseurId]: saisie en cours }
  const [messagesIban, setMessagesIban] = useState({})
  const [busy, setBusy] = useState('')

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase.from('factures_frs')
        .select('*, projets(nom), fournisseurs(*), commandes(regime_tva)')
        .is('deleted_at', null).eq('statut', 'À payer')
      if (error) setErreur('Factures non chargées : ' + error.message)
      // Factures déjà payées en partie : seul le reste est à virer. Si les
      // paiements ne se chargent pas, on s'arrête plutôt que de trop payer.
      try {
        const { liste } = await chargerPaiements(supabase)
        setFactures(avecPaiements('factures_frs', data, liste))
      } catch (err) {
        setErreur('Paiements déjà faits non chargés : ' + err.message)
      }
      setLoading(false)
    })()
  }, [])

  // Les deux colonnes viennent de sql/virement_groupe_migration.sql.
  const migrationManquante = factures.length > 0 && !('virement_prepare_le' in factures[0])
  const lignes = lignesAVirer(factures)
  const montantDe = l => {
    const saisie = montants[l.facture.id]
    return saisie === undefined ? l.montant : Math.round((parseFloat(String(saisie).replace(/\s/g, '').replace(',', '.')) || 0) * 100) / 100
  }
  // Un IBAN en cours de modification bloque la facture : jamais de fichier
  // avec l'ancien compte.
  const prete = l => ibanValide(l.facture.fournisseurs?.iban) && ibans[l.facture.fournisseur_id] === undefined && montantDe(l) > 0
  const choisies = lignes.filter(l => selection.has(l.facture.id) && prete(l))
  const total = choisies.reduce((s, l) => s + montantDe(l), 0)
  const sansIban = [...new Map(lignes.map(l => l.facture.fournisseurs).filter(x => x && !ibanValide(x.iban)).map(x => [x.id, x])).values()]
  const aLire = sansIban.filter(x => lignes.some(l => l.facture.fournisseur_id === x.id && estPdf(l.facture)))

  function basculer(id) {
    setSelection(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  // Raccourcis : jamais les factures déjà mises dans un fichier — il faut
  // les cocher une par une, exprès.
  function choisir(jusquau) {
    setSelection(new Set(lignes
      .filter(l => prete(l) && !l.facture.virement_prepare_le && (!jusquau || (l.facture.date_echeance && l.facture.date_echeance <= jusquau)))
      .map(l => l.facture.id)))
  }

  const direIban = (fid, m) => setMessagesIban(prev => ({ ...prev, [fid]: m }))

  // Enregistre l'IBAN dans la fiche du fournisseur (page Fournisseurs).
  async function enregistrerIban(fournisseur, saisie, message = 'Ajouté à la fiche fournisseur.') {
    const iban = normaliserIban(saisie)
    if (!ibanValide(iban)) { direIban(fournisseur.id, 'IBAN invalide : vérifie la saisie.'); return }
    if (iban === normaliserIban(ENTREPRISE.banque.iban)) { direIban(fournisseur.id, 'C\'est ton propre IBAN.'); return }
    const { error } = await supabase.from('fournisseurs').update({ iban }).eq('id', fournisseur.id)
    if (error) { direIban(fournisseur.id, 'Non enregistré : ' + error.message); return }
    direIban(fournisseur.id, message)
    setIbans(prev => { const n = { ...prev }; delete n[fournisseur.id]; return n })
    setFactures(prev => prev.map(f => f.fournisseur_id === fournisseur.id ? { ...f, fournisseurs: { ...f.fournisseurs, iban } } : f))
  }

  // Saisie : enregistrée dès que l'IBAN est complet et valide.
  function saisirIban(fournisseur, valeur) {
    setIbans(prev => ({ ...prev, [fournisseur.id]: valeur }))
    direIban(fournisseur.id, '')
    if (ibanValide(valeur)) enregistrerIban(fournisseur, valeur)
  }

  // Lit l'IBAN imprimé sur les factures à payer des fournisseurs donnés et
  // l'ajoute à leur fiche (demandé par Louis). Seulement s'il n'y a qu'un
  // IBAN possible sur l'ensemble de leurs factures ; sinon, à choisir à la
  // main. Un IBAN déjà enregistré n'est jamais remplacé : un faux RIB sur
  // une facture est une fraude courante.
  async function lireIbans(fournisseurs) {
    if (busy) return
    setBusy('iban')
    for (const frs of fournisseurs) {
      direIban(frs.id, 'Lecture...')
      const pdfs = lignes.map(l => l.facture).filter(f => f.fournisseur_id === frs.id && estPdf(f))
      const trouves = new Set()
      let illisibles = 0
      for (const f of pdfs) {
        try {
          const { data: blob, error } = await supabase.storage.from('documents').download(f.fichier_path)
          if (error || !blob) throw new Error('facture introuvable')
          const { extractText, getDocumentProxy } = await import('unpdf')
          const { text } = await extractText(await getDocumentProxy(new Uint8Array(await blob.arrayBuffer())), { mergePages: true })
          ibansDansTexte(text, [ENTREPRISE.banque.iban]).forEach(x => trouves.add(x))
        } catch (err) {
          console.error('Lecture IBAN impossible', f.numero, err)
          illisibles++
        }
      }
      if (trouves.size === 1) await enregistrerIban(frs, [...trouves][0], 'Lu sur la facture et ajouté à la fiche : vérifie-le avant de payer.')
      else if (trouves.size > 1) direIban(frs.id, 'Plusieurs IBAN trouvés, colle le bon : ' + [...trouves].map(formaterIban).join(' ou '))
      else direIban(frs.id, illisibles ? 'Facture impossible à lire : saisis l\'IBAN.' : 'Aucun IBAN lisible sur la facture : saisis-le.')
    }
    setBusy('')
  }

  async function voirFacture(f) {
    // Onglet ouvert tout de suite : après l'attente du lien, Safari le bloque.
    const onglet = window.open('', '_blank')
    const lien = await lienDocument(f.fichier_path)
    if (!lien) { onglet?.close(); setErreur('Facture ' + (f.numero || '') + ' introuvable dans les documents.'); return }
    if (onglet) onglet.location.href = lien
  }

  async function telecharger() {
    if (busy || !choisies.length) return
    setErreur(''); setResume(null)
    if (choisies.length > MAX_VIREMENTS) { setErreur('Maximum ' + MAX_VIREMENTS + ' virements par fichier.'); return }
    const deja = choisies.filter(l => l.facture.virement_prepare_le)
    if (deja.length && !window.confirm(deja.length + ' facture(s) déjà mise(s) dans un fichier de virement : ' + deja.map(l => l.facture.numero || '—').join(', ') + '.\n\nLes payer à nouveau ?')) return
    setBusy('zip')
    try {
      const zip = new JSZip()
      const nomCsv = 'virement-qonto-' + jourLocal() + '.csv'
      zip.file(nomCsv, csvQonto(choisies.map(l => ({
        nom: l.facture.fournisseurs.nom, iban: l.facture.fournisseurs.iban, montant: montantDe(l), reference: referenceVirement(l.facture),
      }))))
      const noms = new Set(), sansPiece = []
      for (const l of choisies) {
        const f = l.facture
        const { data: blob } = f.fichier_path ? await supabase.storage.from('documents').download(f.fichier_path) : {}
        if (blob) zip.file('Factures/' + nomPiece(f, noms), blob)
        else sansPiece.push((f.fournisseurs.nom || '') + ' ' + (f.numero || ''))
      }
      const contenu = await zip.generateAsync({ type: 'blob' })

      // Marquées avant le téléchargement : si l'enregistrement échoue, aucun
      // fichier ne sort et rien ne risque d'être payé deux fois.
      const ids = choisies.map(l => l.facture.id), maintenant = new Date().toISOString()
      const { error } = await supabase.from('factures_frs').update({ virement_prepare_le: maintenant }).in('id', ids)
      if (error) throw error

      const url = URL.createObjectURL(contenu)
      const a = document.createElement('a')
      a.href = url; a.download = 'virement-qonto-' + jourLocal() + '.zip'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10000)

      setResume({ nb: choisies.length, total, sansPiece, nomCsv })
      setFactures(prev => prev.map(f => ids.includes(f.id) ? { ...f, virement_prepare_le: maintenant } : f))
      setSelection(new Set())
    } catch (err) {
      setErreur('Fichier non créé : ' + err.message)
    }
    setBusy('')
  }

  return (
    <div style={{ borderTop: '2px solid ' + colors.ink, borderBottom: '1px solid ' + colors.line, padding: '22px 0 26px', marginBottom: 36 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 16 }}>
        <h2 style={{ ...sectionTitle, margin: 0 }}>Virement groupé Qonto</h2>
        <button onClick={onFermer} style={quietLink}>Fermer</button>
      </div>
      <p style={{ color: colors.inkMuted, fontSize: 13, margin: '10px 0 18px', maxWidth: 720 }}>
        Coche les factures à payer. Tu obtiens un ZIP avec le fichier CSV à déposer dans Qonto et les factures en pièces jointes. Rien n'est payé ici : tu vérifies et valides dans Qonto.
      </p>

      {erreur && <div role="alert" style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 16, fontSize: 13 }}>{erreur}</div>}
      {resume && (
        <div style={{ borderLeft: '2px solid ' + colors.success, padding: '8px 12px', marginBottom: 16, fontSize: 13 }}>
          <strong>{resume.nb} virement{resume.nb > 1 ? 's' : ''} · {fmt(resume.total)}</strong> — ZIP téléchargé. Dans Qonto : Virement groupé → Télécharger un fichier → {resume.nomCsv}.
          {resume.sansPiece.length > 0 && <div style={{ color: colors.warning, marginTop: 4 }}>Sans pièce jointe dans le ZIP : {resume.sansPiece.join(', ')}.</div>}
        </div>
      )}

      {loading ? <div style={{ padding: 30, color: colors.inkFaint, fontSize: 13 }}>Chargement...</div>
        : migrationManquante ? <div style={{ borderLeft: '2px solid ' + colors.warning, padding: '8px 12px', fontSize: 13 }}>Il reste à exécuter <strong>sql/virement_groupe_migration.sql</strong> dans Supabase → SQL Editor, puis à recharger la page.</div>
        : lignes.length === 0 ? <div style={{ padding: '20px 0', color: colors.inkFaint, fontSize: 13 }}>Aucune facture fournisseur à payer.</div>
        : (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'baseline', marginBottom: 12, fontSize: 12 }}>
              <span style={{ color: colors.inkFaint }}>Cocher :</span>
              <button onClick={() => choisir(jourLocal())} style={quietLink}>Échues</button>
              <button onClick={() => choisir(jourLocal(7))} style={quietLink}>Échéance sous 7 jours</button>
              <button onClick={() => choisir(null)} style={quietLink}>Toutes</button>
              <button onClick={() => setSelection(new Set())} style={quietLink}>Aucune</button>
              {sansIban.length > 0 && <span style={{ color: colors.warning }}>{sansIban.length} fournisseur{sansIban.length > 1 ? 's' : ''} sans IBAN</span>}
              {aLire.length > 0 && <button onClick={() => lireIbans(aLire)} disabled={!!busy} style={quietLink}>{busy === 'iban' ? 'Lecture des factures...' : 'Lire les IBAN sur les factures'}</button>}
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', minWidth: 860, borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr>
                    {['', 'Fournisseur', 'Facture', 'Échéance', 'IBAN', 'À virer TTC'].map((h, i) => (
                      <th key={i} style={{ textAlign: i === 5 ? 'right' : 'left', fontWeight: 500, color: colors.inkFaint, fontSize: 11, textTransform: 'uppercase', letterSpacing: '.05em', padding: '10px 14px 10px 0', borderBottom: '1px solid ' + colors.line }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lignes.map(l => {
                    const f = l.facture, frs = f.fournisseurs
                    const ibanOk = ibanValide(frs?.iban), ok = prete(l)
                    const echue = f.date_echeance && f.date_echeance < jourLocal()
                    const nom = (frs?.nom || 'Sans fournisseur') + ' ' + (f.numero || '')
                    return (
                      <tr key={f.id} style={{ borderBottom: '1px solid ' + colors.line }}>
                        <td style={{ ...cellule, width: 28 }}>
                          <input type="checkbox" aria-label={'Payer ' + nom} checked={ok && selection.has(f.id)} disabled={!ok} onChange={() => basculer(f.id)} style={{ accentColor: colors.ink, cursor: ok ? 'pointer' : 'not-allowed' }} />
                        </td>
                        <td style={{ ...cellule, fontWeight: 500 }}>
                          {frs?.nom || '—'}
                          <div style={{ ...petit, color: colors.inkMuted, fontWeight: 400 }}>{f.projets?.nom || ''}</div>
                        </td>
                        <td style={cellule}>
                          {f.numero || '—'}
                          <div style={petit}>
                            {f.fichier_path ? <button onClick={() => voirFacture(f)} style={{ ...quietLink, fontSize: 11 }}>Voir la facture</button> : <span style={{ color: colors.warning }}>Pas de pièce jointe</span>}
                          </div>
                          {f.virement_prepare_le && <div style={{ ...petit, color: colors.warning }}>Déjà dans un fichier le {fmtDate(f.virement_prepare_le)}</div>}
                        </td>
                        <td style={{ ...cellule, whiteSpace: 'nowrap', color: echue ? colors.danger : colors.inkMuted }}>{fmtDate(f.date_echeance)}</td>
                        <td style={{ ...cellule, minWidth: 270 }}>
                          {!frs ? <span style={{ color: colors.warning, fontSize: 12 }}>Rattache un fournisseur à la facture</span>
                            : (
                              <>
                                {ibanOk && ibans[frs.id] === undefined ? (
                                  <div style={{ display: 'flex', gap: 12, alignItems: 'baseline' }}>
                                    <span style={{ fontFamily: fonts.mono, fontSize: 12 }}>{formaterIban(frs.iban)}</span>
                                    <button aria-label={'Modifier l\'IBAN de ' + frs.nom} onClick={() => { setIbans(p => ({ ...p, [frs.id]: '' })); direIban(frs.id, '') }} style={{ ...quietLink, fontSize: 11 }}>Modifier</button>
                                  </div>
                                ) : (
                                  <>
                                    <input aria-label={'IBAN de ' + frs.nom} value={ibans[frs.id] ?? ''} onChange={e => saisirIban(frs, e.target.value)}
                                      onBlur={e => { if (e.target.value && !ibanValide(e.target.value)) direIban(frs.id, 'IBAN incomplet ou invalide : vérifie la saisie.') }}
                                      placeholder="FR76 ..." style={{ ...champ, width: '100%', fontSize: 12 }} />
                                    {ibanOk ? <button onClick={() => { setIbans(p => { const n = { ...p }; delete n[frs.id]; return n }); direIban(frs.id, '') }} style={{ ...quietLink, fontSize: 11, marginTop: 6 }}>Annuler</button>
                                      : !messagesIban[frs.id] && <div style={{ ...petit, color: colors.warning }}>IBAN nécessaire pour cocher la facture</div>}
                                  </>
                                )}
                                {messagesIban[frs.id] && <div style={{ ...petit, color: ibanOk && messagesIban[frs.id].startsWith('Ajouté') ? colors.success : colors.warning }}>{messagesIban[frs.id]}</div>}
                              </>
                            )}
                        </td>
                        <td style={{ ...cellule, paddingRight: 0, textAlign: 'right' }}>
                          <input aria-label={'Montant à virer pour ' + nom} inputMode="decimal" value={montants[f.id] ?? l.montant.toFixed(2).replace('.', ',')} onChange={e => { const v = e.target.value; setMontants(p => ({ ...p, [f.id]: v })) }} style={{ ...champ, width: 110, textAlign: 'right', fontSize: 13 }} />
                          {l.avoirs.length > 0 && <div style={{ ...petit, color: colors.inkMuted }}>Avoir {l.avoirs.map(a => a.numero).filter(Boolean).join(', ')} déduit</div>}
                          {l.avoirNonRattache && <div style={{ ...petit, color: colors.warning }}>Avoir non rattaché, pas déduit</div>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 22, marginTop: 20 }}>
              <span style={{ fontSize: 13 }}>{choisies.length} virement{choisies.length > 1 ? 's' : ''} · <strong style={{ fontFamily: fonts.mono }}>{fmt(total)}</strong></span>
              <button onClick={telecharger} disabled={!choisies.length || !!busy} style={{ ...btnPrimary, opacity: !choisies.length || busy ? 0.5 : 1, cursor: !choisies.length || busy ? 'default' : 'pointer' }}>
                {busy === 'zip' ? 'Préparation...' : 'Télécharger le ZIP'}
              </button>
            </div>
          </>
        )}
    </div>
  )
}
