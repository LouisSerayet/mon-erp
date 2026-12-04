import { useEffect, useState } from 'react'
import { supabase } from './supabase'

// Liens vers les documents du stockage « documents » (devis signés,
// factures, avenants, bons de commande...). Le dossier est privé (voir
// sql/securite_documents_migration.sql) : un document ne s'ouvre plus avec
// une adresse publique permanente, mais avec un lien signé, valable une
// heure, que seul un utilisateur connecté peut obtenir. Avant, n'importe
// qui ayant l'adresse d'un PDF pouvait l'ouvrir sans se connecter.

const BUCKET = 'documents'
export const DUREE_LIEN_SECONDES = 60 * 60
// Les liens sont redemandés un peu avant leur expiration, pour une page
// restée ouverte longtemps.
const RENOUVELLEMENT_MS = 50 * 60 * 1000

// Lien signé pour un seul document (ouverture à la demande).
export async function lienDocument(chemin) {
  if (!chemin) return ''
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(chemin, DUREE_LIEN_SECONDES)
  if (error) { console.error('Lien du document impossible à obtenir', chemin, error.message); return '' }
  return data?.signedUrl || ''
}

// Liens signés pour plusieurs documents en un seul appel :
// { [chemin]: lien }. Les chemins introuvables sont simplement absents.
export async function liensDocuments(chemins) {
  const uniques = [...new Set((chemins || []).filter(Boolean))]
  if (!uniques.length) return {}
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(uniques, DUREE_LIEN_SECONDES)
  if (error) { console.error('Liens des documents impossibles à obtenir', error.message); return {} }
  return Object.fromEntries((data || []).filter(d => d.signedUrl && d.path).map(d => [d.path, d.signedUrl]))
}

// Hook : liens signés des chemins donnés, tenus à jour quand la liste change
// et renouvelés avant expiration. Renvoie { [chemin]: lien }.
export function useLiensDocuments(chemins) {
  const cle = [...new Set((chemins || []).filter(Boolean))].sort().join('|')
  const [liens, setLiens] = useState({})
  useEffect(() => {
    let annule = false
    const liste = cle ? cle.split('|') : []
    const charger = () => liensDocuments(liste).then(l => { if (!annule) setLiens(l) })
    charger()
    const minuterie = setInterval(charger, RENOUVELLEMENT_MS)
    return () => { annule = true; clearInterval(minuterie) }
  }, [cle])
  return liens
}
