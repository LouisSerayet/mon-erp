import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useIsMobile } from '../lib/useIsMobile'
import { fmtEUR as fmt, fmtDateFr as fmtDate, calculerEcheance } from '../lib/calculs'
import { colors, fonts, eyebrow, quietLink } from '../lib/theme'
import { verifierNouvellesFactures } from '../lib/useImportFactures'
import { envoyerFactureFrsAutoPennylane } from '../lib/usePennylane'
import { CATEGORIES } from '../lib/depenses'
import { tauxTvaDepense } from '../lib/tva'
import { SaisieMontantTva } from '../components/SaisieMontantTva'
import { origineProbable, imputerAvoirFrs } from '../lib/avoirsFrs'
import { useLiensDocuments } from '../lib/documents'
import { blocageCommande, mentionStatutCommande } from '../lib/commandesFrs'
import { extraireDateFacture, extraireDateEcheance } from '../../api/_datesFacture.js'

// Boîte de réception des factures fournisseurs reçues par email — voir
// sql/factures_frs_a_traiter_migration.sql et api/import-factures-frs.js
// pour le contexte général. Louis transfère (ou fait transférer par ses
// fournisseurs) les emails de facture vers une adresse dédiée ; cette page
// va les chercher à la demande, tente de deviner le fournisseur et la
// commande concernés, et n'a plus qu'à être validée pour créer la vraie
// facture fournisseur (même effet qu'une création manuelle : PDF archivé,
// envoi automatique à Pennylane inclus).
//
// Toutes les factures reçues ne concernent pas un projet client : la note
// d'honoraires du comptable, un abonnement logiciel... sont des dépenses
// générales de la société (voir tresorerie/Depenses.jsx). Chaque email peut donc
// être validé selon deux chemins (bascule "Type" dans le formulaire,
// voir TYPES_VALIDATION ci-dessous) : soit une facture fournisseur liée à
// un projet (comportement d'origine), soit une dépense générale — même
// PDF déjà archivé, pas de re-upload, juste une destination différente
// (table depenses_generales au lieu de factures_frs). Voir sql/
// factures_frs_a_traiter_depense_migration.sql pour la colonne
// depense_generale_id qui trace ce second chemin.
const TYPES_VALIDATION = [
  { id: 'facture', label: 'Facture fournisseur (projet)' },
  { id: 'depense', label: 'Dépense générale' },
]

const inputUnderline = {
  padding: '7px 2px', background: 'transparent', border: 'none',
  borderBottom: '1px solid ' + colors.line, fontSize: 13, boxSizing: 'border-box',
  fontFamily: fonts.display, color: colors.ink, width: '100%',
}
const fieldLabel = { display: 'block', fontSize: 10.5, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 5 }


// ── Détection de doublon ────────────────────────────────────────────
// Un même achat peut finir deux fois dans l'app : une fois via cette boîte
// de réception (l'email avec le PDF), une fois via un autre chemin (saisie
// manuelle, ou "+ Créer une dépense" depuis une transaction Qonto non
// rapprochée, voir tresorerie/Rapprochement.jsx) — rien ne relie ces
// chemins entre eux, donc rien ne prévenait jusqu'ici qu'une facture/
// dépense très proche existait déjà avant de valider cet email.
// On ne peut pas comparer de façon fiable sur le fournisseur ou le numéro
// de facture : une dépense créée depuis Qonto n'a pas de fournisseur_id
// renseigné, et son "numero" (quand il existe) est repris du libellé
// bancaire, pas du vrai numéro de facture. Le montant HT reste le signal
// le plus robuste, avec la même tolérance d'arrondi que le rapprochement
// bancaire (voir TOLERANCE_CENTIMES dans lib/rapprochement.js) ; on
// resserre avec une fenêtre de dates assez large pour couvrir un
// fournisseur qui renvoie sa facture plusieurs semaines après l'achat,
// sans non plus matcher deux dépenses sans rapport qui partagent un
// montant rond par pur hasard.
const TOLERANCE_CENTIMES_DOUBLON = 2
const FENETRE_JOURS_DOUBLON = 21

function joursEntre(a, b) {
  if (!a || !b) return null
  const diff = Math.abs(new Date(a) - new Date(b))
  return Number.isNaN(diff) ? null : diff / 86400000
}

// Montant tel qu'il sera enregistré : négatif pour un avoir (voir
// sql/avoir_facture_frs_migration.sql) — saisi en positif dans le formulaire,
// plus naturel, comme côté avoirs clients.
function montantEnregistre(f) {
  const n = Math.abs(parseFloat(f.montant_ht) || 0)
  return f.avoir ? -n : n
}

function doublonProbable(item, f, facturesExistantes, depensesExistantes) {
  const montant = montantEnregistre(f)
  if (!montant || !Number.isFinite(montant)) return null
  const montantCents = Math.round(montant * 100)
  const refDate = f.date_facture || item.recu_le || null
  const candidats = [
    ...facturesExistantes.map(c => ({ ...c, table: 'Facture fournisseur', ref: c.numero })),
    ...depensesExistantes.map(c => ({ ...c, table: 'Dépense générale', ref: c.numero || c.libelle })),
  ]
  return candidats.find(c => {
    if (Math.abs(Math.round((c.montant_ht || 0) * 100) - montantCents) > TOLERANCE_CENTIMES_DOUBLON) return false
    const ecart = joursEntre(refDate, c.date_facture)
    return ecart === null || ecart <= FENETRE_JOURS_DOUBLON
  }) || null
}

