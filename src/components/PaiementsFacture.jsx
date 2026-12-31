import { fmtEUR as fmt, fmtDateFr as fmtDate } from '../lib/calculs'
import { TOLERANCE } from '../lib/paiements'
import { colors } from '../lib/theme'

// Virements rattachés à une facture et ce qui reste dû, sous son statut.
// `facture` vient de avecPaiements() (lib/paiements.js). Rien ne s'affiche
// pour une facture sans paiement enregistré.
export function PaiementsFacture({ facture, align = 'left' }) {
  if (!facture?.paiements?.length) return null
  const ouvert = facture.reste > TOLERANCE && !facture.paiement_verifie_le
  return (
    <div style={{ fontSize: 10.5, marginTop: 4, textAlign: align, color: colors.inkMuted, whiteSpace: 'nowrap' }}>
      {facture.paiements.map(p => (
        <div key={p.id} title={p.libelle || ''}>{fmtDate(p.date_paiement)} · {fmt(p.montant)}</div>
      ))}
      {ouvert && <div style={{ color: colors.warning, fontWeight: 600 }}>Reste {fmt(facture.reste)} TTC</div>}
    </div>
  )
}