export default function BoiteReceptionFactures() {
  const isMobile = useIsMobile()
  const navigate = useNavigate()
  const [boite, setBoite] = useState([])
  const [fournisseurs, setFournisseurs] = useState([])
  const [commandes, setCommandes] = useState([])
  const [projets, setProjets] = useState([])
  const [facturesExistantes, setFacturesExistantes] = useState([])
  const [depensesExistantes, setDepensesExistantes] = useState([])
  const [loading, setLoading] = useState(true)
  const [verifBusy, setVerifBusy] = useState(false)
  const [verifResume, setVerifResume] = useState('')
  const [error, setError] = useState('')
  const [forms, setForms] = useState({}) // { [itemId]: { fournisseur_id, commande_id, projet_id, numero, montant_ht, statut, date_facture, date_echeance } }
  const [busyId, setBusyId] = useState(null)
  const [texteOuvert, setTexteOuvert] = useState(null)
  // Liens signés des PDF reçus (stockage privé, voir lib/documents.js).
  const liensPdf = useLiensDocuments(boite.map(item => item.fichier_path))

  async function charger() {
    setLoading(true)
    const [{ data: items }, { data: frs }, { data: cmds }, { data: prjs }, { data: fexist }, { data: dexist }] = await Promise.all([
      supabase.from('factures_frs_a_traiter').select('*').eq('statut', 'a_traiter').is('deleted_at', null).order('created_at', { ascending: false }),
      // delai_paiement_jours/delai_paiement_fin_mois : nécessaires pour
      // calculer une échéance par défaut quand le PDF n'en mentionne pas
      // une explicitement (voir dateEcheanceDetectee ci-dessous et
      // editForm — même calcul que echeanceFfrsAuto dans ProjetDetail.jsx).
      supabase.from('fournisseurs').select('id, nom, delai_paiement_jours, delai_paiement_fin_mois').is('deleted_at', null).order('nom'),
      // montant_ht/statut : pour montrer, sur chaque facture reçue, ce que
      // représente la facture par rapport à sa commande (déjà facturé, reste)
      // et repérer les commandes pas encore facturées — voir suiviCommande.
      supabase.from('commandes').select('id, numero, description, fournisseur_id, projet_id, montant_ht, statut').is('deleted_at', null),
      supabase.from('projets').select('id, nom').is('deleted_at', null).order('nom'),
      // Pour la détection de doublon ci-dessous (voir doublonProbable) —
      // toutes les factures fournisseurs et dépenses générales déjà en
      // base, quel que soit leur statut ou leur origine (saisie manuelle,
      // "+ Créer une dépense" depuis Qonto, ou une précédente validation
      // ici même).
      // '*' : commande_id/fournisseur_id pour le suivi par commande, et
      // type_facture (avoirs) sans casser la requête si la migration des
      // avoirs fournisseurs n'est pas encore passée.
      supabase.from('factures_frs').select('*').is('deleted_at', null),
      supabase.from('depenses_generales').select('id, numero, libelle, montant_ht, date_facture').is('deleted_at', null),
    ])
    // Dates relues ici à partir du texte du PDF quand l'import ne les avait
    // pas trouvées (factures reçues avant la nouvelle lecture des dates,
    // voir api/_datesFacture.js) — même lecture que l'import.
    const itemsDates = (items || []).map(item => {
      if (!item.texte_extrait || (item.date_facture_detectee && item.date_echeance_detectee)) return item
      const dateFacture = item.date_facture_detectee || extraireDateFacture(item.texte_extrait)
      return { ...item, date_facture_detectee: dateFacture, date_echeance_detectee: item.date_echeance_detectee || extraireDateEcheance(item.texte_extrait, dateFacture) }
    })
    setBoite(itemsDates)
    setFournisseurs(frs || [])
    setCommandes(cmds || [])
    setProjets(prjs || [])
    setFacturesExistantes(fexist || [])
    setDepensesExistantes(dexist || [])
    // Pré-remplit le formulaire d'édition de chaque brouillon à partir de
    // ce que l'import a deviné, sans écraser une éventuelle saisie déjà en
    // cours sur un item déjà présent (recharge après "Vérifier").
    setForms(prev => {
      const next = { ...prev }
      for (const item of itemsDates) {
        if (next[item.id]) continue
        // Échéance : on respecte celle lue directement sur le PDF
        // (date_echeance_detectee) quand il y en a une ; sinon, dès qu'on a
        // une date de facture détectée, on calcule un repli à partir des
        // conditions de paiement du fournisseur déjà reconnu (même calcul
        // que echeanceFfrsAuto dans ProjetDetail.jsx) plutôt que de
        // laisser le champ vide — recalculé automatiquement ensuite si la
        // date de facture ou le fournisseur changent (voir editForm).
        const frsMatch = (frs || []).find(x => x.id === item.fournisseur_id)
        const dateEcheanceInitiale = item.date_echeance_detectee || (item.date_facture_detectee
          ? calculerEcheance(item.date_facture_detectee, frsMatch?.delai_paiement_jours ?? 30, frsMatch?.delai_paiement_fin_mois ?? false)
          : '')
        next[item.id] = {
          type: 'facture', // 'facture' | 'depense' — voir TYPES_VALIDATION
          fournisseur_id: item.fournisseur_id || '',
          commande_id: item.commande_id || '',
          projet_id: item.projet_id || '',
          // Pré-remplis à partir de ce que l'extraction du PDF a repéré
          // (voir extraireNumeroFacture/extraireMontantHT/
          // extraireDateFacture/extraireDateEcheance/extraireTauxTva côté
          // api/import-factures-frs.js) — moins fiable que le
          // rapprochement fournisseur/commande/projet vu que le format
          // d'une facture varie d'un fournisseur à l'autre, donc à
          // vérifier avant de valider. Reste vide si rien n'a été trouvé.
          numero: item.numero_facture_detecte || '',
          montant_ht: item.montant_ht_detecte != null ? String(Math.abs(item.montant_ht_detecte)) : '',
          // Avoir reconnu sur le PDF (voir estUnAvoir dans
          // api/import-factures-frs.js) : montant saisi en positif,
          // enregistré en négatif — voir montantEnregistre.
          avoir: !!item.est_avoir_detecte,
          // Facture d'origine : celle citée dans le PDF ; à défaut, une
          // facture non réglée du fournisseur dont le reste dû est
          // exactement le montant de l'avoir (voir lib/avoirsFrs.js).
          facture_origine_id: item.facture_origine_detectee_id
            || (item.est_avoir_detecte ? origineProbable({ fournisseur_id: item.fournisseur_id, commande_id: item.commande_id, montant_ht: -Math.abs(item.montant_ht_detecte || 0) }, fexist)?.id || '' : ''),
          taux_tva: item.taux_tva_detecte ?? tauxTvaDepense(CATEGORIES[0]),
          statut: 'À payer',
          date_facture: item.date_facture_detectee || '',
          date_echeance: dateEcheanceInitiale,
          // Champs utilisés uniquement si type === 'depense' (voir
          // tresorerie/Depenses.jsx, même schéma) — libellé pré-rempli à partir du
          // sujet de l'email (nettoyé d'un éventuel préfixe "Fw:"/"Tr:"),
          // modifiable avant validation.
          libelle: (item.sujet || '').replace(/^(fwd?|tr)\s*:\s*/i, ''),
          categorie: CATEGORIES[0],
        }
      }
      return next
    })
    setLoading(false)
  }

  // setLoading(true) (première ligne de charger()) est déclenché depuis le
  // timer, donc de façon asynchrone, plutôt que directement dans le corps
  // de l'effet — même contournement que useRechercheGlobale dans
  // Layout.jsx (voir react-hooks/set-state-in-effect).
  useEffect(() => { const t = setTimeout(charger, 0); return () => clearTimeout(t) }, [])

  function editForm(itemId, champ, valeur) {
    setForms(prev => {
      const courant = { ...(prev[itemId] || {}), [champ]: valeur }
      // Choisir une commande déduit le fournisseur et le projet — même
      // logique que le formulaire de création de commande dans
      // ProjetDetail.jsx (fournisseur → régime TVA).
      if (champ === 'commande_id' && valeur) {
        const c = commandes.find(c => c.id === valeur)
        if (c) { courant.fournisseur_id = c.fournisseur_id || courant.fournisseur_id; courant.projet_id = c.projet_id || courant.projet_id }
      }
      // Changer de fournisseur invalide un choix de commande qui ne lui
      // appartient plus.
      if (champ === 'fournisseur_id') {
        const c = commandes.find(c => c.id === courant.commande_id)
        if (c && c.fournisseur_id !== valeur) courant.commande_id = ''
        // Même chose pour la facture d'origine d'un avoir.
        const origine = facturesExistantes.find(x => x.id === courant.facture_origine_id)
        if (origine && origine.fournisseur_id !== valeur) courant.facture_origine_id = ''
      }
      // Changer de catégorie de dépense met à jour le taux de TVA par
      // défaut associé (ex. Assurance -> 0%) — même logique que le
      // formulaire de création dans tresorerie/Depenses.jsx.
      if (champ === 'categorie') courant.taux_tva = tauxTvaDepense(valeur)
      // Passer en « Avoir » propose tout de suite la facture d'origine la
      // plus probable (même montant restant dû chez ce fournisseur).
      if (champ === 'avoir' && valeur && !courant.facture_origine_id) {
        courant.facture_origine_id = origineProbable({ fournisseur_id: courant.fournisseur_id, commande_id: courant.commande_id, montant_ht: -Math.abs(parseFloat(courant.montant_ht) || 0) }, facturesExistantes)?.id || ''
      }
      // Recalcule l'échéance quand la date de facture ou le fournisseur
      // changent (une commande déduit le fournisseur, voir plus haut) —
      // SAUF si une échéance a été directement repérée sur le PDF
      // (date_echeance_detectee) : dans ce cas on respecte la vraie
      // valeur lue sur la facture, jamais écrasée par un calcul.
      if (champ === 'date_facture' || champ === 'fournisseur_id' || champ === 'commande_id') {
        const item = boite.find(b => b.id === itemId)
        if (!item?.date_echeance_detectee) {
          const frs = fournisseurs.find(fr => fr.id === courant.fournisseur_id)
          courant.date_echeance = calculerEcheance(courant.date_facture, frs?.delai_paiement_jours ?? 30, frs?.delai_paiement_fin_mois ?? false)
        }
      }
      return { ...prev, [itemId]: courant }
    })
  }

  async function verifier() {
    setVerifBusy(true); setError(''); setVerifResume('')
    try {
      const res = await verifierNouvellesFactures()
      const morceaux = []
      if (res.importees) morceaux.push(res.importees + ' nouvelle' + (res.importees > 1 ? 's' : '') + ' facture' + (res.importees > 1 ? 's' : ''))
      if (res.sansCommande) morceaux.push(res.sansCommande + ' sans commande reconnue')
      if (res.sansPdf) morceaux.push(res.sansPdf + ' email' + (res.sansPdf > 1 ? 's' : '') + ' ignoré' + (res.sansPdf > 1 ? 's' : '') + ' (pas de PDF)')
      if (res.dejaTraitees) morceaux.push(res.dejaTraitees + ' déjà importée' + (res.dejaTraitees > 1 ? 's' : ''))
      setVerifResume((morceaux.join(' · ') || 'Aucun nouvel email.') + (res.autresRestantes ? ' — d\'autres emails restent à traiter, reclique sur "Vérifier".' : ''))
      if (res.erreurs?.length) setError(res.erreurs.join(' · '))
      await charger()
    } catch (err) {
      setError(err.message)
    }
    setVerifBusy(false)
  }

  async function valider(item) {
    const f = forms[item.id] || {}
    if (f.type === 'depense') { await validerCommeDepense(item, f); return }

    if (!f.fournisseur_id) { alert('Sélectionne le fournisseur.'); return }
    if (!f.projet_id) { alert('Sélectionne le projet concerné.'); return }
    if (!f.numero?.trim()) { alert('Le numéro de facture est obligatoire.'); return }
    // Les deux dates sont obligatoires (demandé par Louis, déc. 2026) : sans
    // elles, la facture n'apparaît ni dans les échéances à payer ni dans les
    // retards. Elles sont normalement pré-remplies depuis le PDF.
    if (!f.date_facture || !f.date_echeance) {
      alert('Renseigne ' + (!f.date_facture && !f.date_echeance ? 'la date de facture et la date d\'échéance' : !f.date_facture ? 'la date de facture' : 'la date d\'échéance') + ' (elles figurent sur le PDF à droite).')
      return
    }
    // Facture rattachée à une commande : la commande doit être validée
    // (lib/commandesFrs.js). La facture reste dans la boîte en attendant.
    const blocage = blocageCommande(commandes.find(c => c.id === f.commande_id))
    if (blocage) { alert(blocage); return }
    setBusyId(item.id); setError('')

    const origine = f.avoir && f.facture_origine_id ? facturesExistantes.find(x => x.id === f.facture_origine_id) : null
    const { data: inserted, error: insertErr } = await supabase.from('factures_frs').insert([{
      fournisseur_id: f.fournisseur_id,
      commande_id: f.commande_id || null,
      projet_id: f.projet_id,
      numero: f.numero.trim(),
      montant_ht: montantEnregistre(f),
      // Avoir fournisseur (sql/avoir_facture_frs_migration.sql) : colonnes
      // ajoutées seulement dans ce cas, une facture normale reste
      // enregistrable même sans la migration.
      ...(f.avoir ? { type_facture: 'avoir', facture_origine_id: origine?.id || null, facture_origine_numero: origine?.numero || null } : {}),
      // Avant, le taux de TVA n'était même pas demandé ici : la facture
      // créée retombait silencieusement sur l'hypothèse par défaut de
      // l'app (20%, voir sql/taux_tva_achats_migration.sql) alors qu'il
      // est lui aussi imprimé sur le PDF (voir extraireTauxTva).
      taux_tva: Number(f.taux_tva ?? 20),
      statut: f.statut || 'À payer',
      date_facture: f.date_facture || null,
      date_echeance: f.date_echeance || null,
      fichier_path: item.fichier_path, // déjà archivé lors de l'import, pas besoin de re-uploader
    }]).select().single()

    if (insertErr) { setError('Erreur lors de la création de la facture : ' + insertErr.message + (f.avoir && /type_facture|facture_origine/.test(insertErr.message) ? ' — la migration sql/avoir_facture_frs_migration.sql a-t-elle été exécutée ?' : '')); setBusyId(null); return }

    // Avoir rattaché à sa facture d'origine : imputation automatique (la
    // facture et l'avoir passent à « Payée » s'il la solde entièrement —
    // voir lib/avoirsFrs.js).
    if (f.avoir && origine) {
      const errImputation = await imputerAvoirFrs(supabase, inserted, origine, facturesExistantes)
      if (errImputation) setError(errImputation)
    }
    // Rechargées pour que le suivi par commande et les avoirs des autres
    // emails en attente tiennent compte de cette validation.
    supabase.from('factures_frs').select('*').is('deleted_at', null).then(({ data }) => { if (data) setFacturesExistantes(data) })

    // Même comportement qu'une création manuelle (voir ProjetDetail.jsx,
    // ajouterFactureFrs) : envoi automatique à Pennylane, non bloquant.
    if (item.fichier_path) {
      const { data: blob } = await supabase.storage.from('documents').download(item.fichier_path)
      if (blob) {
        const file = new File([blob], item.fichier_path.split('/').pop(), { type: 'application/pdf' })
        envoyerFactureFrsAutoPennylane(inserted, file).catch(err => {
          setError('Facture créée, mais échec de l\'envoi automatique à Pennylane : ' + err.message)
        })
      }
    }

    await supabase.from('factures_frs_a_traiter').update({ statut: 'traitee', facture_frs_id: inserted.id, traite_at: new Date().toISOString() }).eq('id', item.id)
    setBoite(prev => prev.filter(x => x.id !== item.id))
    setBusyId(null)
  }

  // Chemin "Dépense générale" — même schéma/table que tresorerie/Depenses.jsx, sauf
  // qu'il n'y a ni projet ni commande (une dépense générale n'est liée à
  // aucun des deux) et que le PDF est repris tel quel depuis l'archivage
  // déjà fait à l'import (pas de re-upload). Volontairement pas d'envoi
  // automatique à Pennylane ici : les dépenses générales partent par lot
  // depuis la page Exports, comme une dépense créée manuellement (voir
  // tresorerie/Depenses.jsx, qui ne fait pas non plus d'envoi à la création).
  async function validerCommeDepense(item, f) {
    if (!f.libelle?.trim()) { alert('Le libellé est obligatoire.'); return }
    if (!f.date_facture) { alert('La date de facture est obligatoire (sinon la dépense n\'apparaît pas dans le Compte de résultat).'); return }
    setBusyId(item.id); setError('')

    const { data: inserted, error: insertErr } = await supabase.from('depenses_generales').insert([{
      libelle: f.libelle.trim(),
      categorie: f.categorie || CATEGORIES[0],
      numero: f.numero?.trim() || null,
      fournisseur_id: f.fournisseur_id || null,
      montant_ht: montantEnregistre(f),
      taux_tva: Number(f.taux_tva ?? tauxTvaDepense(f.categorie)),
      statut: f.statut || 'À payer',
      date_facture: f.date_facture || null,
      date_echeance: f.date_echeance || null,
      fichier_path: item.fichier_path, // déjà archivé lors de l'import, pas besoin de re-uploader
    }]).select().single()

    if (insertErr) { setError('Erreur lors de la création de la dépense : ' + insertErr.message); setBusyId(null); return }

    await supabase.from('factures_frs_a_traiter').update({ statut: 'traitee', depense_generale_id: inserted.id, traite_at: new Date().toISOString() }).eq('id', item.id)
    setBoite(prev => prev.filter(x => x.id !== item.id))
    setBusyId(null)
  }

  async function rejeter(item) {
    if (!confirm('Rejeter cet email (pas une facture, doublon...) ? Il ne réapparaîtra plus ici.')) return
    setBusyId(item.id)
    await supabase.from('factures_frs_a_traiter').update({ statut: 'rejetee', traite_at: new Date().toISOString() }).eq('id', item.id)
    setBoite(prev => prev.filter(x => x.id !== item.id))
    setBusyId(null)
  }

  // ── Suivi par commande ───────────────────────────────────────────
  // Demandé par Louis : voir, pour chaque facture reçue, combien elle
  // représente de sa commande (et ce qui a déjà été facturé dessus), pour
  // ne pas surfacturer une commande ni en oublier une. Déjà facturé = toutes
  // les factures fournisseurs déjà enregistrées sur la commande, avoirs
  // compris (montant négatif).
  const factureParCommande = facturesExistantes.reduce((acc, x) => {
    if (x.commande_id) acc[x.commande_id] = (acc[x.commande_id] || 0) + (Number(x.montant_ht) || 0)
    return acc
  }, {})
  const resteCommande = c => Math.round(((Number(c.montant_ht) || 0) - (factureParCommande[c.id] || 0)) * 100) / 100
  const commandeOuverte = c => c.statut !== 'Annulée' && resteCommande(c) > 0.01
  // Commandes du fournisseur, celles qui restent à facturer en premier.
  const commandesDuFournisseur = fId => commandes
    .filter(c => c.fournisseur_id === fId)
    .sort((a, b) => Number(commandeOuverte(b)) - Number(commandeOuverte(a)) || String(a.numero || '').localeCompare(String(b.numero || '')))
  const libelleCommande = c => (c.numero || c.description || 'Commande') + ' — ' + fmt(c.montant_ht) + ' HT'
    + (c.statut === 'Annulée' ? ' (annulée)' : (commandeOuverte(c) ? ' · reste ' + fmt(resteCommande(c)) : ' · entièrement facturée') + mentionStatutCommande(c))
  const nomProjet = pid => projets.find(p => p.id === pid)?.nom || ''

  // Encadré sous le formulaire d'une facture liée à un projet :
  //  * commande choisie → montant de la commande, déjà facturé, part que
  //    représente cette facture, reste après validation (alerte en cas de
  //    dépassement ou de commande annulée) ;
  //  * pas de commande → rappel des commandes de ce fournisseur pas encore
  //    entièrement facturées, avec celle dont le reste correspond au montant
  //    de la facture mise en avant, pour ne pas en oublier une.
  function blocSuiviCommande(item, f) {
    const montant = montantEnregistre(f)
    const pct = (part, total) => (total ? (part / total * 100).toFixed(0) + ' %' : '—')
    const commande = commandes.find(c => c.id === f.commande_id)
    if (commande) {
      const montantCommande = Number(commande.montant_ht) || 0
      const deja = factureParCommande[commande.id] || 0
      const resteApres = Math.round((montantCommande - deja - montant) * 100) / 100
      const cellule = (label, valeur, sous, couleur) => (
        <div style={{ minWidth: 0 }}>
          <div style={fieldLabel}>{label}</div>
          <div style={{ fontSize: 14, fontWeight: 700, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums', color: couleur || colors.ink }}>{valeur}</div>
          {sous && <div style={{ fontSize: 11, color: colors.inkMuted }}>{sous}</div>}
        </div>
      )
      return (
        <div style={{ borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line, padding: '12px 0', marginBottom: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(4, 1fr)', gap: 12 }}>
            {cellule('Commande ' + (commande.numero || ''), fmt(montantCommande), nomProjet(commande.projet_id))}
            {cellule('Déjà facturé', fmt(deja), pct(deja, montantCommande) + ' de la commande', deja ? colors.success : colors.inkFaint)}
            {cellule(f.avoir ? 'Cet avoir' : 'Cette facture', fmt(montant), pct(montant, montantCommande) + ' de la commande', f.avoir ? colors.danger : colors.ink)}
            {cellule('Reste après', fmt(resteApres), Math.abs(resteApres) < 0.01 ? 'Commande entièrement facturée' : null, resteApres < -0.01 ? colors.danger : Math.abs(resteApres) < 0.01 ? colors.success : colors.ink)}
          </div>
          {resteApres < -0.01 && (
            <div style={{ fontSize: 12, color: colors.danger, marginTop: 8 }}>
              Cette facture dépasse la commande de {fmt(-resteApres)} : vérifie le montant, la commande choisie, ou s'il manque un avenant sur la commande.
            </div>
          )}
          {blocageCommande(commande) && (
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', fontSize: 12, color: colors.danger, marginTop: 8 }}>
              <span>{blocageCommande(commande)}</span>
              {commande.projet_id && (
                <button onClick={() => navigate('/projets/' + commande.projet_id)} style={{ ...quietLink, fontSize: 12, color: colors.danger, borderBottomColor: colors.danger }}>Ouvrir le projet</button>
              )}
            </div>
          )}
        </div>
      )
    }
    if (!f.fournisseur_id) return null
    const ouvertes = commandesDuFournisseur(f.fournisseur_id).filter(commandeOuverte)
    if (!ouvertes.length) return null
    const correspond = c => montant > 0 && (Math.abs(resteCommande(c) - montant) < 1 || Math.abs((Number(c.montant_ht) || 0) - montant) < 1)
    return (
      <div style={{ borderLeft: '2px solid ' + colors.warning, padding: '8px 12px', marginBottom: 14, fontSize: 12.5 }}>
        <div style={{ color: colors.warning, marginBottom: 6 }}>
          Aucune commande choisie — {ouvertes.length > 1 ? 'ce fournisseur a ' + ouvertes.length + ' commandes' : 'ce fournisseur a une commande'} pas encore entièrement facturée{ouvertes.length > 1 ? 's' : ''} :
        </div>
        {ouvertes.map(c => (
          <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '3px 0' }}>
            <span style={{ minWidth: 0 }}>
              <strong>{c.numero || c.description || 'Commande'}</strong>
              <span style={{ color: colors.inkMuted }}>{nomProjet(c.projet_id) ? ' · ' + nomProjet(c.projet_id) : ''} · {fmt(c.montant_ht)} HT · reste {fmt(resteCommande(c))}{mentionStatutCommande(c)}</span>
              {correspond(c) && <span style={{ marginLeft: 8, fontSize: 11, color: colors.success, fontWeight: 600 }}>montant identique à cette facture</span>}
            </span>
            <button onClick={() => editForm(item.id, 'commande_id', c.id)} style={{ ...quietLink, fontSize: 12 }}>Choisir</button>
          </div>
        ))}
      </div>
    )
  }

  return (
    <div style={{ padding: isMobile ? '28px 18px 60px' : '48px 40px 80px', fontFamily: fonts.display, color: colors.ink, maxWidth: 1180, margin: '0 auto' }}>
      <p style={eyebrow}>Partenaires Particuliers</p>
      <h1 style={{ margin: '14px 0 0', fontSize: isMobile ? 26 : 34, fontWeight: 700, letterSpacing: '-0.015em' }}>Boîte de réception factures</h1>
      <p style={{ color: colors.inkMuted, fontSize: 13, margin: '10px 0 0', maxWidth: 640 }}>
        Transfère tes factures fournisseurs reçues par email vers l'adresse dédiée — elles arrivent ici en brouillon, avec le fournisseur, la commande, le numéro, le montant, les dates et la TVA pré-remplis à partir du PDF quand ils sont reconnus. Il ne reste qu'à vérifier et valider.
      </p>

      <div style={{ display: 'flex', alignItems: 'center', gap: 16, margin: '28px 0 8px' }}>
        <button onClick={verifier} disabled={verifBusy} style={{ ...quietLink, fontSize: 13, paddingBottom: 6 }}>
          {verifBusy ? 'Vérification...' : 'Vérifier les nouvelles factures'}
        </button>
      </div>
      {verifResume && <div style={{ borderLeft: '2px solid ' + colors.success, color: colors.success, padding: '10px 14px', marginTop: 12, fontSize: 13 }}>{verifResume}</div>}
      {error && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '10px 14px', marginTop: 12, fontSize: 13 }}>{error}</div>}

      <div style={{ marginTop: 32 }}>
        {loading ? (
          <div style={{ textAlign: 'center', padding: 60, color: colors.inkFaint, fontSize: 13 }}>Chargement...</div>
        ) : boite.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '60px 20px', color: colors.inkFaint, borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: colors.ink }}>Rien à traiter</div>
            <div style={{ fontSize: 13, marginTop: 6 }}>Clique sur "Vérifier les nouvelles factures" après avoir transféré un email.</div>
          </div>
        ) : boite.map(item => {
          const f = forms[item.id] || {}
          const doublon = doublonProbable(item, f, facturesExistantes, depensesExistantes)
          return (
            <div key={item.id} style={{ borderTop: '1px solid ' + colors.line, padding: '22px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 14, flexWrap: 'wrap', marginBottom: 14 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{item.sujet || '(sans objet)'}</div>
                  <div style={{ fontSize: 12, color: colors.inkMuted, marginTop: 3 }}>
                    {item.expediteur || '—'}{item.recu_le ? ' · reçu le ' + fmtDate(item.recu_le) : ''}
                  </div>
                </div>
                {item.texte_extrait && (
                  <button onClick={() => setTexteOuvert(texteOuvert === item.id ? null : item.id)} style={{ ...quietLink, fontSize: 12, color: colors.inkFaint, borderBottomColor: colors.inkFaint }}>
                    {texteOuvert === item.id ? 'Masquer le texte extrait' : 'Texte extrait'}
                  </button>
                )}
              </div>

              {item.alerte && (
                <div style={{ borderLeft: '2px solid ' + colors.warning, color: colors.warning, padding: '8px 12px', marginBottom: 14, fontSize: 12.5 }}>
                  {item.alerte}
                </div>
              )}
              {doublon && (
                <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 14, fontSize: 12.5 }}>
                  ⚠ Doublon probable : {doublon.table.toLowerCase()} « {doublon.ref || 'sans référence'} » déjà enregistrée pour {fmt(doublon.montant_ht)}{doublon.date_facture ? ' le ' + fmtDate(doublon.date_facture) : ''}. Vérifie avant de valider.
                </div>
              )}
              {texteOuvert === item.id && (
                <pre style={{ whiteSpace: 'pre-wrap', fontSize: 11.5, color: colors.inkMuted, background: colors.bg, padding: 12, marginBottom: 16, maxHeight: 220, overflow: 'auto', fontFamily: fonts.mono }}>{item.texte_extrait}</pre>
              )}

              {/* PDF épinglé sur la droite (desktop) pendant la saisie —
                  plus pratique qu'un panneau à déplier pour vérifier un
                  champ à la volée. Repasse au-dessus du formulaire sur
                  mobile faute de place pour deux colonnes. */}
              <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: 24, alignItems: 'flex-start' }}>
                <div style={{ flex: '1 1 420px', minWidth: 0 }}>
                  {/* Type de validation — une facture reçue par email ne
                      concerne pas forcément un projet (comptable,
                      abonnement...) : voir TYPES_VALIDATION plus haut. */}
                  <div style={{ display: 'flex', gap: 0, marginBottom: 16, border: '1px solid ' + colors.line, width: 'fit-content' }}>
                    {TYPES_VALIDATION.map(t => (
                      <button key={t.id} onClick={() => editForm(item.id, 'type', t.id)}
                        style={{
                          padding: '7px 14px', border: 'none', cursor: 'pointer', fontSize: 12, fontFamily: fonts.display,
                          background: (f.type || 'facture') === t.id ? colors.ink : 'transparent',
                          color: (f.type || 'facture') === t.id ? colors.surface : colors.inkMuted,
                        }}>
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {/* Facture ou avoir (voir montantEnregistre et
                      sql/avoir_facture_frs_migration.sql) — pré-réglé sur
                      « Avoir » quand le PDF en est un (estUnAvoir). */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginBottom: 16 }}>
                    <div style={{ display: 'flex', gap: 0, border: '1px solid ' + colors.line, width: 'fit-content' }}>
                      {[{ id: false, label: 'Facture' }, { id: true, label: 'Avoir' }].map(o => (
                        <button key={String(o.id)} onClick={() => editForm(item.id, 'avoir', o.id)}
                          style={{
                            padding: '5px 12px', border: 'none', cursor: 'pointer', fontSize: 12, fontFamily: fonts.display,
                            background: !!f.avoir === o.id ? (o.id ? colors.danger : colors.ink) : 'transparent',
                            color: !!f.avoir === o.id ? colors.surface : colors.inkMuted,
                          }}>
                          {o.label}
                        </button>
                      ))}
                    </div>
                    {f.avoir && (
                      <span style={{ fontSize: 12, color: colors.danger }}>
                        {item.est_avoir_detecte ? 'Avoir reconnu sur le PDF — ' : ''}enregistré en négatif : il vient en déduction des achats et de ce qui reste à payer au fournisseur.
                      </span>
                    )}
                  </div>

                  {f.type === 'depense' ? (
                    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(2, 1fr)', gap: 16, marginBottom: 14 }}>
                      <div style={{ gridColumn: 'span 2' }}>
                        <label style={fieldLabel}>Libellé *</label>
                        <input value={f.libelle || ''} onChange={e => editForm(item.id, 'libelle', e.target.value)} style={inputUnderline} />
                      </div>
                      <div>
                        <label style={fieldLabel}>Catégorie</label>
                        <select value={f.categorie || CATEGORIES[0]} onChange={e => editForm(item.id, 'categorie', e.target.value)} style={{ ...inputUnderline, cursor: 'pointer' }}>
                          {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                        </select>
                      </div>
                      <div>
                        <label style={fieldLabel}>Fournisseur</label>
                        <select value={f.fournisseur_id || ''} onChange={e => editForm(item.id, 'fournisseur_id', e.target.value)} style={{ ...inputUnderline, cursor: 'pointer' }}>
                          <option value=''>—</option>
                          {fournisseurs.map(fr => <option key={fr.id} value={fr.id}>{fr.nom}</option>)}
                        </select>
                      </div>
                      <div>
                        <label style={fieldLabel}>N° facture</label>
                        <input value={f.numero || ''} onChange={e => editForm(item.id, 'numero', e.target.value)} style={inputUnderline} />
                      </div>
                      <div>
                        <label style={fieldLabel}>{f.avoir ? "Montant de l'avoir HT" : 'Montant HT'}</label>
                        <SaisieMontantTva montantHt={f.montant_ht} tauxTva={f.taux_tva}
                          onChangeMontant={v => editForm(item.id, 'montant_ht', v)}
                          onChangeTaux={v => editForm(item.id, 'taux_tva', v)} />
                      </div>
                      <div>
                        <label style={fieldLabel}>Date facture *</label>
                        <input type="date" value={f.date_facture || ''} onChange={e => editForm(item.id, 'date_facture', e.target.value)} style={inputUnderline} />
                      </div>
                      <div>
                        <label style={fieldLabel}>Échéance</label>
                        <input type="date" value={f.date_echeance || ''} onChange={e => editForm(item.id, 'date_echeance', e.target.value)} style={inputUnderline} />
                      </div>
                      <div>
                        <label style={fieldLabel}>Statut</label>
                        <select value={f.statut || 'À payer'} onChange={e => editForm(item.id, 'statut', e.target.value)} style={{ ...inputUnderline, cursor: 'pointer' }}>
                          <option value='À payer'>À payer</option>
                          <option value='Payée'>Payée</option>
                        </select>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(2, 1fr)', gap: 16, marginBottom: 14 }}>
                      <div>
                        <label style={fieldLabel}>Fournisseur *</label>
                        <select value={f.fournisseur_id || ''} onChange={e => editForm(item.id, 'fournisseur_id', e.target.value)} style={{ ...inputUnderline, cursor: 'pointer' }}>
                          <option value=''>—</option>
                          {fournisseurs.map(fr => <option key={fr.id} value={fr.id}>{fr.nom}</option>)}
                        </select>
                      </div>
                      <div>
                        <label style={fieldLabel}>Commande</label>
                        <select value={f.commande_id || ''} onChange={e => editForm(item.id, 'commande_id', e.target.value)} style={{ ...inputUnderline, cursor: 'pointer' }}>
                          <option value=''>— Aucune —</option>
                          {commandesDuFournisseur(f.fournisseur_id).map(c => <option key={c.id} value={c.id}>{libelleCommande(c)}</option>)}
                        </select>
                      </div>
                      <div>
                        <label style={fieldLabel}>Projet *</label>
                        <select value={f.projet_id || ''} onChange={e => editForm(item.id, 'projet_id', e.target.value)} style={{ ...inputUnderline, cursor: 'pointer' }}>
                          <option value=''>—</option>
                          {projets.map(p => <option key={p.id} value={p.id}>{p.nom}</option>)}
                        </select>
                      </div>
                      <div>
                        <label style={fieldLabel}>N° facture *</label>
                        <input value={f.numero || ''} onChange={e => editForm(item.id, 'numero', e.target.value)} style={inputUnderline} />
                      </div>
                      <div>
                        <label style={fieldLabel}>{f.avoir ? "Montant de l'avoir HT" : 'Montant HT'}</label>
                        <SaisieMontantTva montantHt={f.montant_ht} tauxTva={f.taux_tva}
                          onChangeMontant={v => editForm(item.id, 'montant_ht', v)}
                          onChangeTaux={v => editForm(item.id, 'taux_tva', v)} />
                      </div>
                      {/* Obligatoires pour valider (voir valider) : soulignées en
                          rouge tant qu'elles sont vides. */}
                      <div>
                        <label style={{ ...fieldLabel, color: f.date_facture ? fieldLabel.color : colors.danger }}>Date facture *</label>
                        <input type="date" value={f.date_facture || ''} onChange={e => editForm(item.id, 'date_facture', e.target.value)} style={{ ...inputUnderline, borderBottomColor: f.date_facture ? colors.line : colors.danger }} />
                      </div>
                      <div>
                        <label style={{ ...fieldLabel, color: f.date_echeance ? fieldLabel.color : colors.danger }}>Échéance *</label>
                        <input type="date" value={f.date_echeance || ''} onChange={e => editForm(item.id, 'date_echeance', e.target.value)} style={{ ...inputUnderline, borderBottomColor: f.date_echeance ? colors.line : colors.danger }} />
                      </div>
                      <div>
                        <label style={fieldLabel}>Statut</label>
                        <select value={f.statut || 'À payer'} onChange={e => editForm(item.id, 'statut', e.target.value)} style={{ ...inputUnderline, cursor: 'pointer' }}>
                          <option value='À payer'>À payer</option>
                          <option value='Payée'>Payée</option>
                        </select>
                      </div>
                    </div>
                  )}

                  {f.type !== 'depense' && f.avoir && (
                    <div style={{ marginBottom: 14 }}>
                      <label style={fieldLabel}>Facture d'origine (facultatif)</label>
                      <select value={f.facture_origine_id || ''} onChange={e => editForm(item.id, 'facture_origine_id', e.target.value)} style={{ ...inputUnderline, cursor: 'pointer' }}>
                        <option value=''>— Aucune —</option>
                        {facturesExistantes
                          .filter(x => x.fournisseur_id === f.fournisseur_id && x.type_facture !== 'avoir' && Number(x.montant_ht) > 0)
                          .map(x => <option key={x.id} value={x.id}>{(x.numero || 'Sans numéro') + ' — ' + fmt(x.montant_ht) + (x.date_facture ? ' · ' + fmtDate(x.date_facture) : '')}</option>)}
                      </select>
                      {item.facture_origine_detectee_id && f.facture_origine_id === item.facture_origine_detectee_id && (
                        <div style={{ fontSize: 11, color: colors.inkFaint, marginTop: 4 }}>Numéro de cette facture repéré dans le PDF de l'avoir.</div>
                      )}
                    </div>
                  )}

                  {f.type !== 'depense' && blocSuiviCommande(item, f)}

                  <div style={{ display: 'flex', gap: 20, alignItems: 'center' }}>
                    <button onClick={() => valider(item)} disabled={busyId === item.id} style={{ ...quietLink, fontSize: 13, ...(f.type !== 'depense' && blocageCommande(commandes.find(c => c.id === f.commande_id)) ? { color: colors.inkFaint, borderBottomColor: colors.inkFaint } : {}) }}>
                      {busyId === item.id ? 'Enregistrement...' : f.type !== 'depense' && blocageCommande(commandes.find(c => c.id === f.commande_id)) ? 'Commande à valider avant la facture' : f.type === 'depense' ? 'Valider → créer la dépense générale' : f.avoir ? 'Valider → créer l\'avoir fournisseur' : 'Valider → créer la facture fournisseur'}
                    </button>
                    {f.type !== 'depense' && f.projet_id && (
                      <button onClick={() => navigate('/projets/' + f.projet_id)} style={{ ...quietLink, fontSize: 12, color: colors.inkFaint, borderBottomColor: colors.inkFaint }}>
                        Voir le projet
                      </button>
                    )}
                    <button onClick={() => rejeter(item)} disabled={busyId === item.id} style={{ ...quietLink, fontSize: 12, color: colors.danger, borderBottomColor: colors.danger }}>
                      Rejeter
                    </button>
                  </div>
                </div>

                {item.fichier_path && (
                  <div style={{ flex: '1 1 360px', minWidth: 280, position: isMobile ? 'static' : 'sticky', top: 16 }}>
                    <iframe src={liensPdf[item.fichier_path] || 'about:blank'} title="Facture" style={{ width: '100%', height: isMobile ? 420 : 560, border: '1px solid ' + colors.line }} />
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
