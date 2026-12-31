import { useEffect, useMemo, useRef, useState, Fragment } from 'react'
import { supabase } from '../lib/supabase'
import PdfPreviewModal from '../components/PdfPreviewModal'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import autoTable from 'jspdf-autotable'
import { syncFactureClientStatut, syncFactureFrsStatut, updateFactureClientPennylane, updateFactureFrsPennylane, envoyerFactureCliAutoPennylane, envoyerFactureFrsAutoPennylane } from '../lib/usePennylane'
import { useIsMobile } from '../lib/useIsMobile'
import { useDroits } from '../lib/useDroits'
import { useRelance } from '../lib/useRelance'
import { ModalRelance } from '../components/ModalRelance'
import { calculerLigne, getNatureLigne, natureLigneVersChamps, ligneCompteDansTotal, natureLigneDepuisTexte, NATURE_LIGNE_OPTIONS, calculerEcheance, resteADepenserParCoeff, montantRemiseProjet, fmtEUR as fmt, fmtDateFr as fmtDate } from '../lib/calculs'
import { creerDocumentPDF, INK, MUTED, LINE, WARNING, WARNING_BG, fmt as fmtEUR, enTeteDocument, bandeauHaut, titreSection, blocMetaEtDestinataire, blocTotaux, blocConditionsEtSignature, piedDePage, lignesAdresse, TABLE_STYLE, TABLE_HEAD_STYLE, TABLE_FOOT_STYLE, TABLE_ALT_ROW_STYLE, libelleTotal, montantTotal } from '../lib/pdfStyle'
import { ajouterPagesCGV } from '../lib/pdfCgv'
import { genererFactureCliPDF } from '../lib/pdfFacture'
import { chargerProfilsParEmail, contactPourProjet } from '../lib/contacts'
import { L, fmtMontant, fmtDate as fmtDatePdf } from '../lib/pdfI18n'
import { getBankAccounts, getTransactionsPourRapprochement } from '../lib/useQonto'
import { rapprocherFactures, appliquerRapprochement } from '../lib/rapprochement'
import { chargerPaiements, avecPaiements } from '../lib/paiements'
import { PaiementsFacture } from '../components/PaiementsFacture'
import { envoyerEmailOutlook, creerBrouillonOutlook } from '../lib/useOutlook'
import { colors, fonts, eyebrow, sectionTitle, quietLink, marker, statutProjetMarker } from '../lib/theme'
import { enStandby, peutEtreEnStandby, statutAffiche } from '../lib/standby'
import { IconApercu, IconEnvoyer, IconPieces, IconSupprimer, IconGlisser, IconDupliquer } from '../components/Icons'
import { SaisieMontantTva } from '../components/SaisieMontantTva'
import { SelecteurFournisseur } from '../components/SelecteurFournisseur'
import { aDeLaMiseEnForme, mettreEnPage, dessiner, hauteurLigne, PALETTE_COULEURS } from '../lib/pdfRichText'
import { markupVersHtml, domVersMarkup, interceptionEntree, interceptionCollage } from '../lib/richTextEditeur'
import { estSigne, photoDevis, totalVenteNet, comparerAuDevisSigne, detailAvenant } from '../lib/avenants'
import { genererAvenantPDF } from '../lib/pdfAvenant'
import { SuiviAvenants } from '../components/SuiviAvenants'
import { useLiensDocuments, lienDocument } from '../lib/documents'
import { estAvoir, avoirsDeLaFacture, resteApresAvoirs, facturesImputables, imputerAvoirFrs, avoirsAMarquerPayes } from '../lib/avoirsFrs'
import { blocageCommande, mentionStatutCommande } from '../lib/commandesFrs'
import { SelecteurBatiment } from '../components/SelecteurBatiment'
import { SelecteurClient } from '../components/SelecteurClient'
import { libelleBatiment } from '../lib/batiments'

const TABS = [
  { id: 'infos', label: 'Infos' },
  { id: 'lignes', label: 'Lignes' },
  { id: 'commandes', label: 'Commandes frs' },
  { id: 'factures_frs', label: 'Factures frs' },
  { id: 'factures_cli', label: 'Factures clients' },
  { id: 'rentabilite', label: 'Rentabilité' },
  { id: 'documents', label: 'Documents' },
]

// 'Brouillon' = devis en cours de préparation, pas encore envoyé au client ;
// 'Perdu' = devis refusé / projet abandonné (statut terminal, hors flux normal).
const STATUTS_PROJET = ['Brouillon', 'Devis envoyé', 'Devis signé', 'En cours', 'Finalisation', 'Clôturé', 'Perdu']
const STATUTS_CMD = ['Brouillon', 'Validée', 'Annulée']
const STATUTS_FFRS = ['À payer', 'Payée']
const STATUTS_FCLI = ['À envoyer', 'Envoyée', 'Payée']
// Couleurs de statut, cohérentes avec les autres pages de l'app — voir
// STATUT_COMMANDE_MARKER (Fournisseurs.jsx) et STATUT_MARKER
// (FacturesClients.jsx / FacturesFournisseurs.jsx / CommandesFournisseurs.jsx)
// pour ces mêmes statuts ailleurs dans l'app.
const STATUT_COMMANDE_MARKER = { 'Brouillon': colors.inkFaint, 'Validée': colors.success, 'Annulée': colors.danger }
const STATUT_FFRS_MARKER = { 'À payer': colors.warning, 'Payée': colors.success }
const STATUT_FCLI_MARKER = { 'À envoyer': colors.inkFaint, 'Envoyée': colors.focus, 'Payée': colors.success }
// Accent utilisé pour les éléments hors statut (marge/coefficient, synchro
// Pennylane, pièces jointes) — distinct de colors.focus déjà réservé à la
// colonne Achat dans les tableaux de lignes, pour garder ces informations
// visuellement séparées.
const ACCENT_MARGE = '#6b5b7a'
// Supabase Storage n'a pas de vrais dossiers : list('projets/<id>') renvoie
// aussi "officiels" comme une entrée (c'est le sous-dossier utilisé par la
// section "Documents officiels" juste au-dessus, voir uploads plus bas)
// et les éventuels fichiers techniques (.emptyFolderPlaceholder...). Cette
// fonction filtre ces entrées fantômes pour ne garder que les vrais
// documents affichés dans "Documents du projet".
const estUnDocumentReel = d => !!d.name && !d.name.startsWith('.') && d.name !== 'officiels'

// Nom de fichier unique pour le storage : horodatage + nom nettoyé (mêmes
// règles que les autres uploads de ce fichier).
const nomFichierHorodate = nom => Date.now() + '_' + String(nom).replace(/[^a-zA-Z0-9._-]/g, '_')
// Taux de TVA sélectionnables sur un projet (devis + facture client — les
// commandes fournisseurs ont leur propre régime, voir "regime_tva" et
// generateCmdPDF, car un même projet peut mêler fournisseurs classiques et
// sous-traitants BTP en autoliquidation).
const TAUX_TVA_OPTIONS = [20, 10, 5.5, 0]

const inputUnderline = {
  width: '100%', padding: '8px 2px', background: 'transparent', border: 'none',
  borderBottom: '1px solid ' + colors.line, fontSize: 13, boxSizing: 'border-box',
  fontFamily: fonts.display, color: colors.ink,
}
const fieldLabel = { display: 'block', fontSize: 11, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 6 }
const btnPrimary = { background: colors.ink, color: colors.surface, border: 'none', padding: '9px 18px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }
const btnGhost = { background: 'none', color: colors.inkMuted, border: '1px solid ' + colors.line, padding: '9px 16px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer' }
const btnPrimarySmall = { ...btnPrimary, padding: '6px 14px', fontSize: 12 }
// Bouton icône seule (Aperçu/Envoyer/Pièces/Supprimer dans les tableaux
// commandes/factures) — remplace les libellés texte de quietLink pour
// alléger visuellement une ligne qui a déjà beaucoup de colonnes ; le
// libellé reste accessible via `title` (infobulle) plutôt que disparaître.
// `color` par défaut hérite de inkMuted comme quietLink, sauf override
// (ex. colors.danger pour Supprimer, ACCENT_MARGE pour Pièces).
const iconBtn = (color) => ({
  background: 'none', border: 'none', padding: 5, margin: 0, cursor: 'pointer',
  color: color || colors.inkMuted, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  borderRadius: 3, lineHeight: 0,
})
// Style des champs d'édition inline dans les tableaux — souligné, teinte
// warning tant que la ligne a des changements non enregistrés (voir
// cellInput dans tresorerie/Depenses.jsx pour le même principe).
const cellInput = isEdited => ({
  padding: '3px 6px', border: 'none', borderBottom: '1px solid ' + (isEdited ? colors.warning : 'transparent'),
  fontSize: 12, background: 'transparent', boxSizing: 'border-box', width: '100%', fontFamily: fonts.display, color: colors.ink,
})

// Boutons G/I/S de la mini-toolbar au-dessus de la zone de descriptif —
// voir formaterSelectionLigne (document.execCommand sur le contentEditable)
// et lib/richTextEditeur.js/lib/pdfRichText.js pour le format stocké en
// base (**gras**, _italique_, ~souligné~, interprété au rendu PDF du devis).
const BOUTONS_FORMAT = [
  { commande: 'bold', label: 'G', titre: 'Gras', style: { fontWeight: 700 } },
  { commande: 'italic', label: 'I', titre: 'Italique', style: { fontStyle: 'italic' } },
  { commande: 'underline', label: 'S', titre: 'Souligné', style: { textDecoration: 'underline' } },
]

// Largeur (mm) de la colonne "Désignation" dans les 3 tableaux de lignes du
// devis (détail par lot, lignes sans lot, options) — identique partout, ces
// trois tableaux partageant exactement les mêmes largeurs de colonnes fixes
// (voir columnStyles de chaque autoTable ci-dessous : 14+14+12+28+28=96mm).
// Calculée une fois ici plutôt que lue sur data.cell.width dans les hooks :
// au moment où didParseCell s'exécute, les largeurs de colonnes "auto" ne
// sont pas encore résolues par autoTable (data.cell.width y vaut 0),
// seulement au tracé — recalculer la largeur nous-mêmes évite de dépendre
// de cet ordre d'exécution interne à la librairie.
// 210 (largeur A4) - 14 - 14 (marges) - (14+14+12+28+28) (autres colonnes)
const LARGEUR_COL_DESIGNATION_MM = 210 - 14 - 14 - (14 + 14 + 12 + 28 + 28)

// didParseCell/didDrawCell pour la colonne "Désignation" (index 1) des
// tableaux de lignes du devis PDF — gère le gras/italique/souligné saisis
// via **texte**/_texte_/~texte~ (voir lib/pdfRichText.js et les boutons
// G/I/S du textarea de ligne). jspdf-autotable ne sachant dessiner qu'un
// seul style par cellule, on reprend nous-mêmes entièrement la mise en page
// et le tracé de cette colonne quand une ligne contient un marqueur — les
// autres colonnes et les lignes sans marqueur restent gérées normalement
// par autoTable (aucun changement de rendu pour elles).
function hooksColonneDesignation(fontSize, cellPadding) {
  return {
    didParseCell: data => {
      if (data.section !== 'body' || data.column.index !== 1) return
      const raw = String(data.cell.raw ?? '')
      if (!aDeLaMiseEnForme(raw)) return
      const maxWidth = LARGEUR_COL_DESIGNATION_MM - cellPadding * 2
      const { lineCount } = mettreEnPage(data.doc, raw, { fontSize, maxWidth })
      data.cell.text = []
      data.cell.styles.minCellHeight = lineCount * hauteurLigne(fontSize) + cellPadding * 2
    },
    didDrawCell: data => {
      if (data.section !== 'body' || data.column.index !== 1) return
      const raw = String(data.cell.raw ?? '')
      if (!aDeLaMiseEnForme(raw)) return
      const maxWidth = LARGEUR_COL_DESIGNATION_MM - cellPadding * 2
      const { lines } = mettreEnPage(data.doc, raw, { fontSize, maxWidth })
      dessiner(data.doc, lines, {
        x: data.cell.x + cellPadding,
        y: data.cell.y + cellPadding + fontSize * 0.3528 * 0.8,
        fontSize, color: INK,
      })
    },
  }
}

export default function ProjetDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const isMobile = useIsMobile()
  // Droits par rôle (voir sql/droits_roles_migration.sql,
  // src/lib/useDroits.js) — restreint la création/validation/modification
  // des commandes, la validation des factures frs, la création de
  // factures client et l'envoi vers Pennylane selon le rôle de la
  // personne connectée.
  const { aDroit } = useDroits()
  // Bouton "Relancer" (facture client en retard) — logique partagée avec le
  // Dashboard et la page "Factures clients", voir src/lib/useRelance.js et
  // components/ModalRelance.jsx.
  const relance = useRelance()
  // Un lien depuis le Dashboard (ex: "Factures clients à encaisser") peut
  // demander d'arriver directement sur le bon onglet — et sur la bonne
  // ligne (focusId, voir plus bas) — plutôt que sur "Infos" par défaut, ce
  // qui évitait de devoir rechercher la facture à la main pour la
  // télécharger. `tab` n'est lu qu'à l'ouverture (état initial) : changer
  // d'onglet ensuite ne dépend plus de location.state.
  const [tab, setTab] = useState(location.state?.tab || 'infos')
  // Ligne à mettre en évidence/scroller au chargement (commande, facture
  // frs ou cli) — voir l'useEffect de scroll plus bas et les `id`
  // `row-<id>` posés sur les <tr> correspondants.
  const focusId = location.state?.focusId || null
  const [projet, setProjet] = useState(null)
  const [loading, setLoading] = useState(true)
  // Contact à afficher sur les devis/factures/bons de commande — celui du
  // créateur du projet (voir lib/contacts.js), chargé une fois avec le
  // reste des données du projet.
  const [profilsParEmail, setProfilsParEmail] = useState(new Map())
  const [fournisseurs, setFournisseurs] = useState([])
  const [clientsListe, setClientsListe] = useState([]) // pour le sélecteur "Client" du formulaire Infos — voir saveInfos
  // Bâtiments (sql/batiments_migration.sql, lib/batiments.js) : celui du
  // projet s'affiche dans l'en-tête et les infos, et se choisit dans
  // « Modifier » parmi ceux du client.
  const [batimentsListe, setBatimentsListe] = useState([])
  // Contacts du client choisi, pour le sélecteur "Contact" du formulaire
  // Infos (voir fetchContactsEdit/saveInfos) — demandé par Louis, nov.
  // 2026 : un client type ESA a plusieurs personnes côté commercial, le
  // bon interlocuteur peut changer d'un projet à l'autre et doit pouvoir
  // être corrigé après coup, pas seulement à la création.
  const [contactsEditClient, setContactsEditClient] = useState([])
  // Versions signées du devis (n°0 = devis signé, puis un enregistrement
  // par avenant validé) — voir lib/avenants.js et
  // sql/projet_avenants_migration.sql. Vide tant que le devis n'est pas
  // signé, ou si la migration n'est pas encore passée (suivi inactif).
  const [avenants, setAvenants] = useState([])
  const [commandes, setCommandes] = useState([])
  const [facturesFrs, setFacturesFrs] = useState([])
  const [facturesCli, setFacturesCli] = useState([])
  const [lignes, setLignes] = useState([])
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [error, setError] = useState('')
  const [editInfos, setEditInfos] = useState(false)
  const [formInfos, setFormInfos] = useState({})
  const [standbyBusy, setStandbyBusy] = useState(false)
  const [infosError, setInfosError] = useState('')
  const [formCmd, setFormCmd] = useState({ fournisseur_id: '', numero: '', description: '', montant_ht: '', taux_tva: 20, statut: 'Brouillon', date_commande: '', regime_tva: 'normale' })
  const [formFfrs, setFormFfrs] = useState({ fournisseur_id: '', commande_id: '', numero: '', montant_ht: '', taux_tva: 20, statut: 'À payer', date_facture: '', date_echeance: '' })
  // type_facture / paiement_comptant : voir sql/facture_cli_type_migration.sql
  // — choisis une seule fois à la création, non modifiables ensuite (comme
  // le numéro). paiement_comptant n'a de sens que pour une facture d'acompte.
  // origine_facture_id : champ UI seulement (sélecteur de la facture
  // corrigée par un avoir) — jamais envoyé tel quel en base, voir
  // ajouterFactureCli qui construit facture_origine_id/facture_origine_numero
  // à part (sql/avoir_facture_cli_migration.sql).
  const [formFcli, setFormFcli] = useState({ numero: '', montant_ht: '', statut: 'À envoyer', date_facture: '', date_echeance: '', type_facture: 'avancement', paiement_comptant: false, origine_facture_id: '' })
  // Saisie auxiliaire "% du devis" pour la nouvelle facture client — ne va
  // pas en base (seul montant_ht est stocké), sert juste à calculer le
  // montant HT à partir d'un pourcentage d'avancement (situation de travaux).
  const [formFcliPct, setFormFcliPct] = useState('')
  const [fileFfrs, setFileFfrs] = useState(null) // PDF sélectionné pour la nouvelle facture fournisseur
  const [fileCmd, setFileCmd] = useState(null) // PDF (devis ou facture fournisseur) obligatoire à la création d'une commande
  const [pennylaneBusy, setPennylaneBusy] = useState(null) // id de la facture en cours de synchro
  const [pennylaneError, setPennylaneError] = useState('')
  const [rapprochementBusy, setRapprochementBusy] = useState(null) // 'cli' | 'frs' | 'confirm:<id>' en cours
  const [rapprochementError, setRapprochementError] = useState('')
  const [suggestionsQontoCli, setSuggestionsQontoCli] = useState([])
  const [suggestionsQontoFrs, setSuggestionsQontoFrs] = useState([])
  const [paiements, setPaiements] = useState([]) // virements rattachés aux factures (lib/paiements.js)
  const [facCliEditees, setFacCliEditees] = useState({}) // édition inline factures clients
  const [facFrsEditees, setFacFrsEditees] = useState({}) // édition inline factures fournisseurs
  const [lignesEditees, setLignesEditees] = useState({}) // { [id]: {champ: valeur} }
  const [savingLignes, setSavingLignes] = useState(false)
  // Mini-toolbar G/I/S au-dessus de la zone de descriptif — affichée
  // seulement pour la ligne actuellement en cours d'édition (voir onFocus/
  // onBlur ci-dessous). ligneTextareaRefs garde le nœud DOM contentEditable
  // de chaque ligne pour que formaterSelectionLigne puisse y appliquer
  // document.execCommand, sans avoir à créer un ref React par ligne dans la
  // boucle.
  const [ligneFocusDescriptif, setLigneFocusDescriptif] = useState(null)
  const ligneTextareaRefs = useRef({})
  // Incrémenté par le bouton "Annuler" (abandon des modifications non
  // enregistrées) — inclus dans la `key` du contentEditable de chaque
  // descriptif pour forcer son remontage (donc sa réinitialisation depuis
  // la valeur d'origine) à ce moment précis, seul cas où le contenu affiché
  // doit revenir en arrière sans que la ligne elle-même ait changé — voir
  // le ref du contentEditable plus bas pour le reste de la logique
  // d'initialisation (qui ne touche sinon jamais le DOM après le premier
  // affichage, pour ne pas perdre la frappe ou le curseur de l'utilisateur).
  const [resetDescriptifsToken, setResetDescriptifsToken] = useState(0)
  const [dupliquerBusy, setDupliquerBusy] = useState(false) // duplication du projet (devis + lignes) en cours
  // Fenêtre de confirmation "maison" plutôt que window.confirm() : sur
  // Safari, si l'utilisateur a un jour coché « Empêcher cette page de
  // créer d'autres boîtes de dialogue » (proposé par Safari après une
  // confirm()/alert() quelconque), TOUTES les confirm()/alert() suivantes
  // de la page sont bloquées silencieusement — clic sur "Dupliquer" sans
  // le moindre message ni erreur. Une modale intégrée à l'ERP ne dépend
  // plus de cette fonctionnalité navigateur.
  const [confirmDupliquerOuvert, setConfirmDupliquerOuvert] = useState(false)
  // Sélection multiple de lignes de devis (onglet Lignes) pour suppression
  // groupée — voir supprimerLignesSelectionnees. Une modale "maison" est
  // utilisée pour la confirmation, comme pour la duplication de projet
  // ci-dessus (même raison : éviter tout window.confirm()).
  const [lignesSelectionnees, setLignesSelectionnees] = useState(() => new Set())
  const [confirmSuppressionLignesOuvert, setConfirmSuppressionLignesOuvert] = useState(false)
  const [suppressionLignesBusy, setSuppressionLignesBusy] = useState(false)
  const [lotsReduits, setLotsReduits] = useState({}) // { [lotNumero]: true/false }
  // Glisser-déposer d'une ligne vers un autre lot (onglet Lignes) — voir
  // deplacerLigne. `ligneDrag` retient la ligne en cours de glissement
  // (id + lot d'origine), `ligneDragOverKey` la cible survolée en ce moment
  // (id de ligne, ou 'lot:<numero>'/'lot:sans' pour un dépôt en fin de
  // groupe) pour l'indication visuelle, et `ligneDragBusy` empêche deux
  // dépôts concurrents pendant l'enregistrement Supabase.
  const [ligneDrag, setLigneDrag] = useState(null) // { id, lot } | null
  const [ligneDragOverKey, setLigneDragOverKey] = useState(null)
  const [ligneDragBusy, setLigneDragBusy] = useState(false)
  // Duplication d'une ligne (bouton dans la colonne N°, voir
  // dupliquerLigne) — anti double-clic pendant l'enregistrement Supabase,
  // même principe que ligneDragBusy.
  const [ligneDuplicationBusy, setLigneDuplicationBusy] = useState(false)
  // Modification groupée du coefficient sur les lignes cochées (colonne N°)
  // — voir modifierCoeffSelection ; pratique pour appliquer un même
  // coefficient à tout un lot d'un coup (cocher "tout sélectionner" dans
  // son en-tête) plutôt que ligne par ligne. Modale "maison" comme
  // confirmSuppressionLignesOuvert (pas de window.prompt(), même anti-motif
  // que confirmDupliquerOuvert plus haut).
  const [coeffLotOuvert, setCoeffLotOuvert] = useState(false)
  const [coeffLotValeur, setCoeffLotValeur] = useState('')
  const [coeffLotBusy, setCoeffLotBusy] = useState(false)
  const [coeffLotError, setCoeffLotError] = useState('')
  const [showAddLigne, setShowAddLigne] = useState(false)
  const [ligneError, setLigneError] = useState('')
  const [showAddLot, setShowAddLot] = useState(false)
  const [formLot, setFormLot] = useState({ categorie: '', descriptif: '' })
  const [savingLot, setSavingLot] = useState(false)
  const [lotError, setLotError] = useState('')
  // Remise exceptionnelle sur le total du devis (demandé par Louis) — voir
  // le bouton "Remise exceptionnelle" de l'onglet Lignes, ouvrirRemise() et
  // enregistrerRemise() plus bas, et montantRemiseProjet/totalVenteNetRemise
  // (lib/calculs.js) pour le calcul lui-même. `formRemise` reflète toujours
  // l'état ENREGISTRÉ (projet.remise_*) à l'ouverture du panneau — pas un
  // formulaire vierge comme "Nouveau lot" ci-dessus, puisqu'on édite une
  // valeur déjà existante.
  const [showRemise, setShowRemise] = useState(false)
  const [formRemise, setFormRemise] = useState({ active: false, type: 'pourcentage', valeur: '' })
  const [savingRemise, setSavingRemise] = useState(false)
  const [remiseError, setRemiseError] = useState('')
  // Édition d'un lot existant (catégorie, descriptif) — voir
  // ouvrirEditionLot/enregistrerEditionLot. `lotEnEdition` retient le
  // numéro du lot en cours d'édition. Le N° lui-même n'est plus éditable à
  // la main depuis ce correctif — voir renumeroterLots : il reflète
  // toujours automatiquement la position du lot (1, 2, 3... sans trou),
  // recalculé après chaque glisser-déposer, création ou suppression de lot.
  const [lotEnEdition, setLotEnEdition] = useState(null)
  const [formLotEdit, setFormLotEdit] = useState({ categorie: '', descriptif: '' })
  const [savingLotEdit, setSavingLotEdit] = useState(false)
  const [lotEditError, setLotEditError] = useState('')
  // "Transformer en lot" — convertit en un clic tout le groupe "Lignes sans
  // lot" en un vrai lot nommé (Louis voulait pouvoir nommer et déplacer ce
  // groupe comme LOT 2/3/4/5, ce qu'il ne peut pas faire tant que les
  // lignes n'appartiennent à aucun lot réel) — voir transformerSansLotEnLot.
  const [showTransformSansLot, setShowTransformSansLot] = useState(false)
  const [formTransformSansLot, setFormTransformSansLot] = useState({ categorie: '', descriptif: '' })
  const [savingTransformSansLot, setSavingTransformSansLot] = useState(false)
  const [transformSansLotError, setTransformSansLotError] = useState('')
  // Glisser-déposer d'un LOT pour le réordonner (distinct du glissement de
  // ligne ci-dessus, qui déplace une ligne entre lots) — voir deplacerLot.
  // `lotDrag` retient le numéro du lot en cours de glissement, `lotDragOverNumero`
  // la cible survolée ('fin' = après le dernier lot) pour l'indication
  // visuelle, `lotDragBusy` empêche deux dépôts concurrents.
  const [lotDrag, setLotDrag] = useState(null)
  // '' = rien survolé pour l'instant (distinct de `null`, qui signifie "zone
  // de fin de liste" une fois réellement survolée — voir onDragOverLot).
  const [lotDragOverNumero, setLotDragOverNumero] = useState('')
  const [lotDragBusy, setLotDragBusy] = useState(false)
  const [showValidation, setShowValidation] = useState(false) // modale de validation étape
  const [validationDoc, setValidationDoc] = useState(null) // fichier uploadé
  const [validationDate, setValidationDate] = useState('') // date de début
  const [validationError, setValidationError] = useState('')
  const [validating, setValidating] = useState(false)
  // prix_vente_ht : saisi uniquement pour la nature "Honoraire" (vente
  // seule, sans achat) — voir le formulaire "Nouvelle ligne" et
  // ajouterLigne, qui l'utilise à la place de prix_achat_ht × coeff.
  const [formLigne, setFormLigne] = useState({ lot: '', descriptif: '', unite: '', qte: '', prix_achat_ht: '', coeff: '1.30', prix_vente_ht: '', type: 'ligne', nature: 'negoce' })
  const [savingLigne, setSavingLigne] = useState(false)
  const [modeLignes, setModeLignes] = useState({}) // { [ligneId]: 'ac' | 'vc' | 'av' }
  // Garde-fous anti double-clic : sans ça, un clic rapide en double (ou un
  // double-tap mobile) pendant l'aller-retour réseau peut créer deux
  // commandes/factures pour une seule saisie — pour une facture client,
  // ça consomme même deux numéros de facture réels (next_facture_numero)
  // pour une seule facture voulue, ce qui n'est pas anodin (numérotation
  // légale, pas de "renumérotation" propre possible après coup).
  const [savingCmd, setSavingCmd] = useState(false)
  const [savingFactureFrs, setSavingFactureFrs] = useState(false)
  const [savingFactureCli, setSavingFactureCli] = useState(false)

  // Échéance de facture auto-calculée depuis les conditions de paiement du
  // tiers (voir calculerEcheance dans lib/calculs.js) — true = le champ
  // "Date échéance" du formulaire de création suit automatiquement la date
  // de facture / le tiers sélectionné ; false = déverrouillé après
  // confirmation explicite de l'utilisateur pour une saisie manuelle (voir
  // le bouton 🔓 à côté du champ). Même principe pour les factures déjà
  // créées : `echeanceXxxDeverrouillees` liste les factures dont l'échéance
  // a été modifiée à la main dans cette session (une confirmation est
  // redemandée pour chaque nouvelle facture, comme pour cmdDeverrouillees).
  const [echeanceFfrsVerrouillee, setEcheanceFfrsVerrouillee] = useState(true)
  const [echeanceFcliVerrouillee, setEcheanceFcliVerrouillee] = useState(true)
  const [echeanceFrsDeverrouillees, setEcheanceFrsDeverrouillees] = useState(new Set())
  const [echeanceCliDeverrouillees, setEcheanceCliDeverrouillees] = useState(new Set())

  // Nature effective d'une ligne (negoce/option/variante_active/
  // variante_inactive/texte), en tenant compte d'une édition non encore
  // enregistrée — même principe que getLigneVal pour qte/prix, pour que le
  // sélecteur "Nature" et l'export PDF restent cohérents avec ce qui est
  // affiché à l'écran sans obliger à sauvegarder d'abord.
  function getNatureEff(l) {
    const cat = getLigneVal(l, 'categorie_ligne') || 'negoce'
    const activeRaw = getLigneVal(l, 'variante_active')
    const active = activeRaw === '' ? true : activeRaw
    return getNatureLigne(cat, active)
  }

  function editLigneNature(ligneId, nature) {
    const champs = natureLigneVersChamps(nature)
    setLignesEditees(prev => {
      const enCours = { ...(prev[ligneId] || {}), ...champs }
      if (nature === 'honoraire') {
        // Bascule vers "Honoraire" (vente seule) : force achat et coeff à
        // vide/zéro et recalcule le total à partir du prix de vente actuel
        // — même logique que calculerLigne (mode 'honoraire'), pour qu'un
        // achat déjà saisi avant la bascule ne reste pas compté.
        const ligne = lignes.find(l => l.id === ligneId)
        const qte = parseFloat(enCours.qte ?? ligne?.qte) || 0
        const puVente = parseFloat(enCours.prix_unit_ht ?? ligne?.prix_unit_ht) || 0
        enCours.prix_achat_ht = '0'
        enCours.coeff = ''
        enCours.total_ht = qte * puVente
        enCours.total_achat = 0
      }
      return { ...prev, [ligneId]: enCours }
    })
  }
  function generateDevisPDF(lang = 'fr') {
    const t = L[lang]
    const doc = creerDocumentPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
    // Valeurs "effectives" (édition en cours non enregistrée comprise, via
    // getLigneVal — même logique que ce qui s'affiche à l'écran) plutôt que
    // les valeurs brutes de `lignes` (dernier état enregistré en base) : sans
    // ça, éditer une ligne puis exporter le devis SANS avoir cliqué sur
    // "Enregistrer les modifications" produisait un devis à 0 € — le PDF
    // lisait les totaux stockés en base, pas ce qui est réellement affiché
    // à l'écran au moment de l'export.
    const lignesEff = lignes.map(l => {
      if (l.type !== 'ligne') return l
      const qte = parseFloat(getLigneVal(l, 'qte')) || 0
      const prixUnit = parseFloat(getLigneVal(l, 'prix_unit_ht')) || 0
      const prixAchat = parseFloat(getLigneVal(l, 'prix_achat_ht')) || 0
      // Nature (négoce/option/variante/texte) elle aussi lue via getLigneVal,
      // pour qu'un changement de nature pas encore sauvegardé soit déjà pris
      // en compte à l'export — même logique que pour qte/prix ci-dessus.
      const categorieLigne = getLigneVal(l, 'categorie_ligne') || 'negoce'
      const varianteActiveRaw = getLigneVal(l, 'variante_active')
      const varianteActive = varianteActiveRaw === '' ? true : varianteActiveRaw
      return { ...l, qte, prix_unit_ht: prixUnit, prix_achat_ht: prixAchat, total_ht: qte * prixUnit, total_achat: qte * prixAchat, categorie_ligne: categorieLigne, variante_active: varianteActive }
    })
    const lotsData = lignesEff.filter(l => l.type === 'lot').map(lot => {
      // Options / variantes non retenues / texte n'entrent jamais dans le
      // total du lot ni n'apparaissent dans son détail — voir plus bas la
      // section "Options" séparée et ligneCompteDansTotal (lib/calculs.js).
      const enfants = lignesEff.filter(l => l.type === 'ligne' && l.lot === lot.numero && ligneCompteDansTotal(l))
      return {
        ...lot,
        total_ht: enfants.reduce((s, l) => s + (l.total_ht || 0), 0),
        total_achat: enfants.reduce((s, l) => s + (l.total_achat || 0), 0),
      }
    })
    const lignesParLot = lignesEff.reduce((acc, l) => {
      if (l.type !== 'lot') { const lot = l.lot || 'sans'; if (!acc[lot]) acc[lot] = []; acc[lot].push(l) }
      return acc
    }, {})
    // Lignes/titres créés sans être rattachés à un lot — un devis simple
    // (pas de découpage en lots) n'a QUE des lignes comme ça. Il faut les
    // compter dans le total ET les faire apparaître dans le détail, sinon un
    // devis sans lot ressort systématiquement à 0 € avec un PDF vide.
    const lignesSansLot = lignesEff.filter(l => (l.type === 'ligne' || l.type === 'titre') && !l.lot)
    // Options proposées (toutes, tous lots confondus) : hors total principal,
    // regroupées dans leur propre section en fin de devis avec un sous-total
    // à part — voir plus bas "PAGE OPTIONS".
    const lignesOptions = lignesEff.filter(l => l.type === 'ligne' && l.categorie_ligne === 'option')
    const totalOptions = lignesOptions.reduce((s, l) => s + (l.total_ht || 0), 0)
    // Formatage sans séparateur de milliers problématique — voir fmtMontant
    // (lib/pdfI18n.js) pour la raison (caractère parasite affiché par jsPDF).
    // Pas de "EUR"/"€" ajouté ici : titreSection (pdfStyle.js) dessine le €
    // séparément, en Helvetica — voir la note sur le glyphe manquant en
    // Courier dans pdfStyle.js. null quand il n'y a rien à afficher (au
    // lieu d'un tiret cadratin) : titreSection saute alors le montant.
    const fmtN = n => (n > 0 ? fmtMontant(n, lang) : null)
    const totalHT = lotsData.reduce((s, l) => s + (l.total_ht || 0), 0)
      + lignesSansLot.filter(l => l.type === 'ligne' && ligneCompteDansTotal(l)).reduce((s, l) => s + (l.total_ht || 0), 0)
    // Taux de TVA du projet (réglage "TVA" dans l'onglet Infos) — 20 % par
    // défaut, mais peut être ramené à 10 / 5,5 / 0 % (client exonéré, taux
    // réduit...). Ne concerne que devis + facture client, pas les commandes
    // fournisseurs (leur TVA dépend du fournisseur, pas du client).
    const tauxTva = Number(projet.taux_tva ?? 20)
    // Remise exceptionnelle (onglet Lignes) — appliquée seulement ici, sur
    // le total final (totalHT ci-dessus reste le total brut des lignes,
    // utilisé plus haut pour la synthèse des lots : son détail doit
    // continuer à s'additionner correctement). TVA/TTC calculées sur le net.
    const montantRemisePdf = montantRemiseProjet(projet, totalHT)
    const totalHTNet = totalHT - montantRemisePdf
    const totalTVA = totalHTNet * (tauxTva / 100)
    const totalTTC = totalHTNet + totalTVA
    const numero = 'DEV-' + projet.nom.replace(/[^a-zA-Z0-9]/g, '').substring(0, 10).toUpperCase() + '-' + new Date().getFullYear()

    // ── PAGE 1 : PRÉSENTATION ─────────────────────────────────
    // Bandeau PROJET (nom + dates) à droite du bandeau CLIENT — mêmes infos
    // que celles affichées plus bas dans l'app, reprises ici en tête plutôt
    // que dans le texte libre qui suivait avant (retour de Louis/Alexis sur
    // la maquette : voir la conversation, "SYNTHÈSE DES LOTS" doit remplir
    // la page 1 avec le reste des infos, pas commencer une nouvelle page).
    const debutFin = [
      projet.date_debut ? t.debutCourt + fmtDatePdf(projet.date_debut, lang) : null,
      projet.date_fin_prevue ? t.finCourt + fmtDatePdf(projet.date_fin_prevue, lang) : null,
    ].filter(Boolean).join('   ')
    let y = enTeteDocument(doc, { titre: t.titreDevis, lang, contact: contactPourProjet(projet, profilsParEmail) })
    y = blocMetaEtDestinataire(doc, y, {
      metaGauche: [
        [t.numeroDevis, numero],
        [t.date, fmtDatePdf(new Date(), lang)],
        [t.validite, t.jours30],
      ],
      destinataire: { titre: t.client, lignes: [projet.clients?.nom, ...lignesAdresse(projet.clients, lang)] },
      destinataireDroite: { titre: t.projetLabel.replace(/\s*:\s*$/, ''), lignes: [projet.nom, debutFin || null] },
    })

    // Le reste des infos projet (adresse chantier, surface, accès, notes) —
    // nom + dates déjà affichés dans le bandeau PROJET ci-dessus.
    if (projet.adresse_chantier) {
      doc.setFontSize(8.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUTED)
      const adresseLignes = doc.splitTextToSize(t.adresseChantier + projet.adresse_chantier, 182)
      doc.text(adresseLignes, 14, y); y += adresseLignes.length * 4.5 + 1.5
    }
    if (projet.surface) {
      doc.setFontSize(8)
      doc.text(t.surface + projet.surface + ' m²', 14, y)
      y += 6
    }
    if (projet.acces_livraison) {
      doc.setFontSize(8)
      doc.text(t.accesLivraison + projet.acces_livraison, 14, y)
      y += 6
    }
    if (projet.notes) {
      // Hauteur du cadre calculée sur le nombre réel de lignes après
      // retour à la ligne automatique — avant, le cadre avait une hauteur
      // fixe (20mm, ~2 lignes) : une note un peu longue (3 lignes ou plus)
      // débordait hors du cadre jaune et venait chevaucher le texte suivant
      // (synthèse des lots / nom du projet suivant selon les cas).
      doc.setFontSize(8); doc.setFont('helvetica', 'italic')
      const notesLines = doc.splitTextToSize(projet.notes, 174)
      const notesBoxH = Math.max(20, notesLines.length * 4 + 10)
      doc.setDrawColor(...LINE); doc.setLineWidth(0.2)
      doc.rect(14, y, 182, notesBoxH)
      doc.setTextColor(...MUTED)
      doc.text(notesLines, 18, y + 7)
      y += notesBoxH + 6
    }
    y += 4

    // ── SYNTHÈSE DES LOTS (page dédiée, juste après la page 1) ────────
    // Récap "un lot = une ligne = un prix" avant le détail page par page
    // qui suit — pour que le client voie d'un coup d'œil la répartition du
    // prix par lot sans avoir à feuilleter tout le devis. Ne liste que les
    // lots qui ont effectivement une page détail plus bas (même filtre que
    // lignesReellesLot dans la boucle "PAGES DÉTAIL PAR LOT" ci-dessous) —
    // un lot vide ou uniquement composé d'Options n'apparaît pas ici non
    // plus. Tableau sobre (mêmes styles que les tableaux détaillés plus
    // bas) — pas de couleurs par lot ni de pourcentage, juste le nom du lot
    // et son prix.
    const lotsAvecDetail = lotsData.filter(lot => {
      const lg = lignesParLot[lot.numero] || []
      return lg.some(l => l.type === 'ligne' && l.categorie_ligne !== 'option' && !(l.categorie_ligne === 'variante' && l.variante_active === false))
    })
    const totalSansLotSynthese = lignesSansLot.filter(l => l.type === 'ligne' && ligneCompteDansTotal(l)).reduce((s, l) => s + (l.total_ht || 0), 0)
    if (lotsAvecDetail.length || totalSansLotSynthese > 0) {
      // Reste sur la page 1 (pas de doc.addPage() ici) : le récap des lots
      // doit compléter la page de présentation plutôt que d'en ouvrir une
      // nouvelle pour lui tout seul — retour explicite de Louis/Alexis sur
      // la maquette ("il faut les informations de base plus le récap des
      // lots pour combler toute la page"). Filet de sécurité si la page 1
      // est déjà très chargée (notes longues, beaucoup d'infos projet).
      if (y > 230) { doc.addPage(); bandeauHaut(doc); y = 20 }
      y = titreSection(doc, y, { titre: t.syntheseLots, note: t.syntheseLotsNote, montant: fmtN(totalHT) })

      const bodySynthese = lotsAvecDetail.map(lot => ([
        t.lot(lot.numero),
        lot.categorie || '',
        lot.total_ht !== 0 ? fmtMontant(lot.total_ht, lang) : '',
      ]))
      if (totalSansLotSynthese > 0) bodySynthese.push([t.horsLot, '', fmtMontant(totalSansLotSynthese, lang)])

      autoTable(doc, {
        startY: y,
        head: [[t.colNumero, t.colCategorie, t.colTotalHtEur]],
        body: bodySynthese,
        foot: [['', libelleTotal(t.totalHtFoot), montantTotal(totalHT !== 0 ? fmtMontant(totalHT, lang) : '')]],
        styles: { ...TABLE_STYLE, fontSize: 9, cellPadding: 3 },
        headStyles: TABLE_HEAD_STYLE,
        footStyles: TABLE_FOOT_STYLE,
        columnStyles: {
          0: { cellWidth: 30 },
          1: { cellWidth: 'auto' },
          2: { cellWidth: 40, halign: 'right', fontStyle: 'bold', font: 'courier' },
        },
        alternateRowStyles: TABLE_ALT_ROW_STYLE,
        margin: { left: 14, right: 14, top: 20 },
        didDrawPage: () => bandeauHaut(doc),
      })
      y = doc.lastAutoTable.finalY + 10
    }

    // blocTotaux fait toujours ~35mm (3 barres fixes) : seuil basé sur sa
    // hauteur réelle plutôt qu'une marge arbitraire, pour que le bloc de
    // totaux reste sur la page 1 dans les cas qui tiennent tout juste (ex.
    // 5 lots + adresse chantier/surface/accès renseignés) au lieu de
    // basculer toute la page 1 restante sur une page 2 en grande partie
    // vide.
    // Seuil réduit si une remise est active : blocTotaux dessine alors 2
    // barres de plus (sous-total brut + remise), ~16mm de plus.
    if (y > (montantRemisePdf > 0 ? 229 : 245)) { doc.addPage(); bandeauHaut(doc); y = 20 }
    y = blocTotaux(doc, y, { totalHt: totalHTNet, totalTva: totalTVA, totalTtc: totalTTC, tauxTva, lang,
      remise: montantRemisePdf > 0 ? { avantRemise: totalHT, montant: montantRemisePdf, label: t.remiseExceptionnelle, sousTotalLabel: t.sousTotalHtBrut } : null })
    if (y > 210) { doc.addPage(); bandeauHaut(doc); y = 20 }
    blocConditionsEtSignature(doc, y, { bullets: t.bulletsDevisDetaille(tauxTva), lang })

    // ── PAGES DÉTAIL PAR LOT ─────────────────────────────────
    // Détail des lots à la suite, sans saut de page systématique entre deux
    // lots (retour de Louis : "je ne veux pas un lot par page, sinon on a
    // des grandes pages blanches") — un lot court enchaîne directement
    // derrière le précédent sur la même page ; on ne tourne la page que
    // quand il ne reste vraiment plus assez de place pour un titre + au
    // moins une ligne.
    let yLot = null
    for (const lot of lotsData) {
      const lgLot = lignesParLot[lot.numero] || []
      // Un lot qui ne contient (encore) que des Options — ou des variantes
      // non retenues — n'a rien à montrer sur sa propre page : ses Options
      // apparaissent quand même, mais regroupées dans la section "Options
      // proposées" plus bas (avec le repère du lot d'origine).
      const lignesReellesLot = lgLot.filter(l => l.type === 'ligne' && l.categorie_ligne !== 'option' && !(l.categorie_ligne === 'variante' && l.variante_active === false))
      if (!lignesReellesLot.length) continue
      if (yLot === null || yLot > 250) { doc.addPage(); bandeauHaut(doc); yLot = 18 }

      // Titre du lot
      yLot = titreSection(doc, yLot, { titre: t.lot(lot.numero) + ' — ' + (lot.categorie || ''), sousTitre: lot.descriptif, montant: fmtN(lot.total_ht) })

      const body = []
      for (let li = 0; li < lgLot.length; li++) {
        const l = lgLot[li]
        // Une Option n'apparaît pas ici — elle est listée à part dans la
        // section "Options" en fin de devis, avec son propre sous-total.
        // Une Variante non retenue n'apparaît pas non plus sur le devis
        // envoyé au client (seule l'alternative choisie compte).
        if (l.type === 'ligne' && (l.categorie_ligne === 'option' || (l.categorie_ligne === 'variante' && l.variante_active === false))) continue
        if (l.type === 'titre' || (l.type === 'ligne' && l.categorie_ligne === 'texte')) {
          // On n'ajoute le titre/texte que s'il y a au moins une ligne avec montant après lui
          const hasLignesAvecMontant = lgLot.slice(li + 1).some(
            ll => ll.type !== 'titre' && ll.categorie_ligne !== 'texte' && ll.categorie_ligne !== 'option'
              && !(ll.categorie_ligne === 'variante' && ll.variante_active === false) && (ll.total_ht !== 0 || ll.prix_unit_ht !== 0)
          )
          if (hasLignesAvecMontant || l.categorie_ligne === 'texte') {
            // Plus de colSpan (demande de Louis, "pas lisibles" en travers de
            // tout le tableau) : la ligne de titre/texte prend désormais
            // exactement la même place que la Désignation d'une ligne
            // normale — pas de numéro, pas d'unité/quantité/prix — au lieu
            // d'étaler le texte sur toute la largeur du tableau.
            body.push(['',
              { content: (l.descriptif || '').toUpperCase(), styles: { fontStyle: l.type === 'titre' ? 'bold' : 'italic', textColor: INK } },
              '', '', '', ''])
          }
        } else {
          // Ignorer les lignes sans montant ni prix
          if (!l.total_ht && !l.prix_unit_ht && !l.qte) continue
          body.push([
            l.numero || '',
            l.descriptif || '',
            l.unite || '',
            l.qte !== 0 ? String(l.qte) : '',
            l.prix_unit_ht !== 0 ? fmtMontant(l.prix_unit_ht, lang) : '',
            l.total_ht !== 0 ? fmtMontant(l.total_ht, lang) : '',
          ])
        }
      }

      autoTable(doc, {
        startY: yLot,
        head: [[t.colNumero, t.colDesignation, t.colUnite, t.colQte, t.colPuHtEur, t.colTotalHtEur]],
        body,
        foot: [['', '', '', '', libelleTotal(t.totalLot(lot.numero)), montantTotal(lot.total_ht !== 0 ? fmtMontant(lot.total_ht, lang) : '')]],
        styles: { ...TABLE_STYLE, fontSize: 7.5, cellPadding: 2 },
        headStyles: TABLE_HEAD_STYLE,
        footStyles: TABLE_FOOT_STYLE,
        columnStyles: {
          0: { cellWidth: 14 },
          1: { cellWidth: 'auto' },
          2: { cellWidth: 14, halign: 'center' },
          3: { cellWidth: 12, halign: 'right' },
          4: { cellWidth: 28, halign: 'right', font: 'courier' },
          5: { cellWidth: 28, halign: 'right', fontStyle: 'bold', font: 'courier' },
        },
        alternateRowStyles: TABLE_ALT_ROW_STYLE,
        margin: { left: 14, right: 14, top: 20 },
        didDrawPage: () => bandeauHaut(doc),
        ...hooksColonneDesignation(7.5, 2),
      })
      yLot = doc.lastAutoTable.finalY + 10
    }

    // ── LIGNES SANS LOT ────────────────────────────────────────
    // Enchaîne directement à la suite du dernier lot (même logique de flux
    // continu que la boucle ci-dessus) plutôt que de systématiquement
    // ouvrir une nouvelle page.
    if (lignesSansLot.length) {
      const totalSansLot = lignesSansLot.filter(l => l.type === 'ligne' && ligneCompteDansTotal(l)).reduce((s, l) => s + (l.total_ht || 0), 0)
      if (yLot === null || yLot > 250) { doc.addPage(); bandeauHaut(doc); yLot = 18 }
      yLot = titreSection(doc, yLot, { titre: t.lignesSansLot, montant: fmtN(totalSansLot) })

      const body = []
      for (let li = 0; li < lignesSansLot.length; li++) {
        const l = lignesSansLot[li]
        // Voir la même logique dans les pages détail par lot ci-dessus :
        // Options et Variantes non retenues n'apparaissent pas sur le devis.
        if (l.type === 'ligne' && (l.categorie_ligne === 'option' || (l.categorie_ligne === 'variante' && l.variante_active === false))) continue
        if (l.type === 'titre' || (l.type === 'ligne' && l.categorie_ligne === 'texte')) {
          const hasLignesAvecMontant = lignesSansLot.slice(li + 1).some(
            ll => ll.type !== 'titre' && ll.categorie_ligne !== 'texte' && ll.categorie_ligne !== 'option'
              && !(ll.categorie_ligne === 'variante' && ll.variante_active === false) && (ll.total_ht !== 0 || ll.prix_unit_ht !== 0)
          )
          if (hasLignesAvecMontant || l.categorie_ligne === 'texte') {
            // Plus de colSpan (demande de Louis, "pas lisibles" en travers de
            // tout le tableau) : la ligne de titre/texte prend désormais
            // exactement la même place que la Désignation d'une ligne
            // normale — pas de numéro, pas d'unité/quantité/prix — au lieu
            // d'étaler le texte sur toute la largeur du tableau.
            body.push(['',
              { content: (l.descriptif || '').toUpperCase(), styles: { fontStyle: l.type === 'titre' ? 'bold' : 'italic', textColor: INK } },
              '', '', '', ''])
          }
        } else {
          if (!l.total_ht && !l.prix_unit_ht && !l.qte) continue
          body.push([
            l.numero || '',
            l.descriptif || '',
            l.unite || '',
            l.qte !== 0 ? String(l.qte) : '',
            l.prix_unit_ht !== 0 ? fmtMontant(l.prix_unit_ht, lang) : '',
            l.total_ht !== 0 ? fmtMontant(l.total_ht, lang) : '',
          ])
        }
      }

      autoTable(doc, {
        startY: yLot,
        head: [[t.colNumero, t.colDesignation, t.colUnite, t.colQte, t.colPuHtEur, t.colTotalHtEur]],
        body,
        foot: [['', '', '', '', libelleTotal(t.totalHt.toUpperCase()), montantTotal(totalSansLot !== 0 ? fmtMontant(totalSansLot, lang) : '')]],
        styles: { ...TABLE_STYLE, fontSize: 7.5, cellPadding: 2 },
        headStyles: TABLE_HEAD_STYLE,
        footStyles: TABLE_FOOT_STYLE,
        columnStyles: {
          0: { cellWidth: 14 },
          1: { cellWidth: 'auto' },
          2: { cellWidth: 14, halign: 'center' },
          3: { cellWidth: 12, halign: 'right' },
          4: { cellWidth: 28, halign: 'right', font: 'courier' },
          5: { cellWidth: 28, halign: 'right', fontStyle: 'bold', font: 'courier' },
        },
        alternateRowStyles: TABLE_ALT_ROW_STYLE,
        margin: { left: 14, right: 14, top: 20 },
        didDrawPage: () => bandeauHaut(doc),
        ...hooksColonneDesignation(7.5, 2),
      })
    }

    // ── PAGE OPTIONS ───────────────────────────────────────────
    // Regroupe TOUTES les lignes marquées "Option" (tous lots confondus) :
    // proposées au client mais volontairement hors du TOTAL HT ci-dessus —
    // voir lignesOptions/totalOptions plus haut et ligneCompteDansTotal
    // (lib/calculs.js) pour la règle de calcul. Garde sa propre page (plutôt
    // que le flux continu ci-dessus) : c'est une rupture volontaire, la
    // seule page du devis qui garde une teinte de couleur (ambre) pour
    // signaler que ces lignes sont hors du total principal.
    if (lignesOptions.length) {
      doc.addPage(); bandeauHaut(doc)
      const yOpt = titreSection(doc, 18, { titre: t.optionsProposees, note: t.optionsNote, montant: fmtN(totalOptions), accent: WARNING })

      // Regroupées par lot d'origine (un sous-en-tête "LOT X — Catégorie"
      // par groupe, même si ce lot n'a pas sa propre page détail ci-dessus)
      // pour rester compréhensible — sinon une longue liste d'options sans
      // repère ne dit plus à quoi elles se rattachent.
      const ligneOptionVersRow = l => ([
        l.numero || '',
        l.descriptif || '',
        l.unite || '',
        l.qte !== 0 ? String(l.qte) : '',
        l.prix_unit_ht !== 0 ? fmtMontant(l.prix_unit_ht, lang) : '',
        l.total_ht !== 0 ? fmtMontant(l.total_ht, lang) : '',
      ])
      const enteteGroupe = libelle => ([{ content: libelle.toUpperCase(), colSpan: 6,
        styles: { fontStyle: 'bold', fillColor: WARNING_BG, textColor: WARNING, fontSize: 7 } }])

      const bodyOptions = []
      for (const lot of lotsData) {
        const optsDuLot = lignesOptions.filter(l => l.lot === lot.numero && (l.total_ht !== 0 || l.prix_unit_ht !== 0 || l.qte !== 0))
        if (!optsDuLot.length) continue
        bodyOptions.push(enteteGroupe(t.lot(lot.numero) + ' — ' + (lot.categorie || '')))
        for (const l of optsDuLot) bodyOptions.push(ligneOptionVersRow(l))
      }
      const optsSansLot = lignesOptions.filter(l => !l.lot && (l.total_ht !== 0 || l.prix_unit_ht !== 0 || l.qte !== 0))
      if (optsSansLot.length) {
        bodyOptions.push(enteteGroupe(t.lignesSansLot))
        for (const l of optsSansLot) bodyOptions.push(ligneOptionVersRow(l))
      }

      autoTable(doc, {
        startY: yOpt,
        head: [[t.colNumero, t.colDesignation, t.colUnite, t.colQte, t.colPuHtEur, t.colTotalHtEur]],
        body: bodyOptions,
        foot: [['', '', '', '', libelleTotal(t.totalOptions), montantTotal(totalOptions !== 0 ? fmtMontant(totalOptions, lang) : '')]],
        styles: { ...TABLE_STYLE, fontSize: 7.5, cellPadding: 2 },
        headStyles: { ...TABLE_HEAD_STYLE, fillColor: WARNING_BG, textColor: WARNING, lineColor: WARNING },
        footStyles: { ...TABLE_FOOT_STYLE, fillColor: WARNING_BG, textColor: WARNING, lineColor: WARNING },
        columnStyles: {
          0: { cellWidth: 14 },
          1: { cellWidth: 'auto' },
          2: { cellWidth: 14, halign: 'center' },
          3: { cellWidth: 12, halign: 'right' },
          4: { cellWidth: 28, halign: 'right', font: 'courier' },
          5: { cellWidth: 28, halign: 'right', fontStyle: 'bold', font: 'courier' },
        },
        alternateRowStyles: TABLE_ALT_ROW_STYLE,
        margin: { left: 14, right: 14, top: 20 },
        didDrawPage: () => bandeauHaut(doc),
        ...hooksColonneDesignation(7.5, 2),
      })
    }

    // ── CONDITIONS GÉNÉRALES DE VENTE (annexe) ────────────────
    ajouterPagesCGV(doc, lang)
    piedDePage(doc, projet.nom, lang)
    // Ne télécharge plus directement : voir pdfPreview / ouvrirApercuDevis —
    // le devis s'ouvre d'abord dans l'aperçu, le téléchargement se fait
    // depuis là (bouton "Télécharger" de PdfPreviewModal).
    return doc
  }

    const [modeCalc, setModeCalc] = useState('achat_coeff') // 'achat_coeff' | 'vente_coeff' | 'achat_vente'
  const [cmdEditees, setCmdEditees] = useState({}) // édition inline commandes
  // Ids de commandes "Validée" dont on a déjà confirmé la remodification (le
  // temps de la session) — une commande Validée est normalement figée, la
  // reprendre doit être une action volontaire et confirmée. Voir editCmd().
  const [cmdDeverrouillees, setCmdDeverrouillees] = useState(new Set())
  // Même principe pour les factures clients (verrouillées dès qu'elles ne
  // sont plus "À envoyer") et fournisseurs (verrouillées dès leur création,
  // pas d'état brouillon côté achat) — voir editFacCli/editFacFrs et
  // tracerDeverrouillage. Les trois Set ci-dessus ne vivent que le temps de
  // la session (redemandé à la prochaine modification, même après un
  // enregistrement — voir saveCmd/saveFacCli/saveFacFrs) ; le motif saisi,
  // lui, est toujours écrit en base pour garder une trace dans l'Historique.
  const [facCliDeverrouillees, setFacCliDeverrouillees] = useState(new Set())
  const [facFrsDeverrouillees, setFacFrsDeverrouillees] = useState(new Set())
  // Aperçu visuel PDF (devis, commande, facture client) avant téléchargement
  // ou envoi — voir PdfPreviewModal + ouvrirApercuDevis/Commande/FactureCli
  // et previewDoc (calculé plus bas). { tipo, titre, filenameBase, lang,
  // payload?, onEnvoyer? }
  const [pdfPreview, setPdfPreview] = useState(null)
  // Modale d'aperçu/édition avant envoi d'un email (facture client ou
  // commande fournisseur), PDF joint automatiquement — voir
  // ouvrirEnvoiFactureCli / ouvrirEnvoiCommande / envoyerEmailDepuisModal.
  // Même principe que la modale de relance du Dashboard : l'email ne part
  // jamais directement au clic sur "Envoyer".
  const [envoiEmailModal, setEnvoiEmailModal] = useState(null)
  const [envoiEmailBusy, setEnvoiEmailBusy] = useState(false)
  const [envoiEmailError, setEnvoiEmailError] = useState('')
  // Busy state séparé pour "créer un brouillon dans Outlook" (voir
  // creerBrouillonEmailDepuisModal) — distinct de l'envoi direct ci-dessus.
  const [envoiEmailDraftBusy, setEnvoiEmailDraftBusy] = useState(false)
  const [showLignesSelector, setShowLignesSelector] = useState(false) // sélecteur lignes projet
  const [documents, setDocuments] = useState({ projet: [], officiels: [] }) // documents du projet
  const [cmdDocs, setCmdDocs] = useState({}) // { [cmdId]: [docs] }
  const [uploadingDoc, setUploadingDoc] = useState(null) // cmdId ou 'projet'
  const [expandedCmd, setExpandedCmd] = useState(null) // commande ouverte pour voir ses docs
  // Tri / regroupement du tableau "Commandes fournisseurs" (demandé par
  // Louis, nov. 2026 — pattern à reprendre pour les autres tableaux de
  // l'appli au fur et à mesure qu'on les retouche). { col: null | nom de
  // colonne, dir: 'asc' | 'desc' } — voir valeurTriCmd/toggleTriCmd plus bas.
  const [triCmd, setTriCmd] = useState({ col: 'date', dir: 'asc' })
  // '' = pas de regroupement, sinon 'fournisseur' | 'statut' — voir le
  // sélecteur "Grouper par" au-dessus du tableau Commandes fournisseurs.
  const [groupeCmd, setGroupeCmd] = useState('fournisseur')
  // Sections de regroupement repliées (clé = label du groupe), même
  // principe que lotsReduits pour les lots d'un devis.
  const [groupesCmdReduits, setGroupesCmdReduits] = useState({})
  // Même principe de tri/regroupement que les Commandes fournisseurs
  // ci-dessus, étendu aux Factures frs et Factures clients (demandé par
  // Louis, nov. 2026 — "le système de groupe/filtre partout, même ici").
  const [triFfrs, setTriFfrs] = useState({ col: 'date', dir: 'asc' })
  const [groupeFfrs, setGroupeFfrs] = useState('fournisseur')
  const [groupesFfrsReduits, setGroupesFfrsReduits] = useState({})
  const [triFcli, setTriFcli] = useState({ col: 'date', dir: 'asc' })
  const [groupeFcli, setGroupeFcli] = useState('')
  const [groupesFcliReduits, setGroupesFcliReduits] = useState({})

  // Liens signés (temporaires) des documents affichés dans l'onglet
  // Documents et les pièces des commandes — le stockage est privé, voir
  // lib/documents.js et getDocUrl.
  const liensDocs = useLiensDocuments([
    ...documents.officiels.map(d => 'projets/' + id + '/officiels/' + d.name),
    ...documents.projet.map(d => 'projets/' + id + '/' + d.name),
    ...Object.entries(cmdDocs).flatMap(([cmdId, docs]) => (docs || []).map(d => 'commandes/' + cmdId + '/' + d.name)),
  ])

  useEffect(() => { fetchAll() }, [id])

  // Une fois les données chargées, scrolle jusqu'à la ligne visée par
  // focusId (arrivée depuis un lien du Dashboard) et la met en évidence.
  useEffect(() => {
    if (!focusId || loading) return
    const el = document.getElementById('row-' + focusId)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [focusId, loading])

  // Échéance de la nouvelle facture fournisseur recalculée à la volée
  // (pas via useEffect+setState pour éviter un rendu en cascade — voir
  // react-hooks/set-state-in-effect) dès que la date de facture ou le
  // fournisseur sélectionné change, tant que le champ n'a pas été
  // déverrouillé manuellement (voir echeanceFfrsVerrouillee, et les
  // onChange de date_facture / fournisseur_id / le bouton ↺ plus bas).
  function echeanceFfrsAuto(dateFacture, fournisseurId) {
    const frs = fournisseurs.find(x => x.id === fournisseurId)
    return calculerEcheance(dateFacture, frs?.delai_paiement_jours ?? 30, frs?.delai_paiement_fin_mois ?? false)
  }
  // Même logique pour la nouvelle facture client, à partir des conditions
  // de paiement du client du projet — sauf si `comptant` est vrai (facture
  // d'acompte avec la case "Paiement comptant" cochée), auquel cas
  // l'échéance est calculée à 0 jour (= date de facture), quel que soit le
  // délai de paiement habituel du client. Voir formFcli.paiement_comptant.
  function echeanceFcliAuto(dateFacture, comptant = false) {
    if (comptant) return calculerEcheance(dateFacture, 0, false)
    return calculerEcheance(dateFacture, projet?.clients?.delai_paiement_jours ?? 30, projet?.clients?.delai_paiement_fin_mois ?? false)
  }

  function editLigne(ligneId, champ, valeur, ligne) {
    setLignesEditees(prev => {
      const enCours = prev[ligneId] || {}
      // Une ligne Honoraire (vente seule, sans achat) ignore le mode local
      // ac/vc/av choisi par l'utilisateur — voir calculerLigne (mode
      // 'honoraire') et NATURE_LIGNE_OPTIONS.
      const categorieLigne = enCours.categorie_ligne ?? ligne.categorie_ligne ?? 'negoce'
      const modeLocal = categorieLigne === 'honoraire' ? 'honoraire' : (modeLignes[ligneId] || 'ac')
      // Logique de calcul extraite dans lib/calculs.js (calculerLigne) pour
      // être testable indépendamment de React — voir calculs.test.js.
      const current = calculerLigne({ modeLocal, champ, valeur, current: enCours, ligne })
      return { ...prev, [ligneId]: current }
    })
  }

  function getLigneVal(ligne, champ) {
    if (lignesEditees[ligne.id] && lignesEditees[ligne.id][champ] !== undefined) {
      return lignesEditees[ligne.id][champ]
    }
    const val = ligne[champ]
    if (val === null || val === undefined) return ''
    // Pour les champs numériques, retourner le nombre brut (pas formaté)
    if (['qte', 'prix_unit_ht', 'prix_achat_ht', 'total_ht', 'total_achat', 'coeff'].includes(champ)) {
      return val === 0 ? '' : val
    }
    return val
  }

  // Applique (ou retire, si déjà appliqué) le gras/italique/souligné/couleur
  // sur la sélection actuelle dans la zone de descriptif (contentEditable)
  // d'une ligne — voir lib/richTextEditeur.js pour pourquoi
  // document.execCommand plutôt qu'une manipulation manuelle de marqueurs
  // texte (**gras** était peu pratique à retirer une fois posé, retour de
  // Louis). `valeur` n'est utilisé que pour la couleur (execCommand
  // 'foreColor' a besoin d'un hex ; bold/italic/underline l'ignorent). La
  // sélection n'est jamais perdue avant l'appel grâce à
  // onMouseDown={preventDefault} sur le bouton/la pastille (sans ça, cliquer
  // ferait d'abord perdre le focus — et la sélection — au contentEditable
  // avant même ce handler). La syntaxe **/_/~/{couleur:...} stockée en base
  // (lue par generateDevisPDF) est reconstruite depuis le DOM juste après,
  // voir domVersMarkup.
  function formaterSelectionLigne(ligneId, ligne, editableEl, commande, valeur) {
    if (!editableEl) return
    document.execCommand(commande, false, valeur)
    editLigne(ligneId, 'descriptif', domVersMarkup(editableEl), ligne)
  }

  // Recalcule le CA du projet (montant_ht) à partir des lots ET des lignes
  // sans lot, pour que l'onglet Rentabilité affiche le bon prévisionnel.
  // NB : si lignesArr est null/undefined (échec de la requête précédente), on
  // ne touche à rien pour ne pas écraser une valeur correcte avec du vide.
  // Si lignesArr est un tableau valide (même vide), on resynchronise TOUJOURS,
  // y compris à 0 — sinon supprimer toutes les lignes d'un projet laisse un
  // montant_ht fantôme qui fausse ensuite l'onglet Rentabilité.
  async function syncMontantHtProjet(lignesArr) {
    if (!lignesArr) return
    const totalVente = lignesArr.reduce((s, l) => {
      if (l.type === 'lot') return s + (l.total_ht || 0)
      // Options / variantes non retenues / texte n'entrent jamais dans le
      // total principal du devis — voir ligneCompteDansTotal (lib/calculs.js).
      if (l.type === 'ligne' && !l.lot && ligneCompteDansTotal(l)) return s + (l.total_ht || 0)
      return s
    }, 0)
    await supabase.from('projets').update({ montant_ht: totalVente }).eq('id', id)
    setProjet(prev => ({ ...prev, montant_ht: totalVente }))
  }

  // Recalcule et enregistre le total (vente + achat) d'un lot à partir de
  // ses lignes actuelles — nécessaire car le total d'un lot est un champ
  // stocké sur sa propre ligne "en-tête" (pas recalculé à la volée à
  // l'affichage), pour rester cohérent avec l'import Excel qui fonctionne
  // pareil. Sans cet appel après ajout/suppression d'une ligne, le total du
  // lot resterait figé sur son ancienne valeur. `lignesArr` doit être un
  // jeu de lignes déjà à jour (post-mutation) ; retourne ce même tableau
  // avec le lot concerné patché, prêt pour setLignes.
  async function resynchroniserLot(lignesArr, numeroLot) {
    if (!numeroLot) return lignesArr
    const lot = lignesArr.find(l => l.type === 'lot' && l.numero === numeroLot)
    if (!lot) return lignesArr
    // Options / variantes non retenues / texte n'entrent jamais dans le
    // total du lot — voir ligneCompteDansTotal (lib/calculs.js).
    const enfants = lignesArr.filter(l => l.type === 'ligne' && l.lot === numeroLot && ligneCompteDansTotal(l))
    const totalHt = enfants.reduce((s, l) => s + (l.total_ht || 0), 0)
    const totalAchat = enfants.reduce((s, l) => s + (l.total_achat || 0), 0)
    await supabase.from('projet_lignes').update({ total_ht: totalHt, total_achat: totalAchat }).eq('id', lot.id)
    return lignesArr.map(l => l.id === lot.id ? { ...l, total_ht: totalHt, total_achat: totalAchat } : l)
  }

  async function ajouterLigne() {
    if (!formLigne.descriptif.trim()) return
    setLigneError('')
    setSavingLigne(true)
    const qte = parseFloat(formLigne.qte) || 0
    const estHonoraire = formLigne.nature === 'honoraire'
    // Une ligne Honoraire n'a pas d'achat : le prix de vente est saisi
    // directement (formLigne.prix_vente_ht) plutôt que dérivé d'un achat ×
    // coefficient — voir le formulaire "Nouvelle ligne" et calculerLigne
    // (mode 'honoraire') pour la même logique côté édition inline.
    const prixAchat = estHonoraire ? 0 : (parseFloat(formLigne.prix_achat_ht) || 0)
    const coeff = estHonoraire ? 0 : (parseFloat(formLigne.coeff) || 1)
    const prixVente = estHonoraire ? (parseFloat(formLigne.prix_vente_ht) || 0) : prixAchat * coeff
    const totalHt = qte * prixVente
    const totalAchat = estHonoraire ? 0 : qte * prixAchat
    const maxOrdre = Math.max(...lignes.map(l => l.ordre || 0), 0)
    const { categorie_ligne, variante_active } = natureLigneVersChamps(formLigne.nature || 'negoce')
    const { error } = await supabase.from('projet_lignes').insert([{
      projet_id: id,
      type: 'ligne',
      lot: formLigne.lot || null,
      descriptif: formLigne.descriptif.trim(),
      unite: formLigne.unite,
      qte,
      prix_achat_ht: prixAchat,
      prix_unit_ht: prixVente,
      coeff,
      total_ht: totalHt,
      total_achat: totalAchat,
      ordre: maxOrdre + 1,
      categorie_ligne,
      variante_active,
    }])
    if (!error) {
      let { data: lg } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
      lg = await resynchroniserLot(lg || [], formLigne.lot || null)
      setLignes(lg)
      await syncMontantHtProjet(lg)
      setShowAddLigne(false)
      setFormLigne({ lot: '', descriptif: '', unite: '', qte: '', prix_achat_ht: '', coeff: '1.30', prix_vente_ht: '', type: 'ligne', nature: 'negoce' })
    } else {
      // Avant ce correctif, une erreur ici (ex. colonne manquante si
      // categorie_ligne_migration.sql n'a pas été exécuté) refermait
      // silencieusement le formulaire sans rien ajouter ni expliquer
      // pourquoi — voir ajouterLot/lotError pour le même principe.
      setLigneError(error.message)
    }
    setSavingLigne(false)
  }

  // Prochain N° de lot : plus grand numéro de lot EXISTANT + 1 (et non le
  // nombre de lots, lots.length + 1, qui collisionne dès qu'il y a un trou
  // dans la numérotation — ex. un projet avec les lots 2,3,4,5 mais pas de
  // lot 1, laissé par une ancienne suppression). Bug observé par Louis via
  // "Transformer en lot" : le nouveau lot avait reçu le même numéro que
  // LOT 5, mélangeant les lignes des deux sous le même en-tête. Voir
  // sql/fusion_lots_doublons.sql pour nettoyer un doublon déjà créé.
  function prochainNumeroLot(lignesArr) {
    const maxNumero = lignesArr.filter(l => l.type === 'lot').reduce((m, l) => Math.max(m, parseInt(l.numero, 10) || 0), 0)
    return String(maxNumero + 1)
  }

  async function ajouterLot() {
    setLotError('')
    const categorie = formLot.categorie.trim()
    if (!categorie) { setLotError('La catégorie est obligatoire.'); return }
    setSavingLot(true)
    const maxOrdre = Math.max(...lignes.map(l => l.ordre || 0), 0)
    // Le N° est toujours automatique — voir renumeroterLots : un nouveau
    // lot arrive en dernière position. Le numéro se base sur le plus grand
    // N° de lot EXISTANT (et non sur lots.length) : un projet dont la
    // numérotation a un trou (ex. lots 2,3,4,5 sans lot 1) ferait sinon
    // entrer en collision deux lots sur le même numéro — voir
    // prochainNumeroLot et sql/fusion_lots_doublons.sql.
    const numero = prochainNumeroLot(lignes)
    const { error } = await supabase.from('projet_lignes').insert([{
      projet_id: id,
      type: 'lot',
      numero,
      categorie,
      descriptif: formLot.descriptif.trim(),
      total_ht: 0,
      total_achat: 0,
      ordre: maxOrdre + 1,
      categorie_ligne: 'negoce',
      variante_active: true,
    }])
    if (error) { setLotError(error.message); setSavingLot(false); return }
    const { data: lg } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
    setLignes(lg || [])
    setShowAddLot(false)
    setFormLot({ categorie: '', descriptif: '' })
    setSavingLot(false)
  }

  // Convertit en un clic tout le groupe "Lignes sans lot" en un vrai lot
  // nommé : crée le lot (même logique qu'ajouterLot, en dernière position)
  // puis rattache à ce nouveau N° toutes les lignes qui n'avaient aucun lot.
  // Une fois fait, ce groupe bénéficie de tout ce que les autres lots ont
  // déjà (nom modifiable via "Modifier", glisser-déposer pour le
  // réordonner parmi les autres) sans rien dupliquer de cette logique.
  async function transformerSansLotEnLot() {
    setTransformSansLotError('')
    const categorie = formTransformSansLot.categorie.trim()
    if (!categorie) { setTransformSansLotError('La catégorie est obligatoire.'); return }
    const aTransferer = lignes.filter(l => (l.type === 'ligne' || l.type === 'titre') && !l.lot)
    if (aTransferer.length === 0) { setTransformSansLotError('Il n\'y a aucune ligne sans lot à regrouper.'); return }
    setSavingTransformSansLot(true)
    const maxOrdre = Math.max(...lignes.map(l => l.ordre || 0), 0)
    const numero = prochainNumeroLot(lignes)
    const { error: errLot } = await supabase.from('projet_lignes').insert([{
      projet_id: id,
      type: 'lot',
      numero,
      categorie,
      descriptif: formTransformSansLot.descriptif.trim(),
      total_ht: 0,
      total_achat: 0,
      ordre: maxOrdre + 1,
      categorie_ligne: 'negoce',
      variante_active: true,
    }])
    if (errLot) { setTransformSansLotError(errLot.message); setSavingTransformSansLot(false); return }
    const { error: errMaj } = await supabase.from('projet_lignes').update({ lot: numero }).in('id', aTransferer.map(l => l.id))
    if (errMaj) { setTransformSansLotError(errMaj.message); setSavingTransformSansLot(false); return }
    const { data: lg } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
    setLignes(lg || [])
    setShowTransformSansLot(false)
    setFormTransformSansLot({ categorie: '', descriptif: '' })
    setSavingTransformSansLot(false)
  }

  function ouvrirEditionLot(lot) {
    setLotEnEdition(lot.numero)
    setFormLotEdit({ categorie: lot.categorie || '', descriptif: lot.descriptif || '' })
    setLotEditError('')
  }

  function annulerEditionLot() {
    setLotEnEdition(null)
    setLotEditError('')
  }

  // Modifie le texte d'un lot existant (catégorie, descriptif). Le N° n'est
  // plus modifiable ici — il est automatique, voir renumeroterLots.
  async function enregistrerEditionLot() {
    if (savingLotEdit) return // garde-fou anti double-clic
    setLotEditError('')
    const ancienNumero = lotEnEdition
    const categorie = formLotEdit.categorie.trim()
    if (!categorie) { setLotEditError('La catégorie est obligatoire.'); return }
    const lotLigne = lignes.find(l => l.type === 'lot' && l.numero === ancienNumero)
    if (!lotLigne) { setLotEnEdition(null); return }
    setSavingLotEdit(true)
    const { error } = await supabase.from('projet_lignes').update({ categorie, descriptif: formLotEdit.descriptif.trim() }).eq('id', lotLigne.id)
    if (error) { setLotEditError(error.message); setSavingLotEdit(false); return }
    const { data: lg } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
    setLignes(lg || [])
    setLotEnEdition(null)
    setSavingLotEdit(false)
  }

  // Ouvre le panneau "Remise exceptionnelle" (onglet Lignes) en le
  // préremplissant avec ce qui est déjà enregistré sur le projet — à la
  // différence de "Nouveau lot"/"Nouvelle ligne" ci-dessus, qui partent
  // toujours d'un formulaire vierge, celui-ci édite une valeur existante.
  function ouvrirRemise() {
    setFormRemise({
      active: !!projet.remise_active,
      type: projet.remise_type || 'pourcentage',
      valeur: projet.remise_active && projet.remise_valeur != null ? String(projet.remise_valeur) : '',
    })
    setRemiseError('')
    setShowRemise(true)
  }

  // Enregistre la remise exceptionnelle du projet (3 colonnes dédiées, voir
  // sql/projet_remise_migration.sql) — pas de ligne de devis à créer : une
  // fois active, elle réduit directement le total vente "net" utilisé
  // partout ailleurs (montantRemiseProjet/totalVenteNetRemise, lib/calculs.js).
  async function enregistrerRemise() {
    if (savingRemise) return // garde-fou anti double-clic
    setRemiseError('')
    let valeur = 0
    if (formRemise.active) {
      valeur = parseFloat(formRemise.valeur)
      if (isNaN(valeur) || valeur < 0) { setRemiseError('Merci de saisir une valeur positive.'); return }
      if (formRemise.type === 'pourcentage' && valeur > 100) { setRemiseError('Le pourcentage ne peut pas dépasser 100 %.'); return }
    }
    setSavingRemise(true)
    const payload = { remise_active: formRemise.active, remise_type: formRemise.type, remise_valeur: valeur }
    const { error } = await supabase.from('projets').update(payload).eq('id', id)
    setSavingRemise(false)
    if (error) { setRemiseError('Erreur : ' + error.message); return }
    setProjet(prev => ({ ...prev, ...payload }))
    setShowRemise(false)
  }

  async function supprimerLigne(ligneId) {
    if (!confirm('Supprimer cette ligne ? (récupérable depuis la Corbeille)')) return
    const ligneSupprimee = lignes.find(l => l.id === ligneId)
    const { error } = await supabase.from('projet_lignes').update({ deleted_at: new Date().toISOString() }).eq('id', ligneId)
    if (error) { alert('Erreur lors de la suppression : ' + error.message); return }
    let { data: lg } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
    lg = await resynchroniserLot(lg || [], ligneSupprimee?.lot || null)
    setLignes(lg)
    await syncMontantHtProjet(lg)
    // Si cette ligne était cochée pour une suppression groupée en cours de
    // préparation, on la retire de la sélection (elle n'existe plus).
    setLignesSelectionnees(prev => {
      if (!prev.has(ligneId)) return prev
      const next = new Set(prev); next.delete(ligneId); return next
    })
  }

  // Duplique une ligne juste en dessous d'elle-même (même lot, mêmes
  // valeurs) — pour une série de lignes très proches (même prestation avec
  // juste la désignation ou la quantité qui change) sans repartir d'un
  // formulaire vide à chaque fois. La copie est insérée dans la liste
  // locale juste après l'originale puis tout est renuméroté (0,1,2…), même
  // principe que deplacerLigne, pour que l'ordre en base corresponde à la
  // position affichée plutôt que d'atterrir en fin de liste.
  async function dupliquerLigne(ligneId) {
    if (ligneDuplicationBusy) return // garde-fou anti double-clic
    const source = lignes.find(l => l.id === ligneId)
    if (!source || source.type !== 'ligne') return
    setLigneDuplicationBusy(true)
    const maxOrdre = Math.max(...lignes.map(l => l.ordre || 0), 0)
    const { data: inseree, error } = await supabase.from('projet_lignes').insert([{
      projet_id: id,
      type: 'ligne',
      lot: source.lot || null,
      descriptif: source.descriptif,
      unite: source.unite,
      qte: source.qte,
      prix_achat_ht: source.prix_achat_ht,
      prix_unit_ht: source.prix_unit_ht,
      coeff: source.coeff,
      total_ht: source.total_ht,
      total_achat: source.total_achat,
      categorie_ligne: source.categorie_ligne,
      variante_active: source.variante_active,
      ordre: maxOrdre + 1, // provisoire, renuméroté juste en dessous
    }]).select().single()
    if (error) { alert('Erreur lors de la duplication : ' + error.message); setLigneDuplicationBusy(false); return }

    const indexSource = lignes.findIndex(l => l.id === ligneId)
    const nouvelleListe = [...lignes.slice(0, indexSource + 1), inseree, ...lignes.slice(indexSource + 1)]
    const updates = []
    nouvelleListe.forEach((l, i) => { if ((l.ordre || 0) !== i) updates.push({ id: l.id, ordre: i }) })
    const resultats = await Promise.all(updates.map(u => supabase.from('projet_lignes').update({ ordre: u.ordre }).eq('id', u.id)))
    const echec = resultats.find(r => r.error)
    if (echec) { alert('Erreur lors du réordonnancement après duplication : ' + echec.error.message); setLigneDuplicationBusy(false); return }

    let { data: lg } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
    lg = await resynchroniserLot(lg || [], source.lot || null)
    setLignes(lg)
    await syncMontantHtProjet(lg)
    setLigneDuplicationBusy(false)
  }

  // Modifie le coefficient de toutes les lignes actuellement cochées
  // (colonne N°) en une seule action — cocher "tout sélectionner" dans
  // l'en-tête d'un lot puis appliquer un coefficient revient à changer le
  // coefficient de tout le lot d'un coup, plutôt que ligne par ligne. Le
  // prix de vente et le total sont recalculés à partir du prix d'achat
  // actuel de chaque ligne (achat × nouveau coeff, mode par défaut) ; les
  // lignes Honoraire (vente seule, sans achat/coeff) sont ignorées.
  async function modifierCoeffSelection(nouveauCoeffBrut) {
    if (coeffLotBusy) return
    const nouveauCoeff = parseFloat(nouveauCoeffBrut)
    if (!Number.isFinite(nouveauCoeff) || nouveauCoeff <= 0) { setCoeffLotError('Coefficient invalide.'); return }
    const ids = Array.from(lignesSelectionnees)
    if (ids.length === 0) { setCoeffLotOuvert(false); return }
    setCoeffLotError('')
    setCoeffLotBusy(true)
    const lotsAffectes = new Set()
    const echecs = []
    for (const ligneId of ids) {
      const ligne = lignes.find(l => l.id === ligneId)
      if (!ligne || ligne.type !== 'ligne' || ligne.categorie_ligne === 'honoraire') continue
      const prixAchat = parseFloat(ligne.prix_achat_ht) || 0
      const qte = parseFloat(ligne.qte) || 0
      const prixVente = prixAchat * nouveauCoeff
      const { error } = await supabase.from('projet_lignes').update({
        coeff: nouveauCoeff, prix_unit_ht: prixVente, total_ht: qte * prixVente,
      }).eq('id', ligneId)
      if (error) echecs.push(ligne.descriptif || ligneId)
      else if (ligne.lot) lotsAffectes.add(ligne.lot)
    }
    // D'éventuelles modifications non sauvegardées sur ces lignes seraient
    // écrasées par le nouveau coefficient — on les retire du brouillon pour
    // ne pas laisser un affichage périmé (voir getLigneVal).
    setLignesEditees(prev => {
      const n = { ...prev }
      ids.forEach(i => delete n[i])
      return n
    })
    let { data: lg } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
    lg = lg || []
    for (const numeroLot of lotsAffectes) lg = await resynchroniserLot(lg, numeroLot)
    setLignes(lg)
    await syncMontantHtProjet(lg)
    setCoeffLotBusy(false)
    if (echecs.length) {
      setCoeffLotError('Certaines lignes n\'ont pas pu être mises à jour : ' + echecs.join(', '))
    } else {
      setCoeffLotOuvert(false)
      setLignesSelectionnees(new Set())
    }
  }

  // Sélection multiple de lignes (checkboxes, onglet Lignes) → suppression
  // groupée en un seul appel Supabase (`.in('id', ids)`), même principe que
  // supprimerLot pour ses lignes enfants. Une ligne peut appartenir à
  // plusieurs lots différents à la fois dans la sélection : on resynchronise
  // donc chaque lot concerné après coup, pas un seul.
  async function supprimerLignesSelectionnees() {
    if (suppressionLignesBusy) return // garde-fou anti double-clic
    const ids = Array.from(lignesSelectionnees)
    if (ids.length === 0) { setConfirmSuppressionLignesOuvert(false); return }
    setSuppressionLignesBusy(true)
    const lotsAffectes = new Set(lignes.filter(l => ids.includes(l.id) && l.lot).map(l => l.lot))
    const { error } = await supabase.from('projet_lignes').update({ deleted_at: new Date().toISOString() }).in('id', ids)
    if (error) {
      alert('Erreur lors de la suppression : ' + error.message)
      setSuppressionLignesBusy(false)
      return
    }
    let { data: lg } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
    lg = lg || []
    for (const numeroLot of lotsAffectes) {
      lg = await resynchroniserLot(lg, numeroLot)
    }
    setLignes(lg)
    await syncMontantHtProjet(lg)
    setLignesSelectionnees(new Set())
    setConfirmSuppressionLignesOuvert(false)
    setSuppressionLignesBusy(false)
  }

  function toggleLigneSelection(ligneId) {
    setLignesSelectionnees(prev => {
      const next = new Set(prev)
      if (next.has(ligneId)) next.delete(ligneId)
      else next.add(ligneId)
      return next
    })
  }

  // Coche/décoche en une fois toutes les lignes d'un groupe (un lot, ou les
  // lignes sans lot) — utilisé par la case "tout sélectionner" de chaque
  // tableau. `idsGroupe` est déjà filtré aux lignes réelles (type 'ligne'),
  // les titres ne sont jamais sélectionnables.
  function toggleSelectionGroupe(idsGroupe) {
    const tousDejaSelectionnes = idsGroupe.length > 0 && idsGroupe.every(i => lignesSelectionnees.has(i))
    setLignesSelectionnees(prev => {
      const next = new Set(prev)
      if (tousDejaSelectionnes) idsGroupe.forEach(i => next.delete(i))
      else idsGroupe.forEach(i => next.add(i))
      return next
    })
  }

  // ── Glisser-déposer d'une ligne vers un autre lot ───────────────────
  // `avantId` = id de la ligne juste avant laquelle on dépose (insertion
  // dans le tri), ou null pour un dépôt "en fin de groupe" (sur l'en-tête
  // du lot, ou dans une zone vide). `nouveauLot` = numéro du lot cible, ou
  // null/'' pour "Lignes sans lot".
  //
  // `ordre` pilote à la fois l'ordre global (requête `.order('ordre')`) et,
  // via lignesParLot qui préserve cet ordre en groupant par lot, l'ordre
  // affiché à l'intérieur de chaque lot — déplacer une ligne revient donc à
  // la retirer du tableau trié, la réinsérer à la position visée avec son
  // nouveau `lot`, puis renuméroter (0, 1, 2…) pour que l'ordre en base
  // corresponde exactement à l'ordre voulu à l'écran. Seules les lignes
  // dont l'ordre ou le lot changent réellement sont réécrites en base, pour
  // ne pas ré-enregistrer un devis entier à chaque glissement.
  async function deplacerLigne(ligneId, { lot: lotCibleBrut, avantId }) {
    if (ligneDragBusy) return
    const ligneDeplacee = lignes.find(l => l.id === ligneId)
    // 'titre' inclus (voir plus bas, les en-têtes/paragraphes de texte sont
    // maintenant glissables comme les lignes normales — remonté par Louis,
    // il ne pouvait pas déplacer la dernière ligne "Titre" d'un lot, qui
    // n'avait ni poignée ni zone de dépôt).
    if (!ligneDeplacee || (ligneDeplacee.type !== 'ligne' && ligneDeplacee.type !== 'titre')) return
    if (ligneId === avantId) return // déposée sur elle-même : rien à faire
    const nouveauLot = lotCibleBrut || null
    const ancienLot = ligneDeplacee.lot || null
    setLigneDragBusy(true)
    const reste = lignes.filter(l => l.id !== ligneId)
    let index = avantId ? reste.findIndex(l => l.id === avantId) : -1
    if (index === -1) index = reste.length
    const nouvelleListe = [...reste.slice(0, index), { ...ligneDeplacee, lot: nouveauLot }, ...reste.slice(index)]

    const updates = []
    nouvelleListe.forEach((l, i) => {
      const patch = {}
      if ((l.ordre || 0) !== i) patch.ordre = i
      if (l.id === ligneId && ancienLot !== nouveauLot) patch.lot = nouveauLot
      if (Object.keys(patch).length > 0) updates.push({ id: l.id, patch })
    })
    if (updates.length === 0) { setLigneDragBusy(false); return }

    const resultats = await Promise.all(updates.map(u => supabase.from('projet_lignes').update(u.patch).eq('id', u.id)))
    const echec = resultats.find(r => r.error)
    if (echec) {
      alert('Erreur lors du déplacement : ' + echec.error.message)
      setLigneDragBusy(false)
      return
    }

    let { data: lg } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
    lg = lg || []
    if (ancienLot) lg = await resynchroniserLot(lg, ancienLot)
    if (nouveauLot && nouveauLot !== ancienLot) lg = await resynchroniserLot(lg, nouveauLot)
    setLignes(lg)
    setLigneDragBusy(false)
  }

  function onDragStartLigne(e, ligne) {
    e.stopPropagation()
    setLigneDrag({ id: ligne.id, lot: ligne.lot || null })
    e.dataTransfer.effectAllowed = 'move'
    // Firefox exige qu'un type de données soit défini pour autoriser le
    // glissement, même si on ne s'en sert pas au drop (on lit ligneDrag
    // depuis le state React à la place, plus simple que de parser dataTransfer).
    e.dataTransfer.setData('text/plain', ligne.id)
  }

  function onDragEndLigne() {
    setLigneDrag(null)
    setLigneDragOverKey(null)
  }

  function onDragOverCible(e, key) {
    if (!ligneDrag) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (ligneDragOverKey !== key) setLigneDragOverKey(key)
  }

  function onDropSurLigne(e, ligneCible) {
    e.preventDefault()
    e.stopPropagation()
    setLigneDragOverKey(null)
    if (!ligneDrag) return
    deplacerLigne(ligneDrag.id, { lot: ligneCible.lot || null, avantId: ligneCible.id })
  }

  function onDropFinGroupe(e, numeroLot) {
    e.preventDefault()
    setLigneDragOverKey(null)
    if (!ligneDrag) return
    deplacerLigne(ligneDrag.id, { lot: numeroLot || null, avantId: null })
  }

  // ── Renumérotation automatique des lots ─────────────────────────────
  // Un lot n'a plus de N° saisi à la main (voir ajouterLot/enregistrerEditionLot
  // ci-dessus) : sa position dans `lotsOrdonnes` détermine entièrement son
  // numéro (1, 2, 3... sans trou, jamais de doublon puisqu'il n'y a par
  // construction qu'un seul lot par position). Appelée après tout
  // glisser-déposer de lot (deplacerLot) et après toute suppression de lot
  // (supprimerLot) pour refermer le trou laissé. Le renommage d'un numéro
  // de lot est répercuté sur les lignes qui lui sont rattachées
  // (projet_lignes.lot === ancien numéro), même principe que l'ancienne
  // enregistrerEditionLot. `lignesRef` permet de passer un jeu de lignes
  // fraîchement rechargé (ex. juste après une suppression) plutôt que de
  // se fier à l'état React `lignes`, qui n'est pas encore à jour au moment
  // de l'appel (setLignes est asynchrone).
  async function renumeroterLots(lotsOrdonnes, lignesRef = lignes) {
    const renommages = [] // [{ id, ancien, nouveau }]
    lotsOrdonnes.forEach((lot, i) => {
      const nouveauNumero = String(i + 1)
      if (lot.numero !== nouveauNumero) renommages.push({ id: lot.id, ancien: lot.numero, nouveau: nouveauNumero })
    })

    // Recalcule aussi l'ordre réel en base (`ordre`) — c'est lui, et non le
    // N°, qui détermine la position d'affichage des lots (voir plus bas
    // `const lots = lignes.filter(l => l.type === 'lot')`, qui ne trie pas
    // par N°). Avant ce correctif, seul le N° était renommé : un lot
    // glissé en tête affichait bien "N° 1" mais revenait à sa position
    // d'origine au rechargement suivant — remonté par Louis ("il se place
    // pas au bon endroit... il est à la fin alors qu'il est numéro 1").
    // Nouvelle séquence d'ordre : chaque lot, dans son nouvel ordre, suivi
    // de ses lignes enfants (ordre relatif entre elles inchangé), puis les
    // lignes sans lot à la fin (ordre relatif inchangé lui aussi).
    const sansLot = lignesRef.filter(l => l.type !== 'lot' && !l.lot).sort((a, b) => (a.ordre || 0) - (b.ordre || 0))
    const sequence = []
    lotsOrdonnes.forEach(lot => {
      sequence.push(lot)
      const enfants = lignesRef.filter(l => l.type !== 'lot' && l.lot === lot.numero).sort((a, b) => (a.ordre || 0) - (b.ordre || 0))
      sequence.push(...enfants)
    })
    sequence.push(...sansLot)
    const ordreMaj = [] // [{ id, ordre }]
    sequence.forEach((l, i) => {
      const nouvelOrdre = i + 1
      if ((l.ordre || 0) !== nouvelOrdre) ordreMaj.push({ id: l.id, ordre: nouvelOrdre })
    })

    if (renommages.length === 0 && ordreMaj.length === 0) return true
    // Aucune contrainte d'unicité en base sur (projet_id, numero) — voir
    // sql/, la seule validation existait côté client et a été retirée avec
    // la saisie manuelle. On peut donc réattribuer les numéros en une seule
    // passe, y compris pour une permutation (ex. lot 1 ↔ lot 2), sans
    // risque de collision transitoire visible (aucun rendu n'a lieu tant
    // que le setLignes final n'a pas eu lieu).
    if (renommages.length > 0) {
      const resultatsLots = await Promise.all(renommages.map(r => supabase.from('projet_lignes').update({ numero: r.nouveau }).eq('id', r.id)))
      const echecLot = resultatsLots.find(r => r.error)
      if (echecLot) { alert('Erreur lors de la renumérotation des lots : ' + echecLot.error.message); return false }
      for (const { ancien, nouveau } of renommages) {
        const enfants = lignesRef.filter(l => l.type !== 'lot' && l.lot === ancien)
        if (enfants.length > 0) {
          const { error } = await supabase.from('projet_lignes').update({ lot: nouveau }).in('id', enfants.map(l => l.id))
          if (error) { alert('Erreur lors de la mise à jour des lignes d\'un lot : ' + error.message); return false }
        }
      }
    }
    if (ordreMaj.length > 0) {
      const resultatsOrdre = await Promise.all(ordreMaj.map(o => supabase.from('projet_lignes').update({ ordre: o.ordre }).eq('id', o.id)))
      const echecOrdre = resultatsOrdre.find(r => r.error)
      if (echecOrdre) { alert('Erreur lors de la mise à jour de l\'ordre des lots : ' + echecOrdre.error.message); return false }
    }
    // Fait suivre l'état plié/déplié de chaque lot à son nouveau numéro —
    // reconstruit depuis `prev` (et non modifié en place) pour éviter
    // qu'un renommage en chaîne (1→2, 2→3...) n'écrase la valeur d'un lot
    // par celle d'un autre avant qu'elle ait été reportée.
    if (renommages.length > 0) {
      const numeroMap = new Map(renommages.map(r => [r.ancien, r.nouveau]))
      setLotsReduits(prev => {
        const next = {}
        for (const [numero, valeurPliee] of Object.entries(prev)) next[numeroMap.get(numero) || numero] = valeurPliee
        return next
      })
    }
    const { data: lg } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
    setLignes(lg || [])
    return true
  }

  // ── Glisser-déposer d'un LOT pour le réordonner ─────────────────────
  // Distinct du glissement de ligne ci-dessus (deplacerLigne), qui déplace
  // une ligne entre lots. Ici on réordonne les lots eux-mêmes : le lot
  // source est retiré de la liste actuelle des lots (déjà dans l'ordre
  // d'affichage), réinséré juste avant `numeroCible` (ou en fin de liste si
  // `numeroCible` est null — dépôt sur la zone de fin), puis tous les lots
  // sont renumérotés 1, 2, 3... selon leur position finale.
  async function deplacerLot(numeroSource, numeroCible) {
    if (lotDragBusy) return
    if (numeroSource === numeroCible) return
    const lotsActuels = lignes.filter(l => l.type === 'lot')
    const source = lotsActuels.find(l => l.numero === numeroSource)
    if (!source) return
    const reste = lotsActuels.filter(l => l.numero !== numeroSource)
    let index = numeroCible ? reste.findIndex(l => l.numero === numeroCible) : -1
    if (index === -1) index = reste.length
    const nouvelOrdre = [...reste.slice(0, index), source, ...reste.slice(index)]
    setLotDragBusy(true)
    await renumeroterLots(nouvelOrdre)
    setLotDragBusy(false)
  }

  function onDragStartLot(e, lot) {
    e.stopPropagation()
    setLotDrag(lot.numero)
    e.dataTransfer.effectAllowed = 'move'
    // Firefox exige qu'un type de données soit défini pour autoriser le
    // glissement — même principe que onDragStartLigne.
    e.dataTransfer.setData('text/plain', 'lot:' + lot.numero)
  }

  function onDragEndLot() {
    setLotDrag(null)
    setLotDragOverNumero('')
  }

  function onDragOverLot(e, numero) {
    if (!lotDrag) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    if (lotDragOverNumero !== numero) setLotDragOverNumero(numero)
  }

  function onDropSurLot(e, numeroCible) {
    if (!lotDrag) return
    e.preventDefault()
    e.stopPropagation()
    setLotDragOverNumero('')
    deplacerLot(lotDrag, numeroCible)
  }

  async function supprimerLot(lot) {
    // Les lignes rattachées à ce lot (l.lot === lot.numero) ne sont
    // rattachables à aucun autre groupe si on ne supprime que la ligne
    // "lot" elle-même : elles resteraient en base avec un `lot` pointant
    // vers un numéro qui n'existe plus, invisibles nulle part dans l'UI (ni
    // dans un lot, ni dans "Lignes sans lot"). On supprime donc le lot et
    // toutes ses lignes ensemble — tout reste récupérable depuis la
    // Corbeille pendant 30 jours, comme une suppression de ligne classique.
    const enfants = lignes.filter(l => l.type !== 'lot' && l.lot === lot.numero)
    const message = enfants.length > 0
      ? `Supprimer le lot "LOT ${lot.numero} — ${lot.categorie}" et ses ${enfants.length} ligne(s) ? (récupérables depuis la Corbeille)`
      : `Supprimer le lot "LOT ${lot.numero} — ${lot.categorie}" ? (récupérable depuis la Corbeille)`
    if (!confirm(message)) return
    const ids = [lot.id, ...enfants.map(l => l.id)]
    const { error } = await supabase.from('projet_lignes').update({ deleted_at: new Date().toISOString() }).in('id', ids)
    if (error) { alert('Erreur lors de la suppression du lot : ' + error.message); return }
    const { data: lg } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
    const lgData = lg || []
    setLignes(lgData)
    await syncMontantHtProjet(lgData)
    // Referme le trou laissé dans la numérotation (ex. suppression du lot 2
    // sur 1,2,3 → 1,3 devient 1,2) — voir renumeroterLots.
    await renumeroterLots(lgData.filter(l => l.type === 'lot'), lgData)
    setLignesSelectionnees(prev => {
      if (!ids.some(i => prev.has(i))) return prev
      const next = new Set(prev); ids.forEach(i => next.delete(i)); return next
    })
  }

  async function saveLignes() {
    setSavingLignes(true)
    const updates = Object.entries(lignesEditees)
    const echecs = []
    const reussies = []
    for (const [ligneId, changes] of updates) {
      // Recalculer total_ht et total_achat si qte ou prix changent
      const ligne = lignes.find(l => l.id === ligneId)
      if (ligne) {
        const qte = parseFloat(changes.qte ?? ligne.qte) || 0
        const prixUnit = parseFloat(changes.prix_unit_ht ?? ligne.prix_unit_ht) || 0
        const prixAchat = parseFloat(changes.prix_achat_ht ?? ligne.prix_achat_ht) || 0
        const coeff = parseFloat(changes.coeff ?? ligne.coeff) || 0
        const payload = {
          ...changes,
          qte,
          prix_unit_ht: prixUnit,
          prix_achat_ht: prixAchat,
          total_ht: qte * prixUnit,
          total_achat: qte * prixAchat,
          coeff,
        }
        const { error } = await supabase.from('projet_lignes').update(payload).eq('id', ligneId)
        if (error) echecs.push(ligne.descriptif || ligneId); else reussies.push(ligneId)
      }
    }
    // On ne retire du mode "édition" que les lignes réellement sauvegardées,
    // pour ne pas faire croire qu'un enregistrement en échec a réussi.
    setLignesEditees(prev => {
      const n = { ...prev }
      for (const lId of reussies) delete n[lId]
      return n
    })
    if (echecs.length) alert('Erreur : certaines lignes n\'ont pas pu être enregistrées (' + echecs.join(', ') + ').')
    const { data: lg } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
    const lgData = lg || []
    setLignes(lgData)

    // Recalculer et mettre à jour les totaux de chaque lot
    const lotsData = lgData.filter(l => l.type === 'lot')
    const lignesData = lgData.filter(l => l.type === 'ligne')
    for (const lot of lotsData) {
      // Options / variantes non retenues / texte n'entrent jamais dans le
      // total du lot — voir ligneCompteDansTotal (lib/calculs.js).
      const lgLot = lignesData.filter(l => l.lot === lot.numero && ligneCompteDansTotal(l))
      const newTotalHt = lgLot.reduce((s, l) => s + (l.total_ht || 0), 0)
      const newTotalAchat = lgLot.reduce((s, l) => s + (l.total_achat || 0), 0)
      await supabase.from('projet_lignes').update({ total_ht: newTotalHt, total_achat: newTotalAchat }).eq('id', lot.id)
    }

    // Recharger avec les lots mis à jour
    const { data: lgFinal } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
    setLignes(lgFinal || [])

    // Mettre à jour montant_ht du projet (lots + lignes sans lot)
    await syncMontantHtProjet(lgFinal || [])

    setSavingLignes(false)
  }

  async function fetchAll() {
    setLoading(true)
    const [{ data: p }, { data: f }, { data: cl }, { data: cmd }, { data: ffrs }, { data: fcli }, { data: lg }, profils] = await Promise.all([
      supabase.from('projets').select('*, clients(id, nom, email, telephone, adresse, rue, code_postal, ville, pays, pennylane_customer_id, delai_paiement_jours, delai_paiement_fin_mois, libelle_facturation), client_contacts(id, type, nom, email, telephone)').eq('id', id).single(),
      supabase.from('fournisseurs').select('id, nom, email, rue, code_postal, ville, pays, pennylane_supplier_id, delai_paiement_jours, delai_paiement_fin_mois, autoliquidation').is('deleted_at', null).order('nom'),
      supabase.from('clients').select('id, nom').is('deleted_at', null).order('nom'),
      supabase.from('commandes').select('*, fournisseurs(nom)').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false }),
      supabase.from('factures_frs').select('*, fournisseurs(id, nom, email, rue, code_postal, ville, pays, pennylane_supplier_id), commandes(numero)').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false }),
      supabase.from('factures_cli').select('*').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false }),
      supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre'),
      chargerProfilsParEmail(),
    ])
    setProjet(p)
    setFournisseurs(f || [])
    setClientsListe(cl || [])
    // À part : la table n'existe pas tant que la migration n'est pas passée.
    supabase.from('batiments').select('*').is('deleted_at', null).order('nom').then(({ data }) => setBatimentsListe(data || []))
    setCommandes(cmd || [])
    setFacturesFrs(ffrs || [])
    setFacturesCli(fcli || [])
    setLignes(lg || [])
    setProfilsParEmail(profils)
    chargerPaiements(supabase).then(({ liste }) => setPaiements(liste), err => console.error('Paiements non chargés', err.message))
    // Fetch documents - deux dossiers
    const [{ data: docsProjet }, { data: docsOfficiels }] = await Promise.all([
      supabase.storage.from('documents').list('projets/' + id, { sortBy: { column: 'created_at', order: 'desc' } }),
      supabase.storage.from('documents').list('projets/' + id + '/officiels', { sortBy: { column: 'created_at', order: 'desc' } }),
    ])
    setDocuments({ projet: (docsProjet || []).filter(estUnDocumentReel), officiels: docsOfficiels || [] })
    await chargerAvenants()
    setLoading(false)
  }

  // ── Avenants (voir lib/avenants.js) ─────────────────────────────
  // Table absente (migration pas encore passée) : on reste sur une liste
  // vide, le suivi est simplement inactif — rien ne bloque.
  async function chargerAvenants() {
    const { data, error } = await supabase.from('projet_avenants').select('*').eq('projet_id', id).is('deleted_at', null).order('numero')
    setAvenants(error ? [] : (data || []))
  }

  // Message d'erreur si `montantSupplementaire` ferait dépasser le montant
  // signé en vigueur (tolérance d'un centime), null sinon. Inactif tant que
  // le devis n'est pas signé ou sans photo signée (voir montantFacturable).
  function depassementMontantSigne(montantSupplementaire) {
    if (!comparaisonAvenant) return null
    const totalApres = Math.round((totalFcli + montantSupplementaire) * 100) / 100
    if (totalApres - comparaisonAvenant.montantSigne <= 0.01) return null
    const depasse = fmt(totalApres - comparaisonAvenant.montantSigne)
    return avenantEnAttente
      ? 'Cette facture dépasse de ' + depasse + ' le montant signé (' + fmt(comparaisonAvenant.montantSigne) + '). L\'avenant de ' + fmt(comparaisonAvenant.ecart) + ' n\'est pas encore validé : valide-le d\'abord dans l\'onglet Lignes pour pouvoir le facturer.'
      : 'Cette facture dépasse de ' + depasse + ' le montant signé (' + fmt(comparaisonAvenant.montantSigne) + '). Pour facturer davantage, il faut d\'abord un avenant validé (onglet Lignes).'
  }

  // Validation d'un avenant (voir SuiviAvenants.jsx) : archive le document
  // signé dans les documents officiels, enregistre la nouvelle photo du
  // devis comme référence et met à jour le montant signé du projet.
  // Renvoie un message d'erreur, ou null si tout s'est bien passé.
  async function validerAvenant({ fichier, description }) {
    if (!comparaisonAvenant?.enAttente) return 'Aucune modification à valider.'
    const numero = (referenceSignee?.numero ?? 0) + 1
    const chemin = 'projets/' + id + '/officiels/' + nomFichierHorodate('avenant-' + numero + '_' + fichier.name)
    const { error: errUpload } = await supabase.storage.from('documents').upload(chemin, fichier)
    if (errUpload) return 'Erreur upload : ' + errUpload.message
    const { data, error } = await supabase.from('projet_avenants').insert([{
      projet_id: id, numero,
      montant_ht: comparaisonAvenant.nouveauMontant,
      ecart_ht: comparaisonAvenant.ecart,
      lignes: comparaisonAvenant.photo.lignes,
      remise: comparaisonAvenant.photo.remise,
      detail: detailAvenant(comparaisonAvenant),
      description: description || null,
      fichier_path: chemin,
    }]).select().single()
    if (error) return 'Erreur : ' + error.message
    const { error: errProjet } = await supabase.from('projets').update({ montant_signe_ht: comparaisonAvenant.nouveauMontant }).eq('id', id)
    if (errProjet) console.error('Avenant validé, mais montant signé du projet non mis à jour', errProjet.message)
    setAvenants(prev => [...prev, data])
    setProjet(prev => ({ ...prev, montant_signe_ht: comparaisonAvenant.nouveauMontant }))
    rafraichirDocsOfficiels()
    return null
  }

  // PDF de l'avenant en attente (calculé à l'instant), ou d'un avenant déjà
  // validé (relu depuis son `detail`).
  function ouvrirApercuAvenant(lang = 'fr', avenantValide = null) {
    const payload = avenantValide
      ? { ...avenantValide.detail, numero: avenantValide.numero, date: avenantValide.valide_le, description: avenantValide.description }
      : { ...detailAvenant(comparaisonAvenant), numero: (referenceSignee?.numero ?? 0) + 1, date: new Date() }
    setPdfPreview({ tipo: 'avenant', titre: 'Avenant n°' + payload.numero + ' — ' + (projet?.nom || ''), filenameBase: nomFichierSlug(projet.nom) + '_' + dateExportPdf(), payload, lang })
  }

  async function rafraichirDocsOfficiels() {
    const { data } = await supabase.storage.from('documents').list('projets/' + id + '/officiels', { sortBy: { column: 'created_at', order: 'desc' } })
    setDocuments(prev => ({ ...prev, officiels: data || [] }))
  }

  // Photo du devis au passage en « Devis signé » (n°0) : c'est elle qui fait
  // foi ensuite, toute modification des lignes devient un avenant à
  // valider. Une nouvelle signature (projet revenu en arrière puis signé à
  // nouveau) remplace l'historique précédent, envoyé à la corbeille plutôt
  // que supprimé. Un échec ici ne bloque pas le changement de statut : le
  // suivi des avenants est simplement inactif pour ce projet.
  async function enregistrerDevisSigne(fichierPath) {
    const photo = photoDevis(lignes, projet)
    const montant = totalVenteNet(photo.lignes, photo.remise)
    const { error: errAnciens } = await supabase.from('projet_avenants').update({ deleted_at: new Date().toISOString() }).eq('projet_id', id).is('deleted_at', null)
    if (errAnciens) { console.error('Avenants : photo du devis signé non enregistrée', errAnciens.message); return }
    const { data, error } = await supabase.from('projet_avenants').insert([{
      projet_id: id, numero: 0, montant_ht: montant, ecart_ht: 0,
      lignes: photo.lignes, remise: photo.remise, description: 'Devis signé', fichier_path: fichierPath || null,
    }]).select().single()
    if (error) { console.error('Avenants : photo du devis signé non enregistrée', error.message); return }
    await supabase.from('projets').update({ montant_signe_ht: montant }).eq('id', id)
    setAvenants([data])
    setProjet(prev => ({ ...prev, montant_signe_ht: montant }))
  }

  async function fetchCmdDocs(cmdId) {
    const { data } = await supabase.storage.from('documents').list('commandes/' + cmdId, { sortBy: { column: 'created_at', order: 'desc' } })
    setCmdDocs(prev => ({ ...prev, [cmdId]: data || [] }))
  }

  async function uploadDoc(file, path, onDone) {
    const fileName = Date.now() + '_' + file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const fullPath = path + '/' + fileName
    const { error } = await supabase.storage.from('documents').upload(fullPath, file)
    if (error) { alert('Erreur upload : ' + error.message); return }
    onDone()
  }

  async function deleteDoc(path) {
    if (!confirm('Supprimer ce document ?')) return
    await supabase.storage.from('documents').remove([path])
    const { data } = await supabase.storage.from('documents').list('projets/' + id, { sortBy: { column: 'created_at', order: 'desc' } })
    setDocuments(prev => ({ ...prev, projet: (data || []).filter(estUnDocumentReel) }))
  }

  async function deleteCmdDoc(cmdId, path) {
    if (!confirm('Supprimer ce document ?')) return
    await supabase.storage.from('documents').remove([path])
    fetchCmdDocs(cmdId)
  }

  // Lien signé d'un document déjà listé (voir liensDocs). Le stockage est
  // privé : plus d'adresse publique permanente (lib/documents.js).
  function getDocUrl(path) {
    return liensDocs[path] || undefined
  }

  // ── Import Excel lignes ───────────────────────────────────────
  // XLSX (~420kB) est chargé à la demande, seulement quand l'utilisateur
  // importe vraiment un fichier Excel — plutôt que sur chaque ouverture de
  // page projet (voir aussi jsPDF, importé statiquement plus haut : lui
  // reste statique car utilisé sur la quasi-totalité des visites de cette
  // page, contrairement à l'import Excel qui est occasionnel).
  async function parseExcel(file) {
    const XLSX = await import('xlsx')
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = (e) => {
        try {
          const wb = XLSX.read(e.target.result, { type: 'array' })
          const ws = wb.Sheets[wb.SheetNames[0]]
          const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' })
          const lignes = []
          let currentLot = null
          let totalGeneral = 0
          for (let i = 1; i < rows.length; i++) {
            const r = rows[i]
            const num = String(r[0] || '').trim()
            const categorie = String(r[1] || '').trim()
            const descriptif = String(r[2] || '').trim()
            const unite = String(r[3] || '').trim()
            const qte = parseFloat(r[4]) || 0
            const prixUnit = parseFloat(r[5]) || 0
            const totalPrixUnit = parseFloat(r[6]) || 0
            const coeff = parseFloat(r[7]) || 0
            const prixAchat = parseFloat(r[8]) || 0
            const totalAchat = parseFloat(r[9]) || 0
            const fournisseur = String(r[10] || '').trim()
            // Colonne "Nature" (12e, optionnelle) — Négoce / Option / Variante
            // retenue / Variante alt. / Texte, voir NATURE_LIGNE_OPTIONS. Un
            // fichier construit avant l'ajout de cette colonne (ou une
            // cellule vide/mal orthographiée) retombe sur "Négoce", comme
            // avant — l'import ne casse jamais pour ça.
            const { categorie_ligne: categorieLigne, variante_active: varianteActive } = natureLigneVersChamps(natureLigneDepuisTexte(r[11]))
            if (!num && !categorie && !descriptif) continue
            if (descriptif.toLowerCase() === 'total' && totalPrixUnit > 0) { totalGeneral = totalPrixUnit; continue }
            const isLot = /^\d+$/.test(num) && categorie && totalPrixUnit > 0
            // categorie_ligne/variante_active sont explicitement fournis même pour
            // lot/titre (qui n'utilisent pas la Nature) : la colonne est NOT NULL
            // en base, mieux vaut ne jamais dépendre du DEFAULT de la migration
            // pour que l'import ne casse jamais sur ces lignes.
            if (isLot) { currentLot = num; lignes.push({ type: 'lot', numero: num, categorie, descriptif, total_ht: totalPrixUnit, total_achat: totalAchat, coeff, categorie_ligne: 'negoce', variante_active: true }); continue }
            const isTitre = num && !categorie && !unite && qte === 0 && prixUnit === 0 && descriptif
            if (isTitre) { lignes.push({ type: 'titre', numero: num, descriptif, lot: currentLot, categorie_ligne: 'negoce', variante_active: true }); continue }
            if (num || descriptif) lignes.push({ type: 'ligne', numero: num, lot: currentLot, descriptif, unite, qte, prix_unit_ht: prixUnit, total_ht: totalPrixUnit, coeff, prix_achat_ht: prixAchat, total_achat: totalAchat, fournisseur, categorie_ligne: categorieLigne, variante_active: varianteActive })
          }
          resolve({ lignes, totalGeneral })
        } catch (err) { reject(err) }
      }
      reader.onerror = reject
      reader.readAsArrayBuffer(file)
    })
  }

  async function handleImportLignes(e) {
    const file = e.target.files[0]
    if (!file) return
    setImporting(true); setImportError('')
    try {
      const { lignes: parsed, totalGeneral } = await parseExcel(file)
      // Le résultat de ce delete était jusqu'ici ignoré : si jamais il
      // échouait (erreur réseau, contrainte...), l'import continuait quand
      // même et insérait les nouvelles lignes par-dessus les anciennes —
      // doublant silencieusement tous les totaux du projet. On vérifie
      // maintenant l'erreur avant de poursuivre, comme pour l'insert juste
      // en dessous.
      const { error: errDelete } = await supabase.from('projet_lignes').delete().eq('projet_id', id)
      if (errDelete) throw errDelete
      const toInsert = parsed.map((l, idx) => ({ ...l, projet_id: id, ordre: idx }))
      const { error } = await supabase.from('projet_lignes').insert(toInsert)
      if (error) throw error

      // Recalcule le total de chaque lot à partir de ses lignes réellement
      // comptées (hors Options / variantes non retenues / texte) : la
      // formule Excel qui a produit le total_ht importé du lot ne connaît
      // pas la colonne "Nature" et somme toutes les lignes sans distinction
      // — voir ligneCompteDansTotal (lib/calculs.js).
      const { data: lg } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
      const lgApresImport = lg || []
      const lotsImportes = lgApresImport.filter(l => l.type === 'lot')
      const lignesImportees = lgApresImport.filter(l => l.type === 'ligne')
      for (const lot of lotsImportes) {
        const lgLot = lignesImportees.filter(l => l.lot === lot.numero && ligneCompteDansTotal(l))
        const newTotalHt = lgLot.reduce((s, l) => s + (l.total_ht || 0), 0)
        const newTotalAchat = lgLot.reduce((s, l) => s + (l.total_achat || 0), 0)
        if (newTotalHt !== lot.total_ht || newTotalAchat !== lot.total_achat) {
          await supabase.from('projet_lignes').update({ total_ht: newTotalHt, total_achat: newTotalAchat }).eq('id', lot.id)
        }
      }
      const { data: lgFinal } = await supabase.from('projet_lignes').select('*').eq('projet_id', id).is('deleted_at', null).order('ordre')
      setLignes(lgFinal || [])

      // Total général du projet : priorité à une ligne "TOTAL" explicite de
      // l'Excel (override volontaire), sinon recalculé à partir des lots et
      // lignes sans lot fraîchement importés (hors Options, etc.)
      if (totalGeneral > 0) {
        await supabase.from('projets').update({ montant_ht: totalGeneral }).eq('id', id)
        setProjet(prev => ({ ...prev, montant_ht: totalGeneral }))
      } else {
        await syncMontantHtProjet(lgFinal || [])
      }
    } catch (err) { setImportError("Erreur import : " + err.message) }
    setImporting(false); e.target.value = ''
  }

  // Recharge les contacts du client pour le sélecteur "Contact" du
  // formulaire Infos — appelé à l'ouverture de l'édition et à chaque
  // changement de client dans le formulaire (les contacts d'un client ne
  // valent rien pour un autre).
  async function fetchContactsEdit(clientId) {
    if (!clientId) { setContactsEditClient([]); return }
    const { data } = await supabase.from('client_contacts').select('id, type, nom, email, telephone').eq('client_id', clientId).is('deleted_at', null).order('created_at')
    setContactsEditClient(data || [])
  }

  // ── Save infos ────────────────────────────────────────────────
  async function saveInfos() {
    setInfosError('')
    // Le sélecteur "Client" vaut '' (chaîne vide) quand aucun client n'est
    // choisi (voir value={formInfos.client_id || ''} plus bas) — client_id
    // est une colonne uuid en base, qui refuse '' ("invalid input syntax
    // for type uuid") mais accepte null. Sans cette conversion, impossible
    // d'enregistrer un projet resté sans client (ex. un projet "Perdu"/déjà
    // réalisé qu'on met à jour sans reprendre sa fiche client).
    // Même souci que client_id juste au-dessus, mais pour les colonnes date
    // (date, pas uuid) : vider un des deux champs date du formulaire laisse
    // '' dans formInfos (voir value={formInfos.date_debut || ''} plus bas),
    // que Postgres refuse aussi ("invalid input syntax for type date").
    const payload = {
      ...formInfos,
      client_id: formInfos.client_id || null,
      // Même souci que client_id : contact_id est une colonne uuid
      // (sql/projet_contact_migration.sql), '' lève "invalid input syntax
      // for type uuid" — null veut dire "pas de contact spécifique,
      // retombe sur le contact principal du client".
      contact_id: formInfos.contact_id || null,
      // Présent seulement si la colonne existe (voir l'ouverture du
      // formulaire) ; '' → null comme pour client_id.
      ...('batiment_id' in formInfos ? { batiment_id: formInfos.batiment_id || null } : {}),
      date_debut: formInfos.date_debut || null,
      date_fin_prevue: formInfos.date_fin_prevue || null,
      // Clôturé ou perdu : le projet n'est plus en standby.
      ...(projet.standby_depuis && !peutEtreEnStandby(formInfos) ? { standby_depuis: null } : {}),
    }
    // .select().single() force la requête à renvoyer la ligne mise à jour
    // (ou une erreur explicite si aucune ligne n'a été affectée, ex. policy
    // RLS qui bloque silencieusement) — avant ce correctif, une erreur ici
    // (contrainte invalide sur un des champs, etc.) refermait le formulaire
    // sans rien enregistrer ni expliquer pourquoi : l'ancien nom (et les
    // autres champs) réapparaissait dès le prochain chargement de la page,
    // sans aucun indice sur la cause.
    const { error } = await supabase.from('projets').update(payload).eq('id', id)
    if (error) { setInfosError(error.message); return }
    // Rechargé avec la même jointure clients(...) que fetchAll() plutôt que
    // de fusionner la ligne mise à jour telle quelle : un simple .update()
    // ne renvoie que les colonnes de "projets" (client_id en brut, pas
    // l'objet clients() joint) — sans ce rechargement, le nom du client
    // affiché resterait celui d'avant après un changement de client_id.
    const { data: refresh } = await supabase.from('projets').select('*, clients(id, nom, email, telephone, adresse, rue, code_postal, ville, pays, pennylane_customer_id, delai_paiement_jours, delai_paiement_fin_mois, libelle_facturation), client_contacts(id, type, nom, email, telephone)').eq('id', id).single()
    if (refresh) setProjet(refresh)
    setEditInfos(false)
  }

  // ── Duplication (devis + projet) ────────────────────────────────
  // Repart d'un devis déjà chiffré pour un projet similaire, sans tout
  // ressaisir : crée une nouvelle fiche projet (statut remis à "Devis
  // envoyé", dates de chantier vidées puisqu'elles ne s'appliquent pas au
  // nouveau) et copie toutes les lignes du devis (lots, lignes, titres)
  // dessus. Ne duplique volontairement ni les commandes, ni les factures,
  // ni les documents — seulement le chiffrage.
  // Le bouton "Dupliquer" du header ouvre juste la modale de confirmation
  // (setConfirmDupliquerOuvert(true)) ; c'est son bouton "Dupliquer" à
  // elle qui appelle confirmerDuplication() ci-dessous.
  async function confirmerDuplication() {
    if (dupliquerBusy) return // garde-fou anti double-clic
    setConfirmDupliquerOuvert(false)
    const nomCopie = projet.nom + ' (copie)'
    setDupliquerBusy(true)
    try {
      const { data: nouveauProjet, error } = await supabase.from('projets').insert([{
        nom: nomCopie,
        client_id: projet.client_id || null,
        contact_id: projet.contact_id || null,
        ...(projet.batiment_id ? { batiment_id: projet.batiment_id } : {}),
        statut: 'Brouillon',
        date_debut: null,
        date_fin_prevue: null,
        surface: projet.surface || null,
        adresse_chantier: projet.adresse_chantier || null,
        acces_livraison: projet.acces_livraison || null,
        notes: projet.notes || null,
        montant_ht: projet.montant_ht || 0,
        taux_tva: projet.taux_tva ?? 20,
        // La remise exceptionnelle fait partie du chiffrage au même titre
        // que les lignes copiées plus bas — une copie "repart" avec
        // exactement le même devis, remise comprise.
        remise_active: projet.remise_active || false,
        remise_type: projet.remise_type || 'pourcentage',
        remise_valeur: projet.remise_valeur || 0,
      }]).select().single()
      if (error) throw error

      if (lignes.length > 0) {
        // On ne recopie que les colonnes de contenu — pas l'id, le projet_id
        // ni les dates, qui doivent être régénérés pour cette copie.
        const nouvellesLignes = lignes.map(l => ({
          type: l.type,
          lot: l.lot,
          numero: l.numero,
          categorie: l.categorie,
          descriptif: l.descriptif,
          unite: l.unite,
          qte: l.qte,
          prix_unit_ht: l.prix_unit_ht,
          prix_achat_ht: l.prix_achat_ht,
          total_ht: l.total_ht,
          total_achat: l.total_achat,
          coeff: l.coeff,
          fournisseur: l.fournisseur,
          ordre: l.ordre,
          categorie_ligne: l.categorie_ligne,
          variante_active: l.variante_active,
          projet_id: nouveauProjet.id,
        }))
        const { error: errLignes } = await supabase.from('projet_lignes').insert(nouvellesLignes)
        if (errLignes) throw errLignes
      }

      navigate('/projets/' + nouveauProjet.id)
    } catch (err) {
      alert('Erreur lors de la duplication : ' + err.message)
    }
    setDupliquerBusy(false)
  }

  // Statut "Perdu" : sortie du flux normal (devis refusé / projet
  // abandonné). Accessible tant que le projet n'est pas encore "En cours"
  // (on ne marque pas perdu un chantier déjà lancé — voir bouton dans le
  // header). Réactivable ensuite vers "Brouillon" si besoin.
  async function marquerProjetPerdu() {
    if (!confirm('Marquer "' + projet.nom + '" comme perdu ? Le projet sortira du flux actif mais restera consultable.')) return
    const { error } = await supabase.from('projets').update({ statut: 'Perdu', ...(projet.standby_depuis ? { standby_depuis: null } : {}) }).eq('id', id)
    if (error) { alert('Erreur lors du changement de statut : ' + error.message); return }
    setProjet(prev => ({ ...prev, statut: 'Perdu', ...(prev.standby_depuis ? { standby_depuis: null } : {}) }))
  }

  // Standby : met le projet de côté sans toucher à son statut (voir
  // lib/standby.js). Il sort de la liste et des totaux par défaut, et
  // reprend à la même étape avec « Reprendre ».
  async function changerStandby(mettre) {
    if (standbyBusy) return
    if (mettre && !confirm('Mettre "' + projet.nom + '" en standby ? Le projet sortira de la liste active mais rien n\'est supprimé : tu pourras le reprendre à l\'étape "' + projet.statut + '".')) return
    setStandbyBusy(true)
    const standby_depuis = mettre ? new Date().toISOString() : null
    const { error } = await supabase.from('projets').update({ standby_depuis }).eq('id', id)
    setStandbyBusy(false)
    if (error) { alert('Erreur lors du changement de standby : ' + error.message); return }
    setProjet(prev => ({ ...prev, standby_depuis }))
  }

  async function reactiverProjetPerdu() {
    const { error } = await supabase.from('projets').update({ statut: 'Brouillon' }).eq('id', id)
    if (error) { alert('Erreur lors du changement de statut : ' + error.message); return }
    setProjet(prev => ({ ...prev, statut: 'Brouillon' }))
  }

  // ── Commandes ─────────────────────────────────────────────────
  function genNumeroCommande(projet, existingCommandes) {
    const nomCourt = (projet?.nom || 'PROJ').replace(/[^a-zA-Z0-9]/g, '').substring(0, 8).toUpperCase()
    const n = (existingCommandes?.length || 0) + 1
    const num = String(n).padStart(3, '0')
    return 'PP-' + nomCourt + '-' + num
  }

  async function ajouterCommande() {
    if (savingCmd) return
    setError('')
    if (!formCmd.description.trim()) { setError('La description est obligatoire.'); return }
    // PDF obligatoire (devis ou facture fournisseur) : garantit qu'on a
    // toujours la pièce justificative de la commande, archivée directement
    // dans les "Pièces" de la commande (voir ajouterFactureFrs, même
    // exigence côté factures fournisseurs).
    if (!fileCmd) { setError('Le devis ou la facture fournisseur (PDF) est obligatoire pour créer une commande.'); return }
    setSavingCmd(true)
    const numeroAuto = formCmd.numero || genNumeroCommande(projet, commandes)
    const { data: inserted, error } = await supabase.from('commandes').insert([{
      ...formCmd,
      numero: numeroAuto,
      projet_id: id,
      montant_ht: parseFloat(formCmd.montant_ht) || 0,
      // ?? et pas || : 0% est un taux valide, pas une absence de valeur
      // (|| 20 écraserait silencieusement un 0% choisi exprès, 0 étant
      // "faux" en JS au même titre que vide ou absent).
      taux_tva: Number(formCmd.taux_tva ?? 20),
      fournisseur_id: formCmd.fournisseur_id || null,
      date_commande: formCmd.date_commande || new Date().toISOString().split('T')[0]
    }]).select().single()
    if (error) { setError(error.message); setSavingCmd(false); return }

    // Le document est archivé comme une "Pièce" de la commande (même
    // mécanisme que le "+ Ajouter" de la zone Pièces jointes) plutôt que
    // via une colonne fichier_path dédiée — la commande peut en avoir
    // plusieurs (devis + facture) au fil du temps.
    await uploadDoc(fileCmd, 'commandes/' + inserted.id, () => fetchCmdDocs(inserted.id))

    setShowForm(false)
    setFormCmd({ fournisseur_id: '', numero: '', description: '', montant_ht: '', taux_tva: 20, statut: 'Brouillon', date_commande: '', regime_tva: 'normale' })
    setFileCmd(null)
    const { data } = await supabase.from('commandes').select('*, fournisseurs(nom)').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
    setCommandes(data || [])
    setSavingCmd(false)
  }

  async function saveCmd(cmdId) {
    const changes = cmdEditees[cmdId]
    if (!changes) return
    const payload = { ...changes }
    // NB : "!== undefined" et pas "if (changes.montant_ht)" — sinon vider le
    // champ (chaîne vide) est ignoré silencieusement au lieu d'être remis à 0,
    // et l'ancienne valeur brute ('' ) part telle quelle vers une colonne numérique.
    if (changes.montant_ht !== undefined) payload.montant_ht = parseFloat(changes.montant_ht) || 0
    // ?? et pas || : 0% est un taux valide (voir même remarque sur l'insert
    // ci-dessus) ; changes.taux_tva est garanti défini ici (if ci-dessus).
    if (changes.taux_tva !== undefined) payload.taux_tva = Number(changes.taux_tva ?? 20)
    // Même logique pour la date (colonne "date", pas texte) : vider le champ
    // envoie '' telle quelle sinon — Postgres la refuse ("invalid input
    // syntax for type date"), alors qu'il accepte null.
    if (changes.date_commande !== undefined) payload.date_commande = changes.date_commande || null
    const { error } = await supabase.from('commandes').update(payload).eq('id', cmdId)
    if (error) { alert('Erreur lors de l\'enregistrement : ' + error.message); return }
    setCmdEditees(prev => { const n = { ...prev }; delete n[cmdId]; return n })
    // Reverrouille : une prochaine modification (même dans la même session)
    // redemandera confirmation si la commande est (re)passée Validée.
    setCmdDeverrouillees(prev => { const n = new Set(prev); n.delete(cmdId); return n })
    const { data } = await supabase.from('commandes').select('*, fournisseurs(nom)').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
    setCommandes(data || [])
  }

  function getCmdVal(cmd, champ) {
    if (cmdEditees[cmd.id] && cmdEditees[cmd.id][champ] !== undefined) return cmdEditees[cmd.id][champ]
    return cmd[champ] ?? ''
  }

  // Valeur comparée pour le tri du tableau Commandes fournisseurs — une
  // colonne par clé de triCmd.col (voir le <thead> de l'onglet commandes).
  // Les colonnes texte sont comparées en minuscule (localeCompare 'fr'
  // ensuite), les colonnes numériques renvoient un nombre.
  function valeurTriCmd(c, col) {
    switch (col) {
      case 'numero': return (getCmdVal(c, 'numero') || '').toLowerCase()
      case 'statut': return STATUTS_CMD.indexOf(getCmdVal(c, 'statut'))
      case 'date': return getCmdVal(c, 'date_commande') || ''
      case 'fournisseur': return (c.fournisseurs?.nom || '').toLowerCase()
      case 'description': return (getCmdVal(c, 'description') || '').toLowerCase()
      case 'montant': return parseFloat(getCmdVal(c, 'montant_ht')) || 0
      case 'facture': {
        const montantCmd = parseFloat(getCmdVal(c, 'montant_ht')) || 0
        const montantFacture = facturesFrs.filter(f => f.commande_id === c.id).reduce((s, f) => s + (f.montant_ht || 0), 0)
        return montantCmd > 0 ? montantFacture / montantCmd : (montantFacture > 0 ? Infinity : 0)
      }
      case 'tva': return getCmdVal(c, 'regime_tva') || 'normale'
      default: return ''
    }
  }

  // Clic sur un en-tête triable : 1er clic = ascendant, 2e clic sur la même
  // colonne = descendant (flèche ▲/▼ affichée dans le <th>, voir plus bas).
  function toggleTriCmd(col) {
    setTriCmd(prev => prev.col === col ? { col, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' })
  }

  // Écrit le motif de déverrouillage en base — sert uniquement de trace
  // (apparaît dans l'Historique via audit_trg, déjà en place sur ces trois
  // tables) : le verrouillage lui-même reste géré côté app par les Set
  // cmdDeverrouillees/facCliDeverrouillees/facFrsDeverrouillees, jamais par
  // ces colonnes. Volontairement non bloquant (fire-and-forget) — rater la
  // trace ne doit pas empêcher la modification que l'utilisateur vient de
  // confirmer explicitement.
  async function tracerDeverrouillage(table, docId, motif) {
    const { error } = await supabase.from(table).update({ deverrouille_motif: motif, deverrouille_le: new Date().toISOString() }).eq('id', docId)
    if (error) console.error('Déverrouillage non tracé (' + table + ')', error.message)
  }

  // Demande le motif et déverrouille un document (commande/facture) — deux
  // points d'entrée possibles : implicitement à la première modification
  // d'un champ verrouillé (cas historique, voir editCmd/editFacCli/
  // editFacFrs ci-dessous), ou explicitement en cliquant sur le cadenas 🔒
  // lui-même (voir les <td> correspondants plus bas) — plus direct quand on
  // sait déjà qu'on va modifier plusieurs champs (fournisseur, commande,
  // dates...) : on lève le verrou une fois pour toutes avant de commencer à
  // éditer, plutôt que de tomber sur l'invite au milieu d'un <select> dont
  // l'annulation est moins évidente à rattraper que sur un champ texte.
  // Renvoie true si le document est déverrouillé (l'était déjà ou motif
  // confirmé à l'instant), false si l'utilisateur a annulé l'invite.
  function demanderDeverrouillage(messageVerrou, deverrouillees, setDeverrouillees, table, docId) {
    if (deverrouillees.has(docId)) return true
    const motif = window.prompt(messageVerrou)
    if (!motif || !motif.trim()) return false
    setDeverrouillees(prev => new Set(prev).add(docId))
    tracerDeverrouillage(table, docId, motif.trim())
    return true
  }

  function editCmd(cmdId, champ, valeur) {
    // Une commande Validée est censée être figée — avant d'accepter la
    // toute première modification de cette commande dans cette session, on
    // demande un motif obligatoire (conservé dans l'Historique, voir
    // tracerDeverrouillage). Une fois confirmée, les modifications suivantes
    // (ex. plusieurs frappes dans un champ texte) passent sans re-demander,
    // jusqu'à l'enregistrement (voir saveCmd) qui reverrouille.
    const cmd = commandes.find(c => c.id === cmdId)
    if (cmd && cmd.statut === 'Validée') {
      if (!demanderDeverrouillage('Cette commande est validée — elle est normalement figée. Pourquoi la modifier ? (motif obligatoire, conservé dans l\'Historique)', cmdDeverrouillees, setCmdDeverrouillees, 'commandes', cmdId)) return
    }
    setCmdEditees(prev => ({ ...prev, [cmdId]: { ...(prev[cmdId] || {}), [champ]: valeur } }))
  }

  function generateCmdPDF(cmd, lang = 'fr') {
    const t = L[lang]
    const doc = creerDocumentPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })

    let y = enTeteDocument(doc, { titre: t.titreCommande, lang, contact: contactPourProjet(projet, profilsParEmail) })
    y = blocMetaEtDestinataire(doc, y, {
      metaGauche: [
        [t.numeroCommande, cmd.numero || '—'],
        [t.date, cmd.date_commande ? fmtDatePdf(cmd.date_commande, lang) : fmtDatePdf(new Date(), lang)],
        [t.projetLabel, projet?.nom || '—'],
      ],
      destinataire: { titre: t.fournisseur, lignes: [cmd.fournisseurs?.nom, ...lignesAdresse(cmd.fournisseurs, lang)] },
    })
    if (projet?.adresse_chantier) {
      doc.setFontSize(8); doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUTED)
      doc.text(t.adresseChantier + projet.adresse_chantier, 14, y); y += 8
    }

    doc.setFontSize(10); doc.setFont('helvetica', 'bold'); doc.setTextColor(...INK)
    doc.text(t.objetCommande, 14, y); y += 6
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9)
    const descLines = doc.splitTextToSize(cmd.description || '', 182)
    doc.text(descLines, 14, y)
    y += descLines.length * 5 + 6

    autoTable(doc, {
      startY: y,
      head: [[t.colDescription, t.colMontantHt]],
      body: [[cmd.description || '', fmtEUR(cmd.montant_ht, lang)]],
      styles: TABLE_STYLE,
      headStyles: TABLE_HEAD_STYLE,
      alternateRowStyles: TABLE_ALT_ROW_STYLE,
      // Helvetica plutôt que Courier : Courier n'a pas le glyphe « € » (voir
      // pdfStyle.js), et cette cellule ne contient qu'une seule ligne — pas
      // besoin d'alignement en colonnes de chiffres façon tableau.
      columnStyles: { 1: { halign: 'right', cellWidth: 40, fontStyle: 'bold', font: 'helvetica' } },
      margin: { left: 14, right: 14 },
    })

    y = doc.lastAutoTable.finalY + 10
    if (y > 220) { doc.addPage(); bandeauHaut(doc); y = 20 }
    const totalHt = cmd.montant_ht || 0
    // Autoliquidation (sous-traitance BTP, article 283 du CGI) : le
    // fournisseur ne facture pas de TVA, c'est Partenaires Particuliers qui
    // la déclare et la paie — donc pas de ligne TVA sur ce bon de commande,
    // juste la mention légale obligatoire. Réglage par commande (contraire
    // au taux du devis/facture client, qui est par projet) car un même
    // projet mélange souvent fournitures (TVA normale) et sous-traitants
    // BTP (autoliquidation).
    const autoliquidation = cmd.regime_tva === 'autoliquidation'
    const totalTva = autoliquidation ? 0 : totalHt * 0.20
    const totalTtc = totalHt + totalTva
    y = blocTotaux(doc, y, { totalHt, totalTva, totalTtc, showTva: !autoliquidation, lang })
    if (autoliquidation) {
      doc.setFontSize(7.5); doc.setFont('helvetica', 'italic'); doc.setTextColor(...MUTED)
      const mentionLines = doc.splitTextToSize(t.mentionAutoliquidation, 182)
      doc.text(mentionLines, 14, y)
      y += 4.5 * mentionLines.length + 2
    }

    // Rappel de l'adresse d'envoi des factures — alimente directement la
    // boîte de réception automatique de l'ERP (voir
    // api/import-factures-frs.js), qui reconnaît la commande grâce au
    // numéro déjà rappelé en haut de ce document. En gras (pas en italique
    // comme les mentions légales ci-dessus) pour bien ressortir : c'est une
    // consigne à suivre, pas juste une mention informative.
    doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(...INK)
    const mentionFactureLines = doc.splitTextToSize(t.mentionEnvoiFacture, 182)
    doc.text(mentionFactureLines, 14, y)
    y += 4.5 * mentionFactureLines.length + 4

    doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUTED)
    doc.text(t.statutLabel + (cmd.statut || ''), 14, y)

    piedDePage(doc, cmd.numero || projet?.nom || '', lang)
    return doc
  }

  // generateFactureCliPDF : voir lib/pdfFacture.js (genererFactureCliPDF)
  // — extrait de ce fichier pour être réutilisable depuis la page Exports
  // (export PDF groupé multi-projets). `projet` (état de ce composant) lui
  // est maintenant passé explicitement plutôt que lu par closure.
  function generateFactureCliPDF(f, lang = 'fr') {
    return genererFactureCliPDF(f, projet, lang, contactPourProjet(projet, profilsParEmail))
  }

  // Date du jour au format JJ-MM-AA (ex : 18-09-26) — utilisée dans le nom
  // de fichier téléchargé des devis/commandes (voir ouvrirApercuDevis /
  // ouvrirApercuCommande) à la place d'un numéro qui grimpait à chaque
  // nouvel export (devis_6.pdf, devis_7.pdf...) : le nom de fichier étant
  // auparavant toujours identique pour un même projet/commande, chaque
  // re-téléchargement (après modif des lignes, par ex.) faisait ajouter par
  // le navigateur un suffixe "(1)", "(2)"... qui s'accumulait sans jamais
  // repartir à zéro. La date se répète aussi en cas de plusieurs exports le
  // même jour, mais redevient neutre le lendemain — contrairement à un
  // compteur qui ne fait que croître.
  function dateExportPdf() {
    const d = new Date()
    const jour = String(d.getDate()).padStart(2, '0')
    const mois = String(d.getMonth() + 1).padStart(2, '0')
    const annee = String(d.getFullYear()).slice(-2)
    return `${jour}-${mois}-${annee}`
  }

  // Nom de fichier téléchargé (devis/commande) à partir du nom du projet ou
  // du fournisseur — remplace juste les espaces et les caractères interdits
  // dans un nom de fichier (Windows notamment : \ / : * ? " < > |), mais
  // garde les lettres accentuées (parfaitement valides dans un nom de
  // fichier sur Mac/Windows/Linux) : un ancien `replace(/[^a-z0-9]/gi, '_')`
  // les remplaçait aussi par "_", d'où des noms du type "TS_R_paration_PMF"
  // au lieu de "TS_Réparation_PMF" — remonté par Louis. .normalize('NFC')
  // par précaution, même raison que creerDocumentPDF (lib/pdfStyle.js) : un
  // accent saisi/collé sous forme Unicode "décomposée" doit rester fondu
  // dans sa lettre pour ne pas être traité comme un caractère à part.
  function nomFichierSlug(str) {
    return String(str || '').normalize('NFC').replace(/[\\/:*?"<>|]/g, '').trim().replace(/\s+/g, '_')
  }

  // ── Aperçu visuel PDF (devis / commande / facture client) ───────────
  // Ouvre PdfPreviewModal au lieu de télécharger directement — voir
  // pdfPreview (état) et previewDoc (calculé plus bas, régénéré à chaque
  // changement de langue). onEnvoyer, quand fourni, ferme l'aperçu et
  // rouvre la modale d'envoi par email existante avec le même document.
  function ouvrirApercuDevis(lang = 'fr') {
    setPdfPreview({ tipo: 'devis', titre: 'Devis — ' + (projet?.nom || ''), filenameBase: nomFichierSlug(projet.nom) + '_' + dateExportPdf(), lang })
  }
  function ouvrirApercuCommande(cmd, lang = 'fr') {
    // Nom du fournisseur en tête du nom de fichier téléchargé : plus facile
    // à repérer dans un dossier Téléchargements que plusieurs "PP-XXX-003.pdf"
    // qui se ressemblent tous au premier coup d'œil.
    const fournisseurSlug = cmd.fournisseurs?.nom ? nomFichierSlug(cmd.fournisseurs.nom) + '_' : ''
    setPdfPreview({ tipo: 'commande', titre: 'Commande ' + (cmd.numero || ''), filenameBase: fournisseurSlug + dateExportPdf(), payload: cmd, lang,
      onEnvoyer: () => { setPdfPreview(null); ouvrirEnvoiCommande(cmd) } })
  }
  function ouvrirApercuFactureCli(f, lang = 'fr') {
    setPdfPreview({ tipo: 'facture_cli', titre: 'Facture ' + (f.numero || ''), filenameBase: f.numero || 'facture', payload: f, lang,
      onEnvoyer: () => { setPdfPreview(null); ouvrirEnvoiFactureCli(f) } })
  }
  // Aperçu d'un PDF déjà existant dans le storage (rien à générer) — ex. la
  // facture reçue d'un fournisseur (factures_frs.fichier_path). Même modale
  // que les documents générés, avec l'URL du fichier au lieu d'un doc jsPDF
  // (voir previewDoc/telechargerApercu ci-dessous et PdfPreviewModal.jsx).
  async function ouvrirApercuFichier(titre, cheminStorage) {
    if (!cheminStorage) return
    const url = liensDocs[cheminStorage] || await lienDocument(cheminStorage)
    if (!url) { alert('Impossible d\'ouvrir ce document (lien non obtenu). Réessaie dans un instant.'); return }
    setPdfPreview({ tipo: 'fichier', titre, url })
  }
  // Régénère le doc jsPDF affiché à chaque changement de pdfPreview (type,
  // langue ou document ciblé) — la génération est rapide (quelques tableaux),
  // pas besoin de la mémoriser plus finement. Le tipo 'fichier' n'a rien à
  // générer : son URL est déjà dans pdfPreview.url (voir ouvrirApercuFichier).
  const previewDoc = useMemo(() => {
    if (!pdfPreview || pdfPreview.tipo === 'fichier') return null
    if (pdfPreview.tipo === 'devis') return generateDevisPDF(pdfPreview.lang)
    if (pdfPreview.tipo === 'commande') return generateCmdPDF(pdfPreview.payload, pdfPreview.lang)
    if (pdfPreview.tipo === 'avenant') return genererAvenantPDF({ projet, avenant: pdfPreview.payload, contact: contactPourProjet(projet, profilsParEmail), lang: pdfPreview.lang })
    return generateFactureCliPDF(pdfPreview.payload, pdfPreview.lang)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfPreview])
  function telechargerApercu() {
    if (!pdfPreview) return
    if (pdfPreview.tipo === 'fichier') { window.open(pdfPreview.url, '_blank', 'noopener,noreferrer'); return }
    if (!previewDoc) return
    const suffixe = pdfPreview.tipo === 'devis' ? L[pdfPreview.lang].devisSuffix
      : pdfPreview.tipo === 'avenant' ? L[pdfPreview.lang].avenant.suffix(pdfPreview.payload.numero)
        : (pdfPreview.lang === 'en' ? '_EN.pdf' : '.pdf')
    previewDoc.save(pdfPreview.filenameBase + suffixe)
  }

  // ── Envoi d'email (facture client / commande fournisseur) avec PDF joint ──
  // Même principe que la relance du Dashboard ("Ca doit pas partir direct") :
  // aucun envoi n'est déclenché directement au clic sur "Envoyer", tout passe
  // par la modale d'aperçu/édition ci-dessous (voir envoiEmailModal, plus
  // bas dans le rendu).
  function pdfEnBase64(doc) {
    const dataUri = doc.output('datauristring')
    return dataUri.split('base64,')[1] || ''
  }

  // Ajoute/retire une adresse du champ "À" (chaîne d'emails séparés par une
  // virgule) — utilisé par les cases à cocher "Destinataires" de la modale
  // d'envoi (voir envoiEmailModal.destinatairesDisponibles ci-dessous).
  function toggleDestinataireEmail(email) {
    setEnvoiEmailModal(prev => {
      if (!prev) return prev
      const actuels = prev.to.split(',').map(e => e.trim()).filter(Boolean)
      const dejaPresent = actuels.some(e => e.toLowerCase() === email.toLowerCase())
      const nouveaux = dejaPresent ? actuels.filter(e => e.toLowerCase() !== email.toLowerCase()) : [...actuels, email]
      return { ...prev, to: nouveaux.join(', ') }
    })
  }

  async function ouvrirEnvoiFactureCli(f) {
    const emailPrincipal = projet?.clients?.email
    // En plus de l'email principal du client (clients.email), on propose
    // tous ses contacts secondaires (client_contacts — Facturation,
    // Livraison... voir Clients.jsx) comme destinataires à cocher : avant,
    // seul l'email principal était utilisable, impossible d'envoyer à un
    // contact Facturation différent sans changer la fiche client.
    let contacts = []
    if (projet?.client_id) {
      const { data } = await supabase.from('client_contacts').select('*').eq('client_id', projet.client_id).is('deleted_at', null).order('created_at')
      contacts = (data || []).filter(c => c.email)
    }
    const destinatairesDisponibles = [
      ...(emailPrincipal ? [{ email: emailPrincipal, label: (projet?.clients?.nom || 'Client') + ' (principal)' }] : []),
      ...contacts.map(c => ({ email: c.email, label: c.type + (c.nom ? ' — ' + c.nom : '') })),
    ]
    if (destinatairesDisponibles.length === 0) {
      alert('Ce client n\'a aucune adresse email enregistrée — ajoute-en une dans sa fiche ou dans ses contacts (onglet Clients).')
      return
    }
    const doc = generateFactureCliPDF(f, 'fr')
    const estAvoir = f.type_facture === 'avoir'
    const sujet = (estAvoir ? 'Avoir ' : 'Facture ') + (f.numero || '') + (projet?.nom ? ' — ' + projet.nom : '')
    // Une facture d'acompte réglée comptant a une échéance = date de
    // facture (voir echeanceFcliAuto) : "à régler avant le [aujourd'hui]"
    // serait trompeur, on préfère l'annoncer explicitement comme comptant.
    // Un avoir n'est pas "à régler" — pas de mention d'échéance.
    const mentionEcheance = estAvoir ? '' : f.paiement_comptant
      ? ', à régler comptant dès réception'
      : (f.date_echeance ? ', à régler avant le ' + new Date(f.date_echeance).toLocaleDateString('fr-FR') : '')
    // Montant HT en valeur absolue dans le texte — c'est le PDF joint (qui
    // affiche le vrai signe négatif) qui fait foi, le corps de l'email reste
    // lisible ("d'un montant de 500,00 € HT" plutôt que "-500,00 € HT").
    const corps = 'Bonjour,\n\nVeuillez trouver ci-joint ' + (estAvoir ? "l'avoir " : 'la facture ') + (f.numero || '') +
      (estAvoir && f.facture_origine_numero ? ' relatif à la facture ' + f.facture_origine_numero : (projet?.nom ? ' relative au projet ' + projet.nom : '')) +
      ', d\'un montant de ' + Math.abs(Number(f.montant_ht || 0)).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' € HT' +
      mentionEcheance +
      '.\n\nN\'hésitez pas à revenir vers nous pour toute question.\n\nCordialement'
    setEnvoiEmailModal({
      type: 'facture_cli',
      id: f.id,
      to: emailPrincipal || destinatairesDisponibles[0].email,
      destinatairesDisponibles,
      subject: sujet,
      body: corps,
      attachment: { name: (f.numero || 'facture') + '.pdf', contentType: 'application/pdf', contentBytes: pdfEnBase64(doc) },
    })
    setEnvoiEmailError('')
  }

  function ouvrirEnvoiCommande(cmd) {
    const fournisseur = fournisseurs.find(fr => fr.id === cmd.fournisseur_id)
    const email = fournisseur?.email
    if (!email) { alert('Ce fournisseur n\'a pas d\'adresse email enregistrée.'); return }
    const doc = generateCmdPDF({ ...cmd, fournisseurs: fournisseur }, 'fr')
    const sujet = 'Commande ' + (cmd.numero || '') + (projet?.nom ? ' — ' + projet.nom : '')
    const corps = 'Bonjour,\n\nVeuillez trouver ci-joint notre commande ' + (cmd.numero || '') +
      (projet?.nom ? ' pour le projet ' + projet.nom : '') +
      ', d\'un montant de ' + Number(cmd.montant_ht || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' € HT' +
      '.\n\nMerci de nous confirmer sa bonne réception.\n\nCordialement'
    setEnvoiEmailModal({
      type: 'commande',
      id: cmd.id,
      to: email,
      subject: sujet,
      body: corps,
      attachment: { name: (cmd.numero || 'commande') + '.pdf', contentType: 'application/pdf', contentBytes: pdfEnBase64(doc) },
    })
    setEnvoiEmailError('')
  }

  // Passage automatique en "Finalisation" demandé par Louis : jusqu'ici,
  // même une fois le projet facturé à 100 % au client et toutes les
  // commandes validées, il fallait toujours ouvrir l'onglet Infos et
  // cliquer "Valider" à la main pour passer l'étape — voir
  // preuves['Finalisation'] et validerEtape plus bas, dont cette fonction
  // reprend EXACTEMENT les mêmes conditions (même garde-fou sur les
  // commandes, même calcul de resteAFacturer net de remise). Appelée après
  // qu'une facture client vient de passer à "Envoyée" (voir
  // envoyerEmailDepuisModal et saveFacCli), avec le jeu de factures tout
  // juste rechargé (`facturesCliActuelles`) plutôt que l'état React
  // `facturesCli`, pas encore à jour à cet instant (setFacturesCli est
  // asynchrone). Ne s'applique qu'au départ du statut "En cours" — jamais
  // de saut depuis un autre statut, ni de recul automatique.
  async function verifierPassageFinalisationAuto(facturesCliActuelles) {
    if (projet?.statut !== 'En cours' || enStandby(projet)) return
    const cmdNonValidees = commandes.filter(c => c.statut !== 'Validée' && c.statut !== 'Annulée')
    if (cmdNonValidees.length > 0) return
    // Pas de passage automatique tant qu'un avenant attend sa validation —
    // et le reste à facturer se mesure sur le montant signé en vigueur
    // (voir montantFacturable et lib/avenants.js).
    if (avenantEnAttente) return
    const totalFcliEnvoyeesNouveau = facturesCliActuelles.filter(f => f.statut !== 'À envoyer').reduce((s, f) => s + (f.montant_ht || 0), 0)
    const resteAFacturer = Math.round((montantFacturable - totalFcliEnvoyeesNouveau) * 100) / 100
    if (resteAFacturer > 0.01) return
    const { error } = await supabase.from('projets').update({ statut: 'Finalisation' }).eq('id', id)
    if (error) return
    setProjet(prev => ({ ...prev, statut: 'Finalisation' }))
    alert('Toutes les commandes sont validées et le projet est facturé à 100 % au client : il passe automatiquement en "Finalisation".')
  }

  async function envoyerEmailDepuisModal() {
    if (!envoiEmailModal) return
    setEnvoiEmailBusy(true)
    setEnvoiEmailError('')
    try {
      await envoyerEmailOutlook({
        to: envoiEmailModal.to,
        subject: envoiEmailModal.subject,
        body: envoiEmailModal.body,
        attachments: envoiEmailModal.attachment ? [envoiEmailModal.attachment] : undefined,
      })
      // Facture client envoyée depuis l'état "À envoyer" : on fait passer
      // son statut à "Envoyée" pour refléter l'action (sans écraser un
      // statut déjà plus avancé, ex. Payée).
      if (envoiEmailModal.type === 'facture_cli') {
        const facture = facturesCli.find(f => f.id === envoiEmailModal.id)
        if (facture && facture.statut === 'À envoyer') {
          await supabase.from('factures_cli').update({ statut: 'Envoyée' }).eq('id', envoiEmailModal.id)
          const { data } = await supabase.from('factures_cli').select('*').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
          setFacturesCli(data || [])
          // Envoi automatique à Pennylane dès que la facture passe
          // "Envoyée" — en tâche de fond, non bloquant : un échec ici
          // n'annule pas l'email déjà parti chez le client (voir
          // envoyerFactureCliAutoPennylane, idempotent sur pennylane_synced_at).
          const factureEnvoyee = (data || []).find(f => f.id === envoiEmailModal.id)
          if (factureEnvoyee && aDroit('pennylane')) {
            envoyerFactureCliAutoPennylane(factureEnvoyee, projet).catch(err => {
              setPennylaneError('Email envoyé, mais échec de l\'envoi automatique à Pennylane : ' + err.message)
            })
          }
          await verifierPassageFinalisationAuto(data || [])
        }
      }
      setEnvoiEmailModal(null)
    } catch (err) {
      setEnvoiEmailError(err.message)
    }
    setEnvoiEmailBusy(false)
  }

  // Alternative à l'envoi automatique : enregistre le message (avec sa
  // pièce jointe) comme brouillon dans la boîte Outlook configurée, pour que
  // Louis le relise et l'envoie lui-même directement depuis Outlook. On
  // n'ouvre plus le webLink renvoyé par Microsoft Graph : ce lien pointe
  // toujours vers Outlook sur le web (OWA), même quand Outlook est ouvert en
  // app de bureau — Graph ne fournit aucun moyen fiable de rouvrir un
  // brouillon précis directement dans l'app (voir useOutlook.js). Le
  // brouillon étant créé dans la vraie boîte Outlook de Louis, il apparaît
  // de toute façon dans son dossier Brouillons, app comme web — il suffit
  // d'aller le chercher là plutôt que de cliquer un lien.
  async function creerBrouillonEmailDepuisModal() {
    if (!envoiEmailModal) return
    setEnvoiEmailDraftBusy(true)
    setEnvoiEmailError('')
    try {
      await creerBrouillonOutlook({
        to: envoiEmailModal.to,
        subject: envoiEmailModal.subject,
        body: envoiEmailModal.body,
        attachments: envoiEmailModal.attachment ? [envoiEmailModal.attachment] : undefined,
      })
      alert('Brouillon créé — tu le retrouves dans le dossier "Brouillons" de ta boîte Outlook (app ou web).')
      setEnvoiEmailModal(null)
    } catch (err) {
      setEnvoiEmailError(err.message)
    }
    setEnvoiEmailDraftBusy(false)
  }

  async function ajouterFactureFrs() {
    if (savingFactureFrs) return
    setError('')
    if (!formFfrs.numero.trim()) { setError('Le numéro est obligatoire.'); return }
    // Date de facture et échéance obligatoires (demandé par Louis, déc.
    // 2026) — même règle que la Boîte de réception.
    if (!formFfrs.date_facture || !formFfrs.date_echeance) { setError(!formFfrs.date_facture ? 'La date de facture est obligatoire.' : 'La date d\'échéance est obligatoire.'); return }
    // PDF obligatoire : sans le document (devis ou facture) joint, aucune
    // trace de la dépense n'existe en dehors de l'ERP — voir aussi
    // ajouterCommande, même exigence côté commandes fournisseurs.
    if (!fileFfrs) { setError('Le PDF de la facture est obligatoire — joins le document reçu du fournisseur.'); return }
    // Facture rattachée à une commande : la commande doit être validée
    // (lib/commandesFrs.js).
    const blocage = blocageCommande(commandes.find(c => c.id === formFfrs.commande_id))
    if (blocage) { setError(blocage); return }
    setSavingFactureFrs(true)
    // date_echeance peut rester vide (verrouillée/auto-calculée tant qu'on
    // n'a pas de date_facture) — même garde-fou date que saveFacFrs, pour
    // rester cohérent avec l'insertion de factures_cli (ajouterFactureCli)
    // qui le fait déjà.
    // taux_tva: ?? et pas || — 0% est un taux valide, pas une absence de
    // valeur (même remarque que sur commandes/saveCmd).
    const { data: inserted, error } = await supabase.from('factures_frs').insert([{ ...formFfrs, projet_id: id, montant_ht: parseFloat(formFfrs.montant_ht) || 0, taux_tva: Number(formFfrs.taux_tva ?? 20), fournisseur_id: formFfrs.fournisseur_id || null, commande_id: formFfrs.commande_id || null, date_facture: formFfrs.date_facture || null, date_echeance: formFfrs.date_echeance || null }]).select().single()
    if (error) { setError(error.message); setSavingFactureFrs(false); return }

    // Si un PDF a été joint, on l'archive dans le stockage du projet — ce
    // fichier servira aussi de justificatif lors de l'envoi vers Pennylane.
    if (fileFfrs && inserted) {
      const fileName = 'facture_' + inserted.id + '_' + fileFfrs.name.replace(/[^a-zA-Z0-9._-]/g, '_')
      const path = 'projets/' + id + '/factures_frs/' + fileName
      const { error: uploadErr } = await supabase.storage.from('documents').upload(path, fileFfrs)
      if (!uploadErr) {
        await supabase.from('factures_frs').update({ fichier_path: path }).eq('id', inserted.id)
        // Envoi automatique à Pennylane dès la création — en tâche de
        // fond, non bloquant : un échec ici n'annule pas l'enregistrement
        // de la facture, qui a déjà réussi (voir envoyerFactureFrsAutoPennylane).
        if (aDroit('pennylane')) {
          envoyerFactureFrsAutoPennylane({ ...inserted, fichier_path: path }, fileFfrs).catch(err => {
            setPennylaneError('Facture enregistrée, mais échec de l\'envoi automatique à Pennylane : ' + err.message)
          })
        }
      }
    }

    setShowForm(false); setFormFfrs({ fournisseur_id: '', commande_id: '', numero: '', montant_ht: '', taux_tva: 20, statut: 'À payer', date_facture: '', date_echeance: '' }); setFileFfrs(null); setEcheanceFfrsVerrouillee(true)
    const { data } = await supabase.from('factures_frs').select('*, fournisseurs(id, nom, email, rue, code_postal, ville, pays, pennylane_supplier_id), commandes(numero)').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
    setFacturesFrs(data || [])
    setSavingFactureFrs(false)
  }

  // ── Pennylane : synchro des factures ──────────────────
  // (le push manuel par API a été retiré le 28/09/2026 — voir usePennylane.js ;
  // l'envoi effectif se fait par email, automatiquement, voir envoyerFactureCliAutoPennylane)
  async function actualiserFactureCliPennylane(facture) {
    setPennylaneError(''); setPennylaneBusy(facture.id)
    try {
      await syncFactureClientStatut(facture)
      const { data } = await supabase.from('factures_cli').select('*').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
      setFacturesCli(data || [])
    } catch (err) {
      setPennylaneError(err.message)
    }
    setPennylaneBusy(null)
  }

  async function actualiserFactureFrsPennylane(facture) {
    setPennylaneError(''); setPennylaneBusy(facture.id)
    try {
      await syncFactureFrsStatut(facture)
      const { data } = await supabase.from('factures_frs').select('*, fournisseurs(id, nom, email, rue, code_postal, ville, pays, pennylane_supplier_id), commandes(numero)').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
      setFacturesFrs(data || [])
    } catch (err) {
      setPennylaneError(err.message)
    }
    setPennylaneBusy(null)
  }

  // ── Rapprochement Qonto (limité aux factures de ce projet) ────
  // Même logique que la page globale "Rapprochement" (lib/rapprochement.js),
  // mais restreinte aux factures ouvertes de ce projet — pratique pour une
  // vérification rapide sans quitter la fiche projet.
  async function recupererToutesLesTransactionsQonto() {
    const comptes = await getBankAccounts()
    const lots = await Promise.all(comptes.map(c => getTransactionsPourRapprochement(c)))
    return lots.flat()
  }

  // Factures de ce projet avec leur reste dû. Le taux du projet et le régime
  // de TVA (commande, fournisseur) viennent des listes déjà chargées.
  const cliAvecPaiements = (liste, p = paiements) => avecPaiements('factures_cli', liste.map(f => ({ ...f, projets: { nom: projet?.nom, taux_tva: projet?.taux_tva } })), p)
  const frsAvecPaiements = (liste, p = paiements) => avecPaiements('factures_frs', liste.map(f => ({
    ...f,
    commandes: { ...f.commandes, regime_tva: commandes.find(c => c.id === f.commande_id)?.regime_tva },
    fournisseurs: { ...f.fournisseurs, autoliquidation: fournisseurs.find(x => x.id === f.fournisseur_id)?.autoliquidation },
  })), p)

  async function recupererTransactionsDejaLiees() {
    // Important : on ignore les lignes supprimées (deleted_at) — sinon une
    // facture envoyée à la Corbeille garde sa transaction "réservée" pour
    // toujours et bloque tout rapprochement futur sur cette transaction.
    const [{ data: liensCli }, { data: liensFrs }, { data: liensDep }, { data: liensEcr }, { liste }] = await Promise.all([
      supabase.from('factures_cli').select('qonto_transaction_id').not('qonto_transaction_id', 'is', null).is('deleted_at', null),
      supabase.from('factures_frs').select('qonto_transaction_id').not('qonto_transaction_id', 'is', null).is('deleted_at', null),
      supabase.from('depenses_generales').select('qonto_transaction_id').not('qonto_transaction_id', 'is', null).is('deleted_at', null),
      // Mouvements classés avec « Décrire ce mouvement » : déjà traités.
      supabase.from('ecritures_diverses').select('qonto_transaction_id').not('qonto_transaction_id', 'is', null).is('deleted_at', null),
      chargerPaiements(supabase),
    ])
    setPaiements(liste)
    const exclues = new Set([
      ...(liensCli || []).map(l => l.qonto_transaction_id),
      ...(liensFrs || []).map(l => l.qonto_transaction_id),
      ...(liensDep || []).map(l => l.qonto_transaction_id),
      ...(liensEcr || []).map(l => l.qonto_transaction_id),
      ...liste.map(p => p.qonto_transaction_id),
    ])
    return { exclues, liste }
  }

  async function verifierQontoCli() {
    setRapprochementError(''); setRapprochementBusy('cli')
    try {
      const [transactions, { exclues, liste }] = await Promise.all([recupererToutesLesTransactionsQonto(), recupererTransactionsDejaLiees()])
      const ouvertes = facturesCli.filter(f => f.statut !== 'Payée')
      const resultats = rapprocherFactures(cliAvecPaiements(ouvertes, liste), transactions, 'credit', exclues)
      const exactes = resultats.filter(r => r.confiance === 'exact')
      // appliquerRapprochement peut renvoyer une erreur (ex. policy RLS qui
      // bloque silencieusement la mise à jour) — jusqu'ici ignorée ici, la
      // facture disparaissait de la liste "à vérifier" comme si tout s'était
      // bien passé alors que rien n'avait été enregistré. Voir le même
      // correctif sur la page globale Rapprochement.jsx.
      let echecs = 0
      for (const match of exactes) {
        const { error: errMatch } = await appliquerRapprochement(supabase, 'factures_cli', match)
        if (errMatch) echecs++
      }
      const idsAppliques = new Set(exactes.map(r => r.facture.id))
      setSuggestionsQontoCli(resultats.filter(r => r.confiance !== 'exact' && !idsAppliques.has(r.facture.id)))
      if (exactes.length > 0) {
        const { data } = await supabase.from('factures_cli').select('*').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
        setFacturesCli(data || [])
      }
      if (echecs > 0) setRapprochementError(echecs + ' correspondance(s) trouvée(s) mais non enregistrée(s) — la migration sql/qonto_migration.sql a-t-elle été exécutée dans Supabase ?')
    } catch (err) {
      setRapprochementError(err.message)
    }
    setRapprochementBusy(null)
  }

  async function verifierQontoFrs() {
    setRapprochementError(''); setRapprochementBusy('frs')
    try {
      const [transactions, { exclues, liste }] = await Promise.all([recupererToutesLesTransactionsQonto(), recupererTransactionsDejaLiees()])
      const ouvertes = facturesFrs.filter(f => f.statut !== 'Payée')
      const resultats = rapprocherFactures(frsAvecPaiements(ouvertes, liste), transactions, 'debit', exclues)
      const exactes = resultats.filter(r => r.confiance === 'exact')
      let echecs = 0
      for (const match of exactes) {
        const { error: errMatch } = await appliquerRapprochement(supabase, 'factures_frs', match)
        if (errMatch) echecs++
      }
      const idsAppliques = new Set(exactes.map(r => r.facture.id))
      setSuggestionsQontoFrs(resultats.filter(r => r.confiance !== 'exact' && !idsAppliques.has(r.facture.id)))
      if (exactes.length > 0) {
        const { data } = await supabase.from('factures_frs').select('*, fournisseurs(id, nom, email, rue, code_postal, ville, pays, pennylane_supplier_id), commandes(numero)').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
        setFacturesFrs(data || [])
      }
      if (echecs > 0) setRapprochementError(echecs + ' correspondance(s) trouvée(s) mais non enregistrée(s) — la migration sql/qonto_migration.sql a-t-elle été exécutée dans Supabase ?')
    } catch (err) {
      setRapprochementError(err.message)
    }
    setRapprochementBusy(null)
  }

  async function confirmerSuggestionQonto(table, match) {
    const cle = 'confirm:' + match.facture.id
    setRapprochementBusy(cle)
    const { error: err } = await appliquerRapprochement(supabase, table, match)
    if (err) {
      setRapprochementError(err.message)
    } else if (table === 'factures_cli') {
      setSuggestionsQontoCli(prev => prev.filter(r => r.facture.id !== match.facture.id && r.transaction.transaction_id !== match.transaction.transaction_id))
      const { data } = await supabase.from('factures_cli').select('*').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
      setFacturesCli(data || [])
    } else {
      setSuggestionsQontoFrs(prev => prev.filter(r => r.facture.id !== match.facture.id && r.transaction.transaction_id !== match.transaction.transaction_id))
      const { data } = await supabase.from('factures_frs').select('*, fournisseurs(id, nom, email, rue, code_postal, ville, pays, pennylane_supplier_id), commandes(numero)').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
      setFacturesFrs(data || [])
    }
    if (!err) chargerPaiements(supabase).then(({ liste }) => setPaiements(liste), () => {})
    setRapprochementBusy(null)
  }

  async function ajouterFactureCli() {
    // Double-clic/double-tap pendant l'aller-retour réseau = deux appels à
    // next_facture_numero() pour une seule facture voulue par l'utilisateur
    // : la numérotation légale est séquentielle et non modifiable, donc ce
    // n'est pas juste "une ligne en trop facile à supprimer", le numéro
    // sauté reste un trou dans la séquence. D'où le garde-fou ci-dessous.
    if (savingFactureCli) return
    setError('')
    // Un avoir suit sa propre série de numérotation (AV-AAAA-NNN, voir
    // next_avoir_numero() dans sql/avoir_facture_cli_migration.sql),
    // distincte de celle des factures — même rigueur légale de suite
    // séquentielle sans trou, mais deux séries qui ne se mélangent pas.
    const estAvoir = formFcli.type_facture === 'avoir'
    // Devis signé : on ne facture pas au-delà du montant signé en vigueur
    // (devis + avenants validés). Contrôlé AVANT de demander un numéro, pour
    // ne pas laisser de trou dans la numérotation légale.
    if (!estAvoir) {
      const message = depassementMontantSigne(Math.abs(parseFloat(formFcli.montant_ht) || 0))
      if (message) { setError(message); return }
    }
    setSavingFactureCli(true)
    const { data: numeroGenere, error: errNumero } = await supabase.rpc(estAvoir ? 'next_avoir_numero' : 'next_facture_numero')
    if (errNumero) { setError('Impossible de générer le numéro : ' + errNumero.message); setSavingFactureCli(false); return }
    // Le champ "Montant de l'avoir" se saisit en positif (plus naturel) —
    // enregistré en négatif en base pour venir naturellement en déduction
    // du CA et de la TVA collectée dans le Compte de résultat (simple somme
    // de montant_ht, signe compris — voir Resultat.jsx).
    const montantSaisi = Math.abs(parseFloat(formFcli.montant_ht) || 0)
    const origine = estAvoir && formFcli.origine_facture_id ? facturesCli.find(f => f.id === formFcli.origine_facture_id) : null
    const { error } = await supabase.from('factures_cli').insert([{
      statut: formFcli.statut,
      date_facture: formFcli.date_facture || null,
      date_echeance: formFcli.date_echeance || null,
      type_facture: formFcli.type_facture,
      paiement_comptant: formFcli.paiement_comptant,
      numero: numeroGenere,
      projet_id: id,
      client_id: projet?.client_id || null,
      montant_ht: estAvoir ? -montantSaisi : montantSaisi,
      facture_origine_id: origine?.id || null,
      facture_origine_numero: origine?.numero || null,
    }])
    if (error) { setError(error.message); setSavingFactureCli(false); return }
    setShowForm(false); setFormFcli({ numero: '', montant_ht: '', statut: 'À envoyer', date_facture: '', date_echeance: '', type_facture: 'avancement', paiement_comptant: false, origine_facture_id: '' }); setFormFcliPct(''); setEcheanceFcliVerrouillee(true)
    const { data } = await supabase.from('factures_cli').select('*').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
    setFacturesCli(data || [])
    setSavingFactureCli(false)
  }

  // ── Édition inline factures clients / fournisseurs ─────────────
  // L'ERP reste la source : si la facture est déjà liée à Pennylane,
  // la sauvegarde locale pousse aussi la mise à jour là-bas.
  function getFacCliVal(f, champ) {
    if (facCliEditees[f.id] && facCliEditees[f.id][champ] !== undefined) return facCliEditees[f.id][champ]
    return f[champ] ?? ''
  }

  // Tri du tableau Factures clients — même principe que valeurTriCmd
  // (Commandes fournisseurs) ci-dessus.
  function valeurTriFcli(f, col) {
    switch (col) {
      case 'numero': return (f.numero || '').toLowerCase()
      case 'date': return getFacCliVal(f, 'date_facture') || ''
      case 'echeance': return getFacCliVal(f, 'date_echeance') || ''
      case 'montant': return parseFloat(getFacCliVal(f, 'montant_ht')) || 0
      case 'statut': return STATUTS_FCLI.indexOf(getFacCliVal(f, 'statut'))
      default: return ''
    }
  }
  function toggleTriFcli(col) {
    setTriFcli(prev => prev.col === col ? { col, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' })
  }
  function editFacCli(fId, champ, valeur, facture) {
    // Une facture client qui n'est plus "À envoyer" est censée être figée
    // (déjà envoyée au client, potentiellement déjà à Pennylane) — même
    // principe que editCmd/cmdDeverrouillees : motif obligatoire à la
    // première modification de la session, tracé dans l'Historique.
    const f = facturesCli.find(x => x.id === fId)
    if (f && f.statut !== 'À envoyer') {
      if (!demanderDeverrouillage('Cette facture est ' + f.statut.toLowerCase() + ' — elle est normalement figée. Pourquoi la modifier ? (motif obligatoire, conservé dans l\'Historique)', facCliDeverrouillees, setFacCliDeverrouillees, 'factures_cli', fId)) return
    }
    setFacCliEditees(prev => {
      const courant = { ...(prev[fId] || {}), [champ]: valeur }
      // Modifier la date de facture recalcule l'échéance dans la foulée,
      // tant que cette facture n'a pas été déverrouillée pour une échéance
      // manuelle (voir editFacCliEcheance) — en respectant le paiement
      // comptant de cette facture si c'est une facture d'acompte réglée
      // comptant (voir formFcli.paiement_comptant / echeanceFcliAuto).
      if (champ === 'date_facture' && !echeanceCliDeverrouillees.has(fId)) {
        const comptant = facture?.type_facture === 'acompte' && facture?.paiement_comptant
        courant.date_echeance = comptant
          ? calculerEcheance(valeur, 0, false)
          : calculerEcheance(valeur, projet?.clients?.delai_paiement_jours ?? 30, projet?.clients?.delai_paiement_fin_mois ?? false)
      }
      return { ...prev, [fId]: courant }
    })
  }
  // Modification manuelle directe de l'échéance d'une facture existante —
  // demande une confirmation la première fois (par facture, par session),
  // même principe que editCmd/cmdDeverrouillees pour les commandes.
  function editFacCliEcheance(fId, valeur) {
    if (!echeanceCliDeverrouillees.has(fId)) {
      const ok = confirm('L\'échéance de cette facture est calculée automatiquement à partir des conditions de paiement du client. Voulez-vous la modifier manuellement ?')
      if (!ok) return
      setEcheanceCliDeverrouillees(prev => new Set(prev).add(fId))
    }
    editFacCli(fId, 'date_echeance', valeur)
  }
  async function saveFacCli(facture) {
    const changes = facCliEditees[facture.id]
    if (!changes) return
    const payload = { ...changes }
    if (changes.montant_ht !== undefined) payload.montant_ht = parseFloat(changes.montant_ht) || 0
    // Même plafond qu'à la création (voir depassementMontantSigne) : une
    // facture dont on augmente le montant ne doit pas faire dépasser le
    // montant signé. Un avoir (montant négatif) n'est jamais concerné.
    if (changes.montant_ht !== undefined && facture.type_facture !== 'avoir' && payload.montant_ht > (facture.montant_ht || 0)) {
      const message = depassementMontantSigne(payload.montant_ht - (facture.montant_ht || 0))
      if (message) { alert(message); return }
    }
    // Vider une des deux dates (ex: échéance) envoie '' sinon — refusé par
    // Postgres ("invalid input syntax for type date"), voir saveCmd.
    if (changes.date_facture !== undefined) payload.date_facture = changes.date_facture || null
    if (changes.date_echeance !== undefined) payload.date_echeance = changes.date_echeance || null
    const { error } = await supabase.from('factures_cli').update(payload).eq('id', facture.id)
    if (error) { alert('Erreur lors de l\'enregistrement : ' + error.message); return }
    setFacCliEditees(prev => { const n = { ...prev }; delete n[facture.id]; return n })
    // Reverrouille l'échéance : une prochaine modification (même dans la
    // même session) redemandera confirmation, comme pour cmdDeverrouillees.
    setEcheanceCliDeverrouillees(prev => { const n = new Set(prev); n.delete(facture.id); return n })
    // Reverrouille le document entier, même logique.
    setFacCliDeverrouillees(prev => { const n = new Set(prev); n.delete(facture.id); return n })
    const { data } = await supabase.from('factures_cli').select('*').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
    setFacturesCli(data || [])

    // Passage manuel du statut à "Envoyée" (édition inline + Enregistrer) :
    // même déclenchement automatique vers Pennylane que l'envoi d'email
    // (voir envoyerEmailDepuisModal) — non bloquant, l'enregistrement local
    // a déjà réussi à ce stade.
    if (changes.statut === 'Envoyée' && facture.statut !== 'Envoyée') {
      const factureEnvoyee = (data || []).find(f => f.id === facture.id)
      if (factureEnvoyee && aDroit('pennylane')) {
        envoyerFactureCliAutoPennylane(factureEnvoyee, projet).catch(err => {
          setPennylaneError('Enregistré, mais échec de l\'envoi automatique à Pennylane : ' + err.message)
        })
      }
      await verifierPassageFinalisationAuto(data || [])
    }

    if (facture.pennylane_invoice_id) {
      setPennylaneError(''); setPennylaneBusy(facture.id)
      try {
        await updateFactureClientPennylane({ ...facture, ...payload }, projet.nom)
        const { data: refreshed } = await supabase.from('factures_cli').select('*').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
        setFacturesCli(refreshed || [])
      } catch (err) {
        setPennylaneError('Mise à jour locale OK, mais échec de la synchro Pennylane : ' + err.message)
      }
      setPennylaneBusy(null)
    }
  }

  function getFacFrsVal(f, champ) {
    if (facFrsEditees[f.id] && facFrsEditees[f.id][champ] !== undefined) return facFrsEditees[f.id][champ]
    return f[champ] ?? ''
  }

  // Tri du tableau Factures fournisseurs — même principe que valeurTriCmd
  // (Commandes fournisseurs) ci-dessus.
  function valeurTriFfrs(f, col) {
    switch (col) {
      case 'numero': return (getFacFrsVal(f, 'numero') || '').toLowerCase()
      case 'fournisseur': return (f.fournisseurs?.nom || '').toLowerCase()
      case 'commande': return (f.commandes?.numero || '').toLowerCase()
      case 'date': return getFacFrsVal(f, 'date_facture') || ''
      case 'echeance': return getFacFrsVal(f, 'date_echeance') || ''
      case 'montant': return parseFloat(getFacFrsVal(f, 'montant_ht')) || 0
      case 'statut': return STATUTS_FFRS.indexOf(getFacFrsVal(f, 'statut'))
      default: return ''
    }
  }
  function toggleTriFfrs(col) {
    setTriFfrs(prev => prev.col === col ? { col, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' })
  }
  function editFacFrs(fId, champ, valeur) {
    // Une facture fournisseur est verrouillée dès sa création (pas d'état
    // brouillon côté achat — c'est déjà un document reçu du fournisseur,
    // justificatif comptable) — même principe que editCmd/cmdDeverrouillees :
    // motif obligatoire à la première modification de la session, tracé
    // dans l'Historique.
    if (!demanderDeverrouillage('Cette facture fournisseur est verrouillée (justificatif comptable). Pourquoi la modifier ? (motif obligatoire, conservé dans l\'Historique)', facFrsDeverrouillees, setFacFrsDeverrouillees, 'factures_frs', fId)) return
    setFacFrsEditees(prev => {
      const courant = { ...(prev[fId] || {}), [champ]: valeur }
      if (champ === 'date_facture' && !echeanceFrsDeverrouillees.has(fId)) {
        const frs = facturesFrs.find(f => f.id === fId)?.fournisseurs
        courant.date_echeance = calculerEcheance(valeur, frs?.delai_paiement_jours ?? 30, frs?.delai_paiement_fin_mois ?? false)
      }
      return { ...prev, [fId]: courant }
    })
  }
  // Modification manuelle directe de l'échéance d'une facture existante —
  // demande une confirmation la première fois (par facture, par session),
  // même principe que editCmd/cmdDeverrouillees pour les commandes.
  function editFacFrsEcheance(fId, valeur) {
    if (!echeanceFrsDeverrouillees.has(fId)) {
      const ok = confirm('L\'échéance de cette facture est calculée automatiquement à partir des conditions de paiement du fournisseur. Voulez-vous la modifier manuellement ?')
      if (!ok) return
      setEcheanceFrsDeverrouillees(prev => new Set(prev).add(fId))
    }
    editFacFrs(fId, 'date_echeance', valeur)
  }
  async function saveFacFrs(facture) {
    const changes = facFrsEditees[facture.id]
    if (!changes) return
    // Rattachement à une autre commande : elle doit être validée
    // (lib/commandesFrs.js), comme à la création.
    // On ne peut pas vider la date de facture ni l'échéance d'une facture.
    if ((changes.date_facture !== undefined && !changes.date_facture) || (changes.date_echeance !== undefined && !changes.date_echeance)) {
      alert('La date de facture et la date d\'échéance sont obligatoires.')
      return
    }
    if (changes.commande_id && changes.commande_id !== facture.commande_id) {
      const blocage = blocageCommande(commandes.find(c => c.id === changes.commande_id))
      if (blocage) { alert(blocage); return }
    }
    const payload = { ...changes }
    if (changes.montant_ht !== undefined) payload.montant_ht = parseFloat(changes.montant_ht) || 0
    // ?? et pas || : 0% est un taux valide (même remarque que saveCmd ci-dessus).
    if (changes.taux_tva !== undefined) payload.taux_tva = Number(changes.taux_tva ?? 20)
    // Même garde-fou que saveFacCli/saveCmd pour les colonnes date.
    if (changes.date_facture !== undefined) payload.date_facture = changes.date_facture || null
    if (changes.date_echeance !== undefined) payload.date_echeance = changes.date_echeance || null
    const { error } = await supabase.from('factures_frs').update(payload).eq('id', facture.id)
    if (error) { alert('Erreur lors de l\'enregistrement : ' + error.message); return }
    // Facture réglée : ses avoirs partiels encore « À payer » sont réglés
    // avec elle (voir lib/avoirsFrs.js).
    if (changes.statut === 'Payée' && !estAvoir(facture)) {
      const avoirs = avoirsAMarquerPayes(facture, facturesFrs)
      if (avoirs.length) await supabase.from('factures_frs').update({ statut: 'Payée' }).in('id', avoirs.map(a => a.id))
    }
    setFacFrsEditees(prev => { const n = { ...prev }; delete n[facture.id]; return n })
    // Reverrouille l'échéance : une prochaine modification (même dans la
    // même session) redemandera confirmation, comme pour cmdDeverrouillees.
    setEcheanceFrsDeverrouillees(prev => { const n = new Set(prev); n.delete(facture.id); return n })
    // Reverrouille le document entier, même logique.
    setFacFrsDeverrouillees(prev => { const n = new Set(prev); n.delete(facture.id); return n })
    const { data } = await supabase.from('factures_frs').select('*, fournisseurs(id, nom, email, rue, code_postal, ville, pays, pennylane_supplier_id), commandes(numero)').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
    setFacturesFrs(data || [])

    if (facture.pennylane_invoice_id) {
      setPennylaneError(''); setPennylaneBusy(facture.id)
      try {
        await updateFactureFrsPennylane({ ...facture, ...payload })
        const { data: refreshed } = await supabase.from('factures_frs').select('*, fournisseurs(id, nom, email, rue, code_postal, ville, pays, pennylane_supplier_id), commandes(numero)').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
        setFacturesFrs(refreshed || [])
      } catch (err) {
        setPennylaneError('Mise à jour locale OK, mais échec de la synchro Pennylane : ' + err.message)
      }
      setPennylaneBusy(null)
    }
  }

  // Rattache un avoir fournisseur à la facture qu'il corrige, depuis
  // l'onglet Factures frs (avoir validé sans facture d'origine) — mêmes
  // règles que la Boîte de réception, voir lib/avoirsFrs.js.
  async function imputerAvoirDepuisProjet(avoir, origineId) {
    const origine = facturesFrs.find(x => x.id === origineId)
    if (!origine) return
    const err = await imputerAvoirFrs(supabase, avoir, origine, facturesFrs)
    if (err) alert(err)
    const { data } = await supabase.from('factures_frs').select('*, fournisseurs(id, nom, email, rue, code_postal, ville, pays, pennylane_supplier_id), commandes(numero)').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false })
    setFacturesFrs(data || [])
  }

  async function supprimer(table, itemId) {
    if (!confirm('Supprimer ? (récupérable depuis la Corbeille)')) return
    const { error } = await supabase.from(table).update({ deleted_at: new Date().toISOString() }).eq('id', itemId)
    if (error) { alert('Erreur lors de la suppression : ' + error.message); return }
    if (table === 'commandes') { const { data } = await supabase.from('commandes').select('*, fournisseurs(nom)').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false }); setCommandes(data || []) }
    if (table === 'factures_frs') { const { data } = await supabase.from('factures_frs').select('*, fournisseurs(id, nom, email, rue, code_postal, ville, pays, pennylane_supplier_id), commandes(numero)').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false }); setFacturesFrs(data || []) }
    if (table === 'factures_cli') { const { data } = await supabase.from('factures_cli').select('*').eq('projet_id', id).is('deleted_at', null).order('created_at', { ascending: false }); setFacturesCli(data || []) }
  }

  const totalCommandes = commandes.reduce((s, c) => s + (c.montant_ht || 0), 0)
  const totalFfrs = facturesFrs.reduce((s, f) => s + (f.montant_ht || 0), 0)
  const totalFcli = facturesCli.reduce((s, f) => s + (f.montant_ht || 0), 0)
  // Même total, mais sans les factures encore "À envoyer" (brouillon pas
  // encore sorti) — utilisé pour le garde-fou de passage en Finalisation
  // ci-dessous : une facture pas encore envoyée ne compte pas comme
  // "facturée au client", même si son montant existe déjà dans le devis.
  const totalFcliEnvoyees = facturesCli.filter(f => f.statut !== 'À envoyer').reduce((s, f) => s + (f.montant_ht || 0), 0)

  if (loading) return <div style={{ padding: 40, textAlign: 'center', color: colors.inkFaint }}>Chargement...</div>
  if (!projet) return <div style={{ padding: 40, textAlign: 'center', color: colors.danger }}>Projet introuvable</div>
  const batimentProjet = batimentsListe.find(b => b.id === projet.batiment_id) || null

  const lots = lignes.filter(l => l.type === 'lot')
  const lignesParLot = lignes.reduce((acc, l) => {
    if (l.type !== 'lot') { const lot = l.lot || 'sans'; if (!acc[lot]) acc[lot] = []; acc[lot].push(l) }
    return acc
  }, {})

  // ── Budgets prévisionnels du devis (lots + lignes sans lot), pour guider
  // la saisie des commandes fournisseurs et factures clients : combien a-t-on
  // prévu au devis, combien est déjà engagé/facturé, combien reste-t-il ?
  // Voir les encarts "Budget" dans les formulaires Commandes / Factures clients.
  // Options / variantes non retenues / texte n'entrent jamais dans les
  // totaux prévisionnels — voir ligneCompteDansTotal (lib/calculs.js).
  const lignesSansLotGlobal = lignes.filter(l => l.type === 'ligne' && !l.lot && ligneCompteDansTotal(l))
  const totalVenteGlobalBrut = lots.reduce((s, l) => s + (l.total_ht || 0), 0) + lignesSansLotGlobal.reduce((s, l) => s + (l.total_ht || 0), 0)
  // Remise exceptionnelle du devis (voir le bouton du même nom, onglet
  // Lignes, et montantRemiseProjet/lib/calculs.js) — `totalVenteGlobal`
  // devient le total NET partout dans ce composant (reste à facturer,
  // marge/rentabilité, budget achat, header...) : c'est le vrai CA vendu,
  // décision prise avec Louis plutôt que de ne le montrer que sur le PDF.
  const montantRemise = montantRemiseProjet(projet, totalVenteGlobalBrut)
  const totalVenteGlobal = totalVenteGlobalBrut - montantRemise
  const totalAchatGlobal = lots.reduce((s, l) => s + (l.total_achat || 0), 0) + lignesSansLotGlobal.reduce((s, l) => s + (l.total_achat || 0), 0)
  // Une commande "Annulée" ne consomme pas le budget achat.
  const totalCommandesActives = commandes.filter(c => c.statut !== 'Annulée').reduce((s, c) => s + (c.montant_ht || 0), 0)
  const resteAchatDisponible = totalAchatGlobal - totalCommandesActives
  // ── Avenants (voir lib/avenants.js, SuiviAvenants.jsx) ────────────
  // Une fois le devis signé, c'est le montant signé en vigueur (devis +
  // avenants validés) qui sert de base à la facturation, au reste à
  // facturer et au passage en Finalisation — pas les lignes actuelles, qui
  // peuvent contenir un avenant pas encore validé (choix de Louis : bloquer
  // au montant signé plutôt que simplement signaler). Sans photo signée
  // (devis pas encore signé, ou migration pas encore passée), on garde le
  // comportement d'avant : le total des lignes.
  const referenceSignee = estSigne(projet.statut) && avenants.length > 0 ? avenants[avenants.length - 1] : null
  const comparaisonAvenant = referenceSignee ? comparerAuDevisSigne(lignes, projet, referenceSignee) : null
  const avenantEnAttente = !!comparaisonAvenant?.enAttente
  const montantFacturable = comparaisonAvenant ? comparaisonAvenant.montantSigne : totalVenteGlobal
  const resteAFacturer = montantFacturable - totalFcli

  return (
    <div style={{ fontFamily: fonts.display, color: colors.ink, height: '100vh', display: 'flex', flexDirection: 'column', background: colors.bg }}>
      <style>{`
        input[type=number]::-webkit-inner-spin-button,
        input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
        input[type=number] { -moz-appearance: textfield; }
      `}</style>

      {/* Header */}
      <div style={{ background: colors.surface, borderBottom: '1px solid ' + colors.line, padding: isMobile ? '10px 14px' : '14px 24px', display: 'flex', flexDirection: isMobile ? 'column' : 'row', alignItems: isMobile ? 'stretch' : 'center', gap: isMobile ? 8 : 16, flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 10 : 16 }}>
          <button onClick={() => navigate('/projets')} style={{ ...quietLink, flexShrink: 0 }}>← Projets</button>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: colors.ink, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{projet.nom}</h1>
            <div style={{ fontSize: 12, color: colors.inkFaint, marginTop: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {projet.clients?.nom || ''}
              {batimentProjet && (
                <> · <span onClick={() => navigate('/batiments/' + batimentProjet.id)} title={libelleBatiment(batimentProjet)} style={{ cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: 2 }}>{batimentProjet.nom}</span></>
              )}
              {projet.date_debut ? ' · ' + fmtDate(projet.date_debut) + (projet.date_fin_prevue ? ' → ' + fmtDate(projet.date_fin_prevue) : '') : ''}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexShrink: 0, justifyContent: isMobile ? 'space-between' : 'flex-start' }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 17, color: colors.ink, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{fmt(montantFacturable)}</div>
            {/* Total déjà net de la remise exceptionnelle (voir
                totalVenteGlobal plus haut) — ce petit rappel évite de
                penser à une erreur de saisie en comparant à vue avec le
                total des lignes de l'onglet Lignes. Une fois le devis
                signé, c'est le montant signé (voir montantFacturable), et
                un avenant pas encore validé est signalé juste dessous. */}
            {avenantEnAttente ? (
              <button onClick={() => setTab('lignes')} title="Voir l'avenant en attente (onglet Lignes)"
                style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: 10.5, color: colors.warning, fontFamily: fonts.display, textAlign: 'left' }}>
                Avenant en attente : {comparaisonAvenant.ecart > 0 ? '+' : ''}{fmt(comparaisonAvenant.ecart)}
              </button>
            ) : montantRemise > 0 && <div style={{ fontSize: 10, color: colors.inkFaint }}>dont −{fmt(montantRemise)} de remise</div>}
          </div>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: colors.inkMuted }}>
            <span style={marker(statutProjetMarker[statutAffiche(projet)])} />{statutAffiche(projet)}
          </span>
          <div style={{ display: 'flex', gap: 16, flexShrink: 0 }}>
            <button onClick={() => ouvrirApercuDevis('fr')} title="Aperçu du devis (français)" style={quietLink}>Devis FR</button>
            <button onClick={() => ouvrirApercuDevis('en')} title="Aperçu du devis (English)" style={quietLink}>Devis EN</button>
            <button onClick={() => setConfirmDupliquerOuvert(true)} disabled={dupliquerBusy} title="Dupliquer ce projet (devis + lignes) pour en repartir" style={quietLink}>
              {dupliquerBusy ? 'Duplication...' : 'Dupliquer'}
            </button>
            {/* Absent tant que sql/projet_standby_migration.sql n'est pas
                passée (la colonne n'existe pas encore). */}
            {'standby_depuis' in projet && peutEtreEnStandby(projet) && (
              <button onClick={() => changerStandby(!enStandby(projet))} disabled={standbyBusy} style={quietLink}
                title={enStandby(projet) ? 'Reprendre ce projet à l\'étape "' + projet.statut + '"' : 'Mettre ce projet de côté sans le supprimer'}>
                {enStandby(projet) ? 'Reprendre' : 'Mettre en standby'}
              </button>
            )}
            {['Brouillon', 'Devis envoyé', 'Devis signé'].includes(projet.statut) && (
              <button onClick={marquerProjetPerdu} title="Marquer ce devis/projet comme perdu" style={{ ...quietLink, color: colors.danger, borderBottomColor: colors.danger }}>
                Marquer perdu
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Confirmation de duplication — modale "maison" plutôt que
          window.confirm(), voir le commentaire sur confirmDupliquerOuvert
          plus haut (contournement d'un blocage silencieux possible sous
          Safari). */}
      {confirmDupliquerOuvert && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(23,24,26,0.4)', zIndex: 200, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: 14 }}>
          <div style={{ background: colors.surface, padding: isMobile ? 20 : 28, width: isMobile ? '100%' : 460, maxWidth: '100%', boxSizing: 'border-box', border: '1px solid ' + colors.line }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 600 }}>Dupliquer ce projet ?</h3>
            <p style={{ fontSize: 13, color: colors.inkMuted, marginBottom: 20 }}>
              Une nouvelle fiche « {projet.nom} (copie) » sera créée avec les mêmes lignes de devis (lots, lignes, titres) — hors commandes et factures.
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => setConfirmDupliquerOuvert(false)} style={btnGhost}>Annuler</button>
              <button onClick={confirmerDuplication} disabled={dupliquerBusy}
                style={{ ...btnPrimary, cursor: dupliquerBusy ? 'default' : 'pointer', opacity: dupliquerBusy ? 0.7 : 1 }}>
                {dupliquerBusy ? 'Duplication...' : 'Dupliquer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale d'aperçu/édition avant envoi d'un email (facture client ou
          commande fournisseur, PDF joint) — voir ouvrirEnvoiFactureCli() /
          ouvrirEnvoiCommande() / envoyerEmailDepuisModal(). Placée hors des
          onglets pour rester visible quel que soit l'onglet actif. L'email
          ne part jamais tant qu'on n'a pas validé son contenu ici. */}
      {envoiEmailModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(23,24,26,0.4)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14 }}>
          <div style={{ background: colors.surface, padding: 28, width: 520, maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', boxSizing: 'border-box', border: '1px solid ' + colors.line }}>
            <h3 style={{ margin: '0 0 20px', fontSize: 16, fontWeight: 600 }}>
              {envoiEmailModal.type === 'facture_cli' ? 'Envoyer la facture par email' : 'Envoyer la commande par email'}
            </h3>

            {envoiEmailError && (
              <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 14, fontSize: 13 }}>
                {envoiEmailError}
              </div>
            )}

            {/* Sélecteur de destinataires — construit à partir de l'email
                principal du client et de ses contacts (client_contacts,
                voir Clients.jsx), pour pouvoir cocher plusieurs personnes
                d'un coup plutôt que d'être limité à un seul email. Chaque
                case cochée ajoute/retire son adresse du champ "À"
                ci-dessous, qui reste éditable en texte libre (adresses
                séparées par une virgule) pour toute autre adresse. */}
            {envoiEmailModal.destinatairesDisponibles?.length > 0 && (
              <div style={{ marginBottom: 10 }}>
                <label style={fieldLabel}>Destinataires</label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 5 }}>
                  {envoiEmailModal.destinatairesDisponibles.map(d => {
                    const selectionnes = envoiEmailModal.to.split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
                    const coche = selectionnes.includes(d.email.toLowerCase())
                    return (
                      <label key={d.email} style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, cursor: 'pointer' }}>
                        <input type="checkbox" checked={coche} onChange={() => toggleDestinataireEmail(d.email)} style={{ cursor: 'pointer' }} />
                        <span style={{ color: colors.ink }}>{d.label}</span>
                        <span style={{ color: colors.inkFaint }}>— {d.email}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            )}

            <label style={fieldLabel}>À{envoiEmailModal.destinatairesDisponibles?.length > 0 ? ' (ou autre adresse, séparée par une virgule)' : ''}</label>
            <input value={envoiEmailModal.to} onChange={e => setEnvoiEmailModal(p => ({ ...p, to: e.target.value }))}
              style={{ ...inputUnderline, marginBottom: 14 }} />

            <label style={fieldLabel}>Objet</label>
            <input value={envoiEmailModal.subject} onChange={e => setEnvoiEmailModal(p => ({ ...p, subject: e.target.value }))}
              style={{ ...inputUnderline, marginBottom: 14 }} />

            <label style={fieldLabel}>Message</label>
            <textarea value={envoiEmailModal.body} onChange={e => setEnvoiEmailModal(p => ({ ...p, body: e.target.value }))} rows={9}
              style={{ ...inputUnderline, marginBottom: 10, resize: 'vertical' }} />

            {envoiEmailModal.attachment && (
              <div style={{ fontSize: 12, color: colors.inkMuted, marginBottom: 20 }}>
                Pièce jointe : {envoiEmailModal.attachment.name}
              </div>
            )}

            <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
              <button onClick={creerBrouillonEmailDepuisModal} disabled={envoiEmailBusy || envoiEmailDraftBusy || !envoiEmailModal.to} style={quietLink}>
                {envoiEmailDraftBusy ? 'Création du brouillon...' : 'ou créer un brouillon dans Outlook'}
              </button>
              <div style={{ display: 'flex', gap: 10 }}>
                <button onClick={() => setEnvoiEmailModal(null)} disabled={envoiEmailBusy} style={btnGhost}>Annuler</button>
                <button onClick={envoyerEmailDepuisModal} disabled={envoiEmailBusy || envoiEmailDraftBusy || !envoiEmailModal.to} style={btnPrimary}>
                  {envoiEmailBusy ? 'Envoi...' : 'Envoyer'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modale "Relancer" (facture client en retard) — voir
          src/lib/useRelance.js et components/ModalRelance.jsx, partagée
          avec le Dashboard et la page "Factures clients". */}
      <ModalRelance {...relance} />

      {/* Aperçu visuel PDF (devis / commande / facture client) — placée hors
          des onglets pour rester accessible depuis l'en-tête (devis) comme
          depuis n'importe quel onglet. Voir pdfPreview / previewDoc. */}
      {pdfPreview && (
        <PdfPreviewModal
          titre={pdfPreview.titre}
          doc={previewDoc}
          url={pdfPreview.tipo === 'fichier' ? pdfPreview.url : undefined}
          lang={pdfPreview.lang}
          onLangChange={pdfPreview.tipo === 'fichier' ? undefined : lang => setPdfPreview(p => ({ ...p, lang }))}
          onTelecharger={telechargerApercu}
          onEnvoyer={pdfPreview.onEnvoyer}
          onClose={() => setPdfPreview(null)}
        />
      )}

      {/* Onglets */}
      <div style={{ background: colors.surface, borderBottom: '1px solid ' + colors.line, display: 'flex', paddingLeft: 16, overflowX: 'auto', flexShrink: 0 }}>
        {TABS.map(t => (
          <button key={t.id} onClick={() => {
              setTab(t.id); setShowForm(false); setError('')
              // Vide la sélection de lignes en quittant l'onglet Lignes,
              // pour ne pas retrouver une sélection obsolète (voire des id
              // de lignes qui n'existent plus) en y revenant plus tard.
              if (t.id !== 'lignes') setLignesSelectionnees(new Set())
            }}
            style={{ padding: '11px 16px', border: 'none', background: 'none', cursor: 'pointer', fontSize: 13, whiteSpace: 'nowrap', fontFamily: fonts.display,
              fontWeight: tab === t.id ? 600 : 400, color: tab === t.id ? colors.ink : colors.inkFaint,
              borderBottom: tab === t.id ? '2px solid ' + colors.ink : '2px solid transparent' }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* Contenu */}
      <div style={{ flex: 1, overflow: 'auto', padding: isMobile ? 14 : 24 }}>

        {/* ── INFOS ── */}
        {tab === 'infos' && (
          <div style={{ maxWidth: 720 }}>
            <div style={{ background: colors.surface, border: '1px solid ' + colors.line }}>
              <div style={{ padding: '16px 20px', borderBottom: '1px solid ' + colors.line, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={sectionTitle}>Informations du projet</div>
                {!editInfos && (
                  <button onClick={() => { setEditInfos(true); setInfosError(''); setFormInfos({ nom: projet.nom, client_id: projet.client_id || '', contact_id: projet.contact_id || '', ...('batiment_id' in projet ? { batiment_id: projet.batiment_id || '' } : {}), statut: projet.statut, surface: projet.surface || '', adresse_chantier: projet.adresse_chantier || '', date_debut: projet.date_debut || '', date_fin_prevue: projet.date_fin_prevue || '', notes: projet.notes || '', acces_livraison: projet.acces_livraison || '', taux_tva: projet.taux_tva ?? 20, numero_bon_commande_client: projet.numero_bon_commande_client || '' }); fetchContactsEdit(projet.client_id) }}
                    style={quietLink}>Modifier</button>
                )}
              </div>
              {/* Créateur du projet — voir sql/projet_createur_migration.sql
                  (created_by_email, renseigné automatiquement à la création
                  et rétro-rempli depuis l'historique pour les projets déjà
                  existants). Simple ligne d'info, pas éditable ici. */}
              {projet.created_by_email && (
                <div style={{ padding: '8px 20px', borderBottom: '1px solid ' + colors.line, fontSize: 11, color: colors.inkFaint }}>
                  Créé par {projet.created_by_email}{projet.created_at ? ' le ' + fmtDate(projet.created_at) : ''}
                </div>
              )}

              {/* Bandeau progression */}
            {projet.statut === 'Perdu' ? (
              <div style={{ borderLeft: '2px solid ' + colors.danger, padding: '16px 20px', margin: '0 0 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ fontSize: 13, color: colors.ink }}>
                  Ce devis/projet a été marqué comme <strong>perdu</strong> — il est sorti du flux actif.
                </div>
                <button onClick={reactiverProjetPerdu} style={quietLink}>
                  Réactiver (repasser en Brouillon)
                </button>
              </div>
            ) : enStandby(projet) ? (
              <div style={{ borderLeft: '2px solid ' + statutProjetMarker[statutAffiche(projet)], padding: '16px 20px', margin: '0 0 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ fontSize: 13, color: colors.ink }}>
                  Projet en <strong>standby</strong> depuis le {fmtDate(projet.standby_depuis)}. Il reprendra à l'étape « {projet.statut} ».
                </div>
                <button onClick={() => changerStandby(false)} disabled={standbyBusy} style={quietLink}>
                  Reprendre le projet
                </button>
              </div>
            ) : (() => {
              const flux = ['Brouillon', 'Devis envoyé', 'Devis signé', 'En cours', 'Finalisation', 'Clôturé']
              const currentIdx = flux.indexOf(projet.statut)
              const nextStatut = flux[currentIdx + 1]
              const prevStatut = flux[currentIdx - 1]

              // Descriptions des preuves requises
              const preuves = {
                'Devis signé': { label: 'Uploader le devis signé', type: 'upload' },
                'En cours': { label: 'Renseigner la date de début de chantier', type: 'date' },
                'Finalisation': { label: 'Toutes les commandes doivent être en statut "Validée" et le projet doit être facturé à 100 % au client', type: 'auto' },
                'Clôturé': { label: 'Toutes les commandes doivent être validées, toutes les factures clients "Payées", et chaque commande validée doit avoir une facture fournisseur enregistrée et "Payée"', type: 'auto' },
              }

              async function validerEtape() {
                setValidationError('')
                setValidating(true)
                const preuve = preuves[nextStatut]
                let documentSigne = null

                if (preuve?.type === 'upload') {
                  if (!validationDoc) { setValidationError('Veuillez uploader le devis signé.'); setValidating(false); return }
                  const fileName = Date.now() + '_' + validationDoc.name.replace(/[^a-zA-Z0-9._-]/g, '_')
                  documentSigne = 'projets/' + id + '/officiels/' + fileName
                  const { error: uploadError } = await supabase.storage.from('documents').upload(documentSigne, validationDoc)
                  if (uploadError) { setValidationError('Erreur upload : ' + uploadError.message); setValidating(false); return }
                  // Rafraîchir les docs officiels
                  const { data: newDocs } = await supabase.storage.from('documents').list('projets/' + id + '/officiels')
                  setDocuments(prev => ({ ...prev, officiels: newDocs || [] }))
                }

                if (preuve?.type === 'date') {
                  if (!validationDate) { setValidationError('Veuillez renseigner la date de début.'); setValidating(false); return }
                  const { error: dateError } = await supabase.from('projets').update({ date_debut: validationDate }).eq('id', id)
                  if (dateError) { setValidationError('Erreur : ' + dateError.message); setValidating(false); return }
                  setProjet(prev => ({ ...prev, date_debut: validationDate }))
                }

                if (preuve?.type === 'auto' && nextStatut === 'Finalisation') {
                  const cmdNonValidees = commandes.filter(c => c.statut !== 'Validée' && c.statut !== 'Annulée')
                  if (cmdNonValidees.length > 0) { setValidationError(cmdNonValidees.length + ' commande(s) ne sont pas encore en statut "Validée".'); setValidating(false); return }
                  // Le projet doit être facturé à 100 % au client avant de
                  // passer en finalisation (peu importe que les factures
                  // soient déjà payées — ça, c'est la condition pour passer
                  // en "Clôturé" juste après) — mais une facture encore "À
                  // envoyer" ne compte pas : tant qu'elle n'est pas sortie,
                  // le client n'a rien reçu (voir totalFcliEnvoyees plus
                  // haut). Tolérance d'un centime pour les arrondis.
                  // totalVenteGlobal (net de remise exceptionnelle, voir plus
                  // haut) et non plus projet.montant_ht (brut) — sinon, avec
                  // une remise active, ce garde-fou exigeait de facturer un
                  // montant que le client ne doit plus, bloquant le passage
                  // en finalisation indéfiniment.
                  // Base : le montant signé en vigueur (montantFacturable,
                  // voir lib/avenants.js) — un avenant pas encore validé ne
                  // compte pas, et bloque le passage tant qu'il est en
                  // attente (demande de Louis : ne pas se perdre dans le
                  // suivi des plus/moins-values).
                  if (avenantEnAttente) { setValidationError('Un avenant (' + fmt(comparaisonAvenant.ecart) + ') attend sa validation dans l\'onglet Lignes : valide-le avant de passer en finalisation.'); setValidating(false); return }
                  const resteAFacturer = Math.round((montantFacturable - totalFcliEnvoyees) * 100) / 100
                  if (resteAFacturer > 0.01) { setValidationError('Il reste ' + fmt(resteAFacturer) + ' à facturer au client avant de pouvoir passer en finalisation.'); setValidating(false); return }
                }

                if (preuve?.type === 'auto' && nextStatut === 'Clôturé') {
                  if (avenantEnAttente) { setValidationError('Un avenant (' + fmt(comparaisonAvenant.ecart) + ') attend sa validation dans l\'onglet Lignes : valide-le avant de clôturer le projet.'); setValidating(false); return }
                  // Re-vérifié ici aussi (pas seulement à l'entrée en
                  // Finalisation) : une commande a pu être ajoutée, ou
                  // repassée en Brouillon, après coup — voir le commentaire
                  // de ce même contrôle dans la branche "Finalisation"
                  // ci-dessus.
                  const cmdNonValidees = commandes.filter(c => c.statut !== 'Validée' && c.statut !== 'Annulée')
                  if (cmdNonValidees.length > 0) { setValidationError(cmdNonValidees.length + ' commande(s) ne sont pas encore en statut "Validée".'); setValidating(false); return }

                  const factCliNonPayees = facturesCli.filter(f => f.statut !== 'Payée')
                  if (factCliNonPayees.length > 0) { setValidationError(factCliNonPayees.length + ' facture(s) client ne sont pas encore "Payées".'); setValidating(false); return }

                  // Demandé par Louis : un projet a pu être clôturé alors que
                  // des factures fournisseurs n'étaient ni reçues ni payées —
                  // il n'y avait jusqu'ici aucun contrôle sur les factures_frs
                  // à cette étape (seulement sur les factures clients). Deux
                  // vérifications : toutes les factures fournisseurs déjà
                  // enregistrées doivent être "Payées", ET chaque commande
                  // validée doit avoir au moins une facture fournisseur
                  // enregistrée (sans quoi elle a pu ne jamais être reçue/
                  // saisie — l'ERP n'a pas d'autre moyen de le savoir que la
                  // présence d'une facture_frs liée, voir STATUTS_FFRS plus
                  // haut, il n'y a pas d'état "reçue" séparé).
                  const factFrsNonPayees = facturesFrs.filter(f => f.statut !== 'Payée')
                  if (factFrsNonPayees.length > 0) { setValidationError(factFrsNonPayees.length + ' facture(s) fournisseur ne sont pas encore "Payées".'); setValidating(false); return }

                  const cmdSansFactureFrs = commandes.filter(c => c.statut === 'Validée' && !facturesFrs.some(f => f.commande_id === c.id))
                  if (cmdSansFactureFrs.length > 0) { setValidationError(cmdSansFactureFrs.length + ' commande(s) validée(s) n\'ont encore aucune facture fournisseur enregistrée.'); setValidating(false); return }
                }

                const { error: statutError } = await supabase.from('projets').update({ statut: nextStatut }).eq('id', id)
                if (statutError) { setValidationError('Erreur : ' + statutError.message); setValidating(false); return }
                setProjet(prev => ({ ...prev, statut: nextStatut }))
                if (nextStatut === 'Devis signé') await enregistrerDevisSigne(documentSigne)
                setShowValidation(false)
                setValidationDoc(null)
                setValidationDate('')
                setValidating(false)
              }

              return (
                <>
                {/* Modale de validation */}
                {showValidation && nextStatut && (
                  <div style={{ position: 'fixed', inset: 0, background: 'rgba(23,24,26,0.5)', zIndex: 200, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center' }}>
                    <div style={{ background: colors.surface, padding: isMobile ? 20 : 28, width: isMobile ? '100%' : 460, maxWidth: '100%', maxHeight: isMobile ? '90vh' : 'none', overflow: 'auto', boxSizing: 'border-box', border: '1px solid ' + colors.line }}>
                      <h3 style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 600 }}>Passer à : {nextStatut}</h3>
                      <p style={{ fontSize: 13, color: colors.inkMuted, marginBottom: 20 }}>
                        Pour valider ce changement d'étape, merci de fournir la preuve requise.
                      </p>

                      {validationError && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 14, fontSize: 13 }}>{validationError}</div>}

                      {preuves[nextStatut]?.type === 'upload' && (
                        <div style={{ marginBottom: 16 }}>
                          <label style={fieldLabel}>{preuves[nextStatut].label}</label>
                          <input type="file" accept=".pdf,.jpg,.jpeg,.png"
                            onChange={e => setValidationDoc(e.target.files[0])}
                            style={{ fontSize: 13, fontFamily: fonts.display }} />
                          {validationDoc && <div style={{ fontSize: 12, color: colors.success, marginTop: 6 }}>{validationDoc.name}</div>}
                        </div>
                      )}

                      {preuves[nextStatut]?.type === 'date' && (
                        <div style={{ marginBottom: 16 }}>
                          <label style={fieldLabel}>{preuves[nextStatut].label}</label>
                          <input type="date" value={validationDate} onChange={e => setValidationDate(e.target.value)}
                            style={inputUnderline} />
                        </div>
                      )}

                      {preuves[nextStatut]?.type === 'auto' && (
                        <div style={{ borderLeft: '2px solid ' + colors.line, padding: '8px 14px', marginBottom: 16, fontSize: 13, color: colors.inkMuted }}>
                          {preuves[nextStatut].label}
                        </div>
                      )}

                      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                        <button onClick={() => { setShowValidation(false); setValidationError(''); setValidationDoc(null); setValidationDate('') }} style={btnGhost}>Annuler</button>
                        <button onClick={validerEtape} disabled={validating} style={btnPrimary}>
                          {validating ? '...' : 'Valider'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div style={{ background: colors.surface, borderBottom: '1px solid ' + colors.line, padding: '16px 20px', marginBottom: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: colors.ink }}>Avancement du projet</div>
                    <div style={{ display: 'flex', gap: 18 }}>
                      {prevStatut && (
                        <button onClick={async () => {
                          if (!confirm('Revenir à "' + prevStatut + '" ?')) return
                          const { error } = await supabase.from('projets').update({ statut: prevStatut }).eq('id', id)
                          if (error) { alert('Erreur lors du changement de statut : ' + error.message); return }
                          setProjet(prev => ({ ...prev, statut: prevStatut }))
                        }} style={quietLink}>
                          ← Revenir
                        </button>
                      )}
                      {nextStatut && (
                        <button onClick={() => setShowValidation(true)} style={quietLink}>
                          Passer à : {nextStatut}
                        </button>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 0 }}>
                    {flux.map((s, idx) => {
                      const done = idx <= currentIdx
                      const active = idx === currentIdx
                      return (
                        <div key={s} style={{ display: 'flex', alignItems: 'center', flex: 1 }}>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flex: 1 }}>
                            <div style={{ width: 24, height: 24, background: done ? colors.ink : colors.line, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, border: active ? '2px solid ' + colors.ink : 'none' }}>
                              <span style={{ color: done ? colors.surface : colors.inkFaint }}>{idx + 1}</span>
                            </div>
                            <div style={{ fontSize: 9, color: done ? colors.ink : colors.inkFaint, fontWeight: active ? 700 : 400, marginTop: 4, textAlign: 'center', whiteSpace: 'nowrap' }}>{s}</div>
                          </div>
                          {idx < flux.length - 1 && (
                            <div style={{ height: 1, flex: 0.5, background: idx < currentIdx ? colors.ink : colors.line, marginBottom: 16 }} />
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
                </>
              )
            })()}

            {editInfos ? (
                <div style={{ padding: isMobile ? 14 : 20 }}>
                  {infosError && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 14, fontSize: 13 }}>{infosError}</div>}
                  <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 14, marginBottom: 14 }}>
                    <div style={{ gridColumn: '1 / -1' }}>
                      <label style={fieldLabel}>Nom du projet</label>
                      <input value={formInfos.nom || ''} onChange={e => setFormInfos(p => ({ ...p, nom: e.target.value }))}
                        style={inputUnderline} />
                    </div>
                    <div style={{ gridColumn: '1 / -1' }}>
                      <label style={fieldLabel}>Client</label>
                      <SelecteurClient clients={clientsListe} value={formInfos.client_id || ''} libelleVide="—"
                        onChange={client_id => { setFormInfos(p => ({ ...p, client_id, contact_id: '', ...('batiment_id' in p ? { batiment_id: '' } : {}) })); fetchContactsEdit(client_id) }}
                        onCree={c => setClientsListe(prev => [...prev, c].sort((a, b) => a.nom.localeCompare(b.nom, 'fr')))}
                        inputStyle={inputUnderline} />
                    </div>
                    {/* N'apparaît que si le client a au moins un contact
                        enregistré — permet de choisir/corriger quel
                        interlocuteur est rattaché à CE projet (demandé par
                        Louis, nov. 2026 : un client type ESA a plusieurs
                        personnes côté commercial). Laissé vide, le projet
                        retombe sur le contact principal de la fiche
                        client, comme avant. */}
                    {formInfos.client_id && contactsEditClient.length > 0 && (
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label style={fieldLabel}>Contact</label>
                        <select value={formInfos.contact_id || ''} onChange={e => setFormInfos(p => ({ ...p, contact_id: e.target.value }))}
                          style={{ ...inputUnderline, cursor: 'pointer' }}>
                          <option value=''>— Contact principal du client —</option>
                          {contactsEditClient.map(c => <option key={c.id} value={c.id}>{c.type}{c.nom ? ' — ' + c.nom : ''}</option>)}
                        </select>
                      </div>
                    )}
                    {/* Bâtiment du client (lib/batiments.js). Choisir un
                        bâtiment avec adresse remplit l'adresse de chantier
                        si elle est vide. */}
                    {'batiment_id' in formInfos && formInfos.client_id && (
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label style={fieldLabel}>Bâtiment</label>
                        <SelecteurBatiment batiments={batimentsListe} clientId={formInfos.client_id} value={formInfos.batiment_id}
                          onChange={(batiment_id, b) => setFormInfos(p => ({ ...p, batiment_id, adresse_chantier: p.adresse_chantier || b?.adresse || '' }))}
                          onCree={b => setBatimentsListe(prev => [...prev, b])}
                          inputStyle={inputUnderline} />
                      </div>
                    )}
                    <div>
                      <label style={fieldLabel}>{enStandby(projet) ? 'Statut à la reprise' : 'Statut'}</label>
                      <select value={formInfos.statut || ''} onChange={e => setFormInfos(p => ({ ...p, statut: e.target.value }))}
                        style={{ ...inputUnderline, cursor: 'pointer' }}>
                        {STATUTS_PROJET.map(s => <option key={s}>{s}</option>)}
                      </select>
                    </div>
                    <div>
                      <label style={fieldLabel}>Surface (m²)</label>
                      <input value={formInfos.surface || ''} onChange={e => setFormInfos(p => ({ ...p, surface: e.target.value }))} placeholder="465"
                        style={inputUnderline} />
                    </div>
                    <div>
                      <label style={fieldLabel}>Date début</label>
                      <input type="date" value={formInfos.date_debut || ''} onChange={e => setFormInfos(p => ({ ...p, date_debut: e.target.value }))}
                        style={inputUnderline} />
                    </div>
                    <div>
                      <label style={fieldLabel}>Date fin prévue</label>
                      <input type="date" value={formInfos.date_fin_prevue || ''} onChange={e => setFormInfos(p => ({ ...p, date_fin_prevue: e.target.value }))}
                        style={inputUnderline} />
                    </div>
                    <div>
                      <label style={fieldLabel}>TVA (devis / facture client)</label>
                      <select value={formInfos.taux_tva ?? 20} onChange={e => setFormInfos(p => ({ ...p, taux_tva: parseFloat(e.target.value) }))}
                        style={{ ...inputUnderline, cursor: 'pointer' }}>
                        {TAUX_TVA_OPTIONS.map(tx => <option key={tx} value={tx}>{tx === 0 ? '0 % (non applicable)' : tx + ' %'}</option>)}
                      </select>
                    </div>
                    <div style={{ gridColumn: '1 / -1' }}>
                      <label style={fieldLabel}>Adresse chantier</label>
                      <input value={formInfos.adresse_chantier || ''} onChange={e => setFormInfos(p => ({ ...p, adresse_chantier: e.target.value }))} placeholder="12 rue de la Paix, 75001 Paris"
                        style={inputUnderline} />
                    </div>
                    <div style={{ gridColumn: '1 / -1' }}>
                      <label style={fieldLabel}>Accès / Livraison</label>
                      <input value={formInfos.acces_livraison || ''} onChange={e => setFormInfos(p => ({ ...p, acces_livraison: e.target.value }))} placeholder="Livraison quai nord, accès badge..."
                        style={inputUnderline} />
                    </div>
                    <div style={{ gridColumn: '1 / -1' }}>
                      <label style={fieldLabel}>N° bon de commande client</label>
                      <input value={formInfos.numero_bon_commande_client || ''} onChange={e => setFormInfos(p => ({ ...p, numero_bon_commande_client: e.target.value }))} placeholder="Ex : PO-2026-0142"
                        style={inputUnderline} />
                      <div style={{ fontSize: 11, color: colors.inkFaint, marginTop: 3 }}>Repris automatiquement sur toutes les factures clients générées pour ce projet.</div>
                    </div>
                    <div style={{ gridColumn: '1 / -1' }}>
                      <label style={fieldLabel}>Notes</label>
                      <textarea value={formInfos.notes || ''} onChange={e => setFormInfos(p => ({ ...p, notes: e.target.value }))} rows={3}
                        style={{ ...inputUnderline, resize: 'vertical' }} />
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 10 }}>
                    <button onClick={() => { setEditInfos(false); setInfosError('') }} style={btnGhost}>Annuler</button>
                    <button onClick={saveInfos} style={btnPrimary}>Sauvegarder</button>
                  </div>
                </div>
              ) : (
                <div style={{ padding: isMobile ? 14 : 20 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '14px 32px' }}>
                    {[
                      ['Client', projet.clients?.nom],
                      ['Bâtiment', batimentProjet ? (
                        <button onClick={() => navigate('/batiments/' + batimentProjet.id)} style={{ ...quietLink, fontSize: 14, fontWeight: 500, color: colors.ink }}>{libelleBatiment(batimentProjet)}</button>
                      ) : null],
                      // N'apparaît que si un contact précis est rattaché à
                      // ce projet (voir "Modifier" ci-dessus) — sinon le
                      // projet retombe sur le contact principal du client,
                      // déjà visible dans le bloc juste en dessous.
                      ['Contact', projet.client_contacts ? (projet.client_contacts.type + (projet.client_contacts.nom ? ' — ' + projet.client_contacts.nom : '')) : null],
                      ['Statut', enStandby(projet) ? statutAffiche(projet) + ' (étape : ' + projet.statut + ')' : projet.statut],
                      ['Surface', projet.surface ? projet.surface + ' m²' : null],
                      // Montant signé en vigueur une fois le devis signé
                      // (voir montantFacturable), avec l'avenant en attente
                      // à côté s'il y en a un.
                      [comparaisonAvenant ? 'Montant HT signé' : 'Montant HT', fmt(montantFacturable) + (avenantEnAttente ? ' (avenant en attente : ' + (comparaisonAvenant.ecart > 0 ? '+' : '') + fmt(comparaisonAvenant.ecart) + ')' : '')],
                      // N'apparaît que si une remise exceptionnelle est
                      // active (onglet Lignes) — voir montantRemise plus
                      // haut dans ce composant.
                      ...(montantRemise > 0 ? [['Remise exceptionnelle', (projet.remise_type === 'montant' ? fmt(projet.remise_valeur) : (projet.remise_valeur || 0) + ' %') + ' (−' + fmt(montantRemise) + ')']] : []),
                      ['TVA', (projet.taux_tva ?? 20) === 0 ? '0 % (non applicable)' : (projet.taux_tva ?? 20) + ' %'],
                      ['Date début', fmtDate(projet.date_debut)],
                      ['Date fin prévue', fmtDate(projet.date_fin_prevue)],
                      ['Adresse chantier', projet.adresse_chantier],
                      ['Accès / Livraison', projet.acces_livraison],
                      ['N° bon de commande client', projet.numero_bon_commande_client],
                    ].map(([label, value]) => value ? (
                      <div key={label}>
                        <div style={fieldLabel}>{label}</div>
                        <div style={{ fontSize: 14, color: colors.ink, fontWeight: 500 }}>{value}</div>
                      </div>
                    ) : null)}
                  </div>
                  {projet.notes && (
                    <div style={{ marginTop: 16, padding: '10px 14px', borderLeft: '2px solid ' + colors.line, fontSize: 13, color: colors.inkMuted }}>
                      {projet.notes}
                    </div>
                  )}
                  {projet.clients && (() => {
                    // Si un contact précis est rattaché à ce projet (voir
                    // "Modifier" ci-dessus), c'est son nom/email/téléphone
                    // qui priment sur ceux de la fiche client — c'est
                    // justement le but de pouvoir en choisir un (demandé
                    // par Louis, nov. 2026). L'adresse reste toujours
                    // celle du client (jamais saisie par contact).
                    const contact = projet.client_contacts
                    const email = contact?.email || projet.clients.email
                    const telephone = contact?.telephone || projet.clients.telephone
                    return (
                      <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid ' + colors.line, fontSize: 13 }}>
                        <div style={{ fontWeight: 600, marginBottom: 4 }}>
                          {projet.clients.nom}{contact?.nom ? ' — ' + contact.nom : ''}
                        </div>
                        {email && <div style={{ color: colors.inkMuted }}>{email}</div>}
                        {telephone && <div style={{ color: colors.inkMuted }}>{telephone}</div>}
                        {projet.clients.adresse && <div style={{ color: colors.inkMuted }}>{projet.clients.adresse}</div>}
                      </div>
                    )
                  })()}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── LIGNES ── */}
        {tab === 'lignes' && (
          <div>
            {/* Devis signé : suivi des avenants (plus/moins-values) — voir
                lib/avenants.js et components/SuiviAvenants.jsx. */}
            <SuiviAvenants
              comparaison={comparaisonAvenant}
              avenants={avenants}
              prochainNumero={(referenceSignee?.numero ?? 0) + 1}
              lignesNonSauvegardees={Object.keys(lignesEditees).length}
              isMobile={isMobile}
              onApercuAvenant={ouvrirApercuAvenant}
              onApercuDocument={a => ouvrirApercuFichier(a.numero === 0 ? 'Devis signé' : 'Avenant n°' + a.numero + ' signé', a.fichier_path)}
              onValider={validerAvenant}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ fontSize: 15, fontWeight: 600 }}>
                Lignes du projet
                {lignes.length > 0 && <span style={{ marginLeft: 8, fontSize: 13, color: colors.inkMuted, fontWeight: 400 }}>{lots.length} lots · {lignes.filter(l => l.type === 'ligne').length} lignes</span>}
              </div>
              <div style={{ display: 'flex', gap: 18, alignItems: 'center' }}>
                <button onClick={() => setShowAddLot(!showAddLot)} style={quietLink}>
                  + Nouveau lot
                </button>
                <button onClick={() => setShowAddLigne(!showAddLigne)} style={quietLink}>
                  + Ligne manuelle
                </button>
                {/* Remise exceptionnelle sur le total du devis — évite
                    d'ajouter une ligne négative à chaque fois (demandé par
                    Louis). Voir ouvrirRemise()/enregistrerRemise() et le
                    panneau juste en dessous de ce header. */}
                <button onClick={() => (showRemise ? setShowRemise(false) : ouvrirRemise())}
                  style={{ ...quietLink, color: projet.remise_active ? colors.success : quietLink.color, borderBottomColor: projet.remise_active ? colors.success : quietLink.borderBottomColor }}>
                  Remise exceptionnelle{projet.remise_active ? ' (−' + fmt(montantRemise) + ')' : ''}
                </button>
                <label style={{ ...btnPrimarySmall, display: 'flex', alignItems: 'center', gap: 6 }}>
                  {importing ? 'Import...' : 'Importer Excel'}
                  <input type="file" accept=".xlsx,.xls" style={{ display: 'none' }} onChange={handleImportLignes} />
                </label>
              </div>
            </div>

            {showRemise && (
              <div style={{ background: colors.surface, border: '1px solid ' + colors.line, padding: 20, marginBottom: 16 }}>
                <h4 style={{ margin: '0 0 14px', fontSize: 14, fontWeight: 600 }}>Remise exceptionnelle</h4>
                {remiseError && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>{remiseError}</div>}
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: colors.ink, cursor: 'pointer', marginBottom: 14 }}>
                  <input type="checkbox" checked={formRemise.active} onChange={e => setFormRemise(p => ({ ...p, active: e.target.checked }))} />
                  Appliquer une remise exceptionnelle sur le total du devis
                </label>
                {formRemise.active && (<>
                  <div style={{ display: 'flex', gap: 18, marginBottom: 14 }}>
                    {[{ id: 'pourcentage', label: '% du total' }, { id: 'montant', label: 'Montant €' }].map(o => (
                      <button key={o.id} type="button" onClick={() => setFormRemise(p => ({ ...p, type: o.id }))}
                        style={{ background: 'none', border: 'none', padding: '0 0 3px', borderBottom: '1px solid ' + (formRemise.type === o.id ? colors.ink : 'transparent'),
                          color: formRemise.type === o.id ? colors.ink : colors.inkMuted, cursor: 'pointer', fontSize: 12, fontFamily: fonts.display, fontWeight: formRemise.type === o.id ? 600 : 400 }}>
                        {o.label}
                      </button>
                    ))}
                  </div>
                  <div style={{ maxWidth: 220, marginBottom: 14 }}>
                    <label style={fieldLabel}>{formRemise.type === 'montant' ? 'Montant de la remise (€)' : 'Pourcentage de remise (%)'}</label>
                    <input type="number" min="0" max={formRemise.type === 'pourcentage' ? 100 : undefined} step="0.01"
                      value={formRemise.valeur} onChange={e => setFormRemise(p => ({ ...p, valeur: e.target.value }))}
                      placeholder={formRemise.type === 'montant' ? 'Ex. 500' : 'Ex. 5'} style={inputUnderline} />
                  </div>
                  {formRemise.valeur !== '' && !isNaN(parseFloat(formRemise.valeur)) && (() => {
                    const m = montantRemiseProjet({ remise_active: true, remise_type: formRemise.type, remise_valeur: parseFloat(formRemise.valeur) }, totalVenteGlobalBrut)
                    return (
                      <div style={{ fontSize: 12, color: colors.success, marginBottom: 14, fontWeight: 500 }}>
                        → Remise : −{fmt(m)} · Total net : {fmt(totalVenteGlobalBrut - m)}
                      </div>
                    )
                  })()}
                </>)}
                <div style={{ display: 'flex', gap: 10 }}>
                  <button onClick={() => { setShowRemise(false); setRemiseError('') }} style={btnGhost}>Annuler</button>
                  <button onClick={enregistrerRemise} disabled={savingRemise} style={btnPrimary}>
                    {savingRemise ? 'Enregistrement...' : 'Enregistrer'}
                  </button>
                </div>
              </div>
            )}

            {importError && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '10px 14px', marginBottom: 16, fontSize: 13 }}>{importError}</div>}

            {/* Barre d'action groupée — apparaît dès qu'au moins une ligne
                est cochée (checkbox dans la colonne N° de chaque tableau
                ci-dessous). Suppression groupée en un seul appel plutôt
                qu'un clic sur ✕ par ligne ; "Coefficient" pour changer le
                coefficient de tout un lot d'un coup (cocher "tout
                sélectionner" dans son en-tête) — voir modifierCoeffSelection. */}
            {lignesSelectionnees.size > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderLeft: '2px solid ' + colors.focus, padding: '9px 14px', marginBottom: 16, position: 'sticky', top: 0, zIndex: 5, background: colors.bg }}>
                <span style={{ fontSize: 13, color: colors.ink, fontWeight: 500 }}>
                  {lignesSelectionnees.size} ligne{lignesSelectionnees.size > 1 ? 's' : ''} sélectionnée{lignesSelectionnees.size > 1 ? 's' : ''}
                </span>
                <div style={{ display: 'flex', gap: 18 }}>
                  <button onClick={() => setLignesSelectionnees(new Set())} style={quietLink}>
                    Annuler
                  </button>
                  <button onClick={() => { setCoeffLotValeur(''); setCoeffLotError(''); setCoeffLotOuvert(true) }} style={quietLink}>
                    Coefficient
                  </button>
                  <button onClick={() => setConfirmSuppressionLignesOuvert(true)} style={{ ...quietLink, color: colors.danger, borderBottomColor: colors.danger }}>
                    Supprimer
                  </button>
                </div>
              </div>
            )}

            {/* Modification groupée du coefficient — voir
                modifierCoeffSelection. Modale "maison", pas de
                window.prompt() (même raison que confirmDupliquerOuvert plus
                haut : une fois une boîte navigateur fermée, les suivantes
                sont silencieusement bloquées). */}
            {coeffLotOuvert && (
              <div style={{ position: 'fixed', inset: 0, background: 'rgba(23,24,26,0.4)', zIndex: 200, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: 14 }}>
                <div style={{ background: colors.surface, padding: isMobile ? 20 : 28, width: isMobile ? '100%' : 420, maxWidth: '100%', boxSizing: 'border-box', border: '1px solid ' + colors.line }}>
                  <h3 style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 600 }}>
                    Coefficient — {lignesSelectionnees.size} ligne{lignesSelectionnees.size > 1 ? 's' : ''}
                  </h3>
                  <p style={{ fontSize: 13, color: colors.inkMuted, marginBottom: 18 }}>
                    Le prix de vente et le total de chaque ligne sont recalculés à partir de son prix d'achat actuel × ce coefficient. Les lignes Honoraire (sans achat) ne sont pas concernées.
                  </p>
                  {coeffLotError && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>{coeffLotError}</div>}
                  <input type="number" min="0" step="0.01" autoFocus value={coeffLotValeur} onChange={e => setCoeffLotValeur(e.target.value)}
                    placeholder="Ex. 1.30" style={{ ...inputUnderline, marginBottom: 20 }} />
                  <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                    <button onClick={() => setCoeffLotOuvert(false)} disabled={coeffLotBusy} style={btnGhost}>Annuler</button>
                    <button onClick={() => modifierCoeffSelection(coeffLotValeur)} disabled={coeffLotBusy}
                      style={{ ...btnPrimary, cursor: coeffLotBusy ? 'default' : 'pointer', opacity: coeffLotBusy ? 0.7 : 1 }}>
                      {coeffLotBusy ? 'Application...' : 'Appliquer'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Confirmation "maison" (voir confirmDupliquerOuvert plus haut
                pour la même logique anti-Safari) avant suppression groupée. */}
            {confirmSuppressionLignesOuvert && (
              <div style={{ position: 'fixed', inset: 0, background: 'rgba(23,24,26,0.4)', zIndex: 200, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: 14 }}>
                <div style={{ background: colors.surface, padding: isMobile ? 20 : 28, width: isMobile ? '100%' : 460, maxWidth: '100%', boxSizing: 'border-box', border: '1px solid ' + colors.line }}>
                  <h3 style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 600 }}>Supprimer {lignesSelectionnees.size} ligne{lignesSelectionnees.size > 1 ? 's' : ''} ?</h3>
                  <p style={{ fontSize: 13, color: colors.inkMuted, marginBottom: 20 }}>
                    Les lignes sélectionnées seront supprimées (récupérables depuis la Corbeille pendant 30 jours).
                  </p>
                  <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                    <button onClick={() => setConfirmSuppressionLignesOuvert(false)} disabled={suppressionLignesBusy} style={btnGhost}>
                      Annuler
                    </button>
                    <button onClick={supprimerLignesSelectionnees} disabled={suppressionLignesBusy}
                      style={{ background: colors.danger, color: colors.surface, border: 'none', padding: '9px 16px', fontSize: 13, fontFamily: fonts.display, cursor: 'pointer', fontWeight: 500, opacity: suppressionLignesBusy ? 0.7 : 1 }}>
                      {suppressionLignesBusy ? 'Suppression...' : 'Supprimer'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Formulaire nouveau lot — saisie libre (catégorie uniquement,
                le N° est automatique, voir renumeroterLots), utile quand le
                projet n'a pas encore de lots (ex. pas d'import Excel) et
                qu'il n'y a donc rien à choisir dans le menu déroulant
                "N° Lot" du formulaire de ligne. */}
            {showAddLot && (
              <div style={{ background: colors.surface, border: '1px solid ' + colors.line, padding: 20, marginBottom: 16 }}>
                <h4 style={{ margin: '0 0 14px', fontSize: 14, fontWeight: 600 }}>Nouveau lot — N° {prochainNumeroLot(lignes)} (automatique)</h4>
                {lotError && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>{lotError}</div>}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 12, marginBottom: 12 }}>
                  <div>
                    <label style={fieldLabel}>Catégorie *</label>
                    <input value={formLot.categorie} onChange={e => setFormLot(p => ({ ...p, categorie: e.target.value }))} placeholder="Ex. Électricité"
                      style={inputUnderline} />
                  </div>
                  <div>
                    <label style={fieldLabel}>Descriptif</label>
                    <input value={formLot.descriptif} onChange={e => setFormLot(p => ({ ...p, descriptif: e.target.value }))} placeholder="Optionnel"
                      style={inputUnderline} />
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                  <button onClick={() => { setShowAddLot(false); setLotError(''); setFormLot({ categorie: '', descriptif: '' }) }} style={btnGhost}>Annuler</button>
                  <button onClick={ajouterLot} disabled={savingLot} style={btnPrimary}>
                    {savingLot ? 'Création...' : 'Créer le lot'}
                  </button>
                </div>
              </div>
            )}

            {/* Formulaire ajout ligne manuelle */}
            {showAddLigne && (
              <div style={{ background: colors.surface, border: '1px solid ' + colors.line, padding: 20, marginBottom: 16 }}>
                <h4 style={{ margin: '0 0 14px', fontSize: 14, fontWeight: 600 }}>Nouvelle ligne</h4>
                {ligneError && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>{ligneError}</div>}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, marginBottom: 12 }}>
                  <div>
                    <label style={fieldLabel}>N° Lot</label>
                    <select value={formLigne.lot} onChange={e => setFormLigne(p => ({ ...p, lot: e.target.value }))}
                      style={{ ...inputUnderline, cursor: 'pointer' }}>
                      <option value=''>— Sans lot —</option>
                      {lots.map(l => <option key={l.numero} value={l.numero}>LOT {l.numero} — {l.categorie}</option>)}
                    </select>
                  </div>
                  <div style={{ gridColumn: '2 / -1' }}>
                    <label style={fieldLabel}>Désignation *</label>
                    <input value={formLigne.descriptif} onChange={e => setFormLigne(p => ({ ...p, descriptif: e.target.value }))}
                      placeholder="Description de la prestation"
                      style={inputUnderline} />
                  </div>
                  <div>
                    <label style={fieldLabel}>Unité</label>
                    <input value={formLigne.unite} onChange={e => setFormLigne(p => ({ ...p, unite: e.target.value }))} placeholder="m², ens, U..."
                      style={inputUnderline} />
                  </div>
                  <div>
                    <label style={fieldLabel}>Quantité</label>
                    <input type="number" min="0" value={formLigne.qte} onChange={e => setFormLigne(p => ({ ...p, qte: e.target.value }))} placeholder="1"
                      style={inputUnderline} />
                  </div>
                  {formLigne.nature === 'honoraire' ? (
                    <div>
                      <label style={fieldLabel}>Prix de vente HT (€) — sans achat</label>
                      <input type="number" min="0" value={formLigne.prix_vente_ht} onChange={e => setFormLigne(p => ({ ...p, prix_vente_ht: e.target.value }))} placeholder="0"
                        style={inputUnderline} />
                    </div>
                  ) : (<>
                    <div>
                      <label style={fieldLabel}>Prix achat HT (€)</label>
                      <input type="number" min="0" value={formLigne.prix_achat_ht} onChange={e => setFormLigne(p => ({ ...p, prix_achat_ht: e.target.value }))} placeholder="0"
                        style={inputUnderline} />
                    </div>
                    <div>
                      <label style={fieldLabel}>Coefficient</label>
                      <input type="number" min="0" value={formLigne.coeff} onChange={e => setFormLigne(p => ({ ...p, coeff: e.target.value }))} placeholder="1.30"
                        style={inputUnderline} />
                    </div>
                  </>)}
                  <div>
                    <label style={fieldLabel}>Nature</label>
                    <select value={formLigne.nature} onChange={e => setFormLigne(p => ({ ...p, nature: e.target.value }))}
                      style={{ ...inputUnderline, cursor: 'pointer' }}>
                      {NATURE_LIGNE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </div>
                </div>
                {/* Preview du prix vente */}
                {formLigne.nature === 'honoraire' ? (
                  formLigne.prix_vente_ht && (
                    <div style={{ fontSize: 12, color: colors.success, marginBottom: 12, fontWeight: 500 }}>
                      → Prix vente HT : {parseFloat(formLigne.prix_vente_ht).toFixed(2)} €
                      {formLigne.qte ? ` · Total : ${(parseFloat(formLigne.qte) * parseFloat(formLigne.prix_vente_ht)).toFixed(2)} €` : ''} · sans achat (honoraire)
                    </div>
                  )
                ) : (
                  formLigne.prix_achat_ht && formLigne.coeff && (
                    <div style={{ fontSize: 12, color: colors.success, marginBottom: 12, fontWeight: 500 }}>
                      → Prix vente HT : {(parseFloat(formLigne.prix_achat_ht) * parseFloat(formLigne.coeff)).toFixed(2)} €
                      {formLigne.qte ? ` · Total : ${(parseFloat(formLigne.qte) * parseFloat(formLigne.prix_achat_ht) * parseFloat(formLigne.coeff)).toFixed(2)} €` : ''}
                    </div>
                  )
                )}
                <div style={{ display: 'flex', gap: 10 }}>
                  <button onClick={() => setShowAddLigne(false)} style={btnGhost}>Annuler</button>
                  <button onClick={ajouterLigne} disabled={savingLigne} style={btnPrimary}>
                    {savingLigne ? '...' : '+ Ajouter'}
                  </button>
                </div>
              </div>
            )}

            {/* Sélecteur de mode de calcul */}
            <div style={{ display: 'flex', gap: 18, marginBottom: 16, alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: colors.inkMuted, fontWeight: 500 }}>Mode de calcul :</span>
              {[
                { id: 'achat_coeff', label: 'Achat × Coeff → Vente' },
                { id: 'vente_coeff', label: 'Vente ÷ Coeff → Achat' },
                { id: 'achat_vente', label: 'Vente ÷ Achat → Coeff' },
              ].map(m => (
                <button key={m.id} onClick={() => setModeCalc(m.id)}
                  style={{ background: 'none', border: 'none', padding: '0 0 3px', borderBottom: '1px solid ' + (modeCalc === m.id ? colors.ink : 'transparent'),
                    color: modeCalc === m.id ? colors.ink : colors.inkMuted,
                    cursor: 'pointer', fontSize: 12, fontFamily: fonts.display, fontWeight: modeCalc === m.id ? 600 : 400 }}>
                  {m.label}
                </button>
              ))}
            </div>

            {Object.keys(lignesEditees).length > 0 && (
              <div style={{ borderLeft: '2px solid ' + colors.warning, padding: '10px 14px', marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <span style={{ fontSize: 13, color: colors.ink, fontWeight: 500 }}>{Object.keys(lignesEditees).length} ligne(s) modifiée(s) non sauvegardée(s)</span>
                <div style={{ display: 'flex', gap: 18 }}>
                  <button onClick={() => { setLignesEditees({}); setResetDescriptifsToken(t => t + 1) }} style={quietLink}>Annuler</button>
                  <button onClick={saveLignes} disabled={savingLignes} style={quietLink}>
                    {savingLignes ? 'Sauvegarde...' : 'Sauvegarder'}
                  </button>
                </div>
              </div>
            )}

            {lignes.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '60px 20px', color: colors.inkFaint, borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line }}>
                <div style={{ fontSize: 15, fontWeight: 500, marginBottom: 6, color: colors.ink }}>Aucune ligne</div>
                <div style={{ fontSize: 13 }}>Importe ton Excel (même format que le devis)</div>
              </div>
            ) : (<>
              {/* Récap global */}
              {(() => {
                // totalVenteGlobal/totalAchatGlobal/montantRemise déjà
                // calculés plus haut dans ce composant (totalVenteGlobal est
                // net de la remise exceptionnelle éventuelle).
                const margeGlobal = totalVenteGlobal - totalAchatGlobal
                const tauxGlobal = totalVenteGlobal > 0 ? ((margeGlobal / totalVenteGlobal) * 100).toFixed(1) : 0
                // Coefficient (Vente ÷ Achat) sur l'ensemble du projet —
                // même logique que le mode "Vente ÷ Achat → Coeff" d'une
                // ligne (voir calculerLigne, lib/calculs.js), affiché juste
                // après le taux de marge (et non plus dans une case à part)
                // pour lever l'ambiguïté marge sur vente / taux de marque.
                const coeffGlobal = totalAchatGlobal > 0 ? (totalVenteGlobal / totalAchatGlobal).toFixed(2) : '—'
                const tiles = [
                  { label: 'Total Vente HT', value: totalVenteGlobal, color: colors.success },
                  // N'apparaît que si une remise exceptionnelle est active
                  // (bouton du même nom ci-dessus).
                  ...(montantRemise > 0 ? [{ label: 'Remise exceptionnelle', value: -montantRemise, color: colors.warning }] : []),
                  { label: 'Total Achat HT', value: totalAchatGlobal, color: colors.focus },
                  { label: 'Marge brute', value: margeGlobal, color: margeGlobal >= 0 ? colors.success : colors.danger },
                  { label: 'Taux de marge', value: tauxGlobal + '% (coeff. ' + coeffGlobal + ')', color: ACCENT_MARGE, isText: true },
                ]
                return (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(' + tiles.length + ', 1fr)', gap: 24, marginBottom: 20, paddingBottom: 16, borderBottom: '1px solid ' + colors.line }}>
                    {tiles.map(({ label, value, color, isText }) => (
                      <div key={label}>
                        <div style={eyebrow}>{label}</div>
                        <div style={{ fontSize: 18, fontWeight: 700, color, marginTop: 6, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{isText ? value : Number(value).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €'}</div>
                      </div>
                    ))}
                  </div>
                )
              })()}

              {lots.map(lot => {
                const estReduit = lotsReduits[lot.numero]
                const totalVenteLot = lot.total_ht || 0
                const totalAchatLot = lot.total_achat || 0
                const margeLot = totalVenteLot - totalAchatLot
                // Lignes réellement sélectionnables de ce lot (les titres
                // n'ont pas de checkbox) — sert à la case "tout cocher" de
                // l'en-tête du tableau.
                const idsGroupeLot = (lignesParLot[lot.numero] || []).filter(l => l.type === 'ligne').map(l => l.id)
                const toutSelectionneLot = idsGroupeLot.length > 0 && idsGroupeLot.every(i => lignesSelectionnees.has(i))
                const cleGroupeLot = 'lot:' + lot.numero
                return (
                <div key={lot.numero}
                  onDragOver={e => { onDragOverCible(e, cleGroupeLot); onDragOverLot(e, lot.numero) }}
                  onDrop={e => { onDropFinGroupe(e, lot.numero); onDropSurLot(e, lot.numero) }}
                  style={{ marginBottom: 12, border: '1px solid ' + (lotDragOverNumero === lot.numero || ligneDragOverKey === cleGroupeLot ? colors.focus : colors.line),
                    opacity: lotDrag === lot.numero ? 0.4 : 1, transition: 'opacity 0.15s' }}>
                  <div onClick={() => setLotsReduits(prev => ({ ...prev, [lot.numero]: !prev[lot.numero] }))}
                    style={{ background: colors.bg, borderBottom: '1px solid ' + colors.line, color: colors.ink, padding: '10px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', flexWrap: 'wrap', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span draggable onDragStart={e => onDragStartLot(e, lot)} onDragEnd={onDragEndLot} onClick={e => e.stopPropagation()}
                        title="Glisser pour réordonner les lots — le N° suit automatiquement la position"
                        // Icône agrandie, plus opaque par défaut et fond visible au survol :
                        // Louis ne la repérait pas du tout ("je n'ai pas le truc pour
                        // glisser") avec l'ancien style trop discret (13px, opacité 0.55
                        // seulement au survol). Zone cliquable élargie (padding + marge
                        // négative) comme pour les lignes.
                        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: colors.inkFaint, cursor: 'grab',
                          opacity: 0.85, padding: 6, margin: -6, borderRadius: 4, background: 'transparent', transition: 'background 0.15s, opacity 0.15s' }}
                        onMouseEnter={e => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.background = colors.line }}
                        onMouseLeave={e => { e.currentTarget.style.opacity = '0.85'; e.currentTarget.style.background = 'transparent' }}>
                        <IconGlisser size={16} />
                      </span>
                      <span style={{ fontSize: 14, color: colors.inkFaint, transition: 'transform 0.2s', display: 'inline-block', transform: estReduit ? 'rotate(-90deg)' : 'rotate(0deg)' }}>▼</span>
                      <span style={{ fontWeight: 600, fontSize: 13 }}>LOT {lot.numero} — {lot.categorie}{lot.descriptif ? ' · ' + lot.descriptif : ''}</span>
                      {ligneDrag && ligneDrag.lot !== lot.numero && <span style={{ fontSize: 10, color: colors.focus, fontWeight: 400, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Déposer ici</span>}
                      {lotDrag && lotDrag !== lot.numero && <span style={{ fontSize: 10, color: colors.focus, fontWeight: 400, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Déposer avant ce lot</span>}
                    </div>
                    <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
                      <span style={{ fontSize: 12, color: colors.success, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>Vente : {Number(totalVenteLot).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €</span>
                      <span style={{ fontSize: 12, color: colors.focus, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>Achat : {Number(totalAchatLot).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €</span>
                      <span style={{ fontSize: 12, color: margeLot >= 0 ? colors.success : colors.danger, fontWeight: 600, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>Marge : {Number(margeLot).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €</span>
                      <button onClick={e => { e.stopPropagation(); ouvrirEditionLot(lot) }} title="Modifier ce lot (catégorie, descriptif) — le N° suit automatiquement sa position" style={{ ...quietLink, padding: 0 }}>Modifier</button>
                      <button onClick={e => { e.stopPropagation(); supprimerLot(lot) }} title="Supprimer ce lot" style={{ ...quietLink, color: colors.danger, borderBottomColor: colors.danger, padding: 0 }}>Supprimer</button>
                    </div>
                  </div>
                  {lotEnEdition === lot.numero && (
                    <div style={{ background: colors.bg, borderBottom: '1px solid ' + colors.line, padding: 16 }}>
                      {lotEditError && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>{lotEditError}</div>}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 12, marginBottom: 12 }}>
                        <div>
                          <label style={fieldLabel}>Catégorie *</label>
                          <input value={formLotEdit.categorie} onChange={e => setFormLotEdit(p => ({ ...p, categorie: e.target.value }))}
                            style={inputUnderline} />
                        </div>
                        <div>
                          <label style={fieldLabel}>Descriptif</label>
                          <input value={formLotEdit.descriptif} onChange={e => setFormLotEdit(p => ({ ...p, descriptif: e.target.value }))} placeholder="Optionnel"
                            style={inputUnderline} />
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 10 }}>
                        <button onClick={annulerEditionLot} disabled={savingLotEdit} style={btnGhost}>Annuler</button>
                        <button onClick={enregistrerEditionLot} disabled={savingLotEdit}
                          style={{ ...btnPrimary, cursor: savingLotEdit ? 'default' : 'pointer', opacity: savingLotEdit ? 0.7 : 1 }}>
                          {savingLotEdit ? 'Enregistrement...' : 'Enregistrer'}
                        </button>
                      </div>
                    </div>
                  )}
                  {/* Tableau large (11 colonnes) — sur mobile, défilement
                      horizontal contenu dans ce wrapper plutôt que de
                      pousser toute la page en largeur (même principe que le
                      tableau comparatif de l'onglet Rentabilité plus bas). */}
                  {!estReduit && (
                  <div style={{ overflow: isMobile ? 'auto' : 'hidden' }}>
                  <div style={{ minWidth: isMobile ? 900 : 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr style={{ background: colors.bg, borderBottom: '1px solid ' + colors.line }}>
                        <th style={{ padding: '7px 10px', textAlign: 'left', color: colors.inkMuted, fontWeight: 500, width: 50 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                            {idsGroupeLot.length > 0 && (
                              <input type="checkbox" checked={toutSelectionneLot} onChange={() => toggleSelectionGroupe(idsGroupeLot)}
                                title="Tout sélectionner dans ce lot" style={{ cursor: 'pointer' }} />
                            )}
                            N°
                          </div>
                        </th>
                        <th style={{ padding: '7px 10px', textAlign: 'left', color: colors.inkMuted, fontWeight: 500 }}>Désignation</th>
                        <th style={{ padding: '7px 10px', textAlign: 'center', color: colors.inkMuted, fontWeight: 500, width: 50 }}>Unité</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right', color: colors.inkMuted, fontWeight: 500, width: 50 }}>Qté</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right', color: colors.success, fontWeight: 600, width: 95 }}>P.U. Vente</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right', color: colors.success, fontWeight: 600, width: 100 }}>Total Vente</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right', color: colors.inkMuted, fontWeight: 500, width: 60 }}>Coeff.</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right', color: colors.focus, fontWeight: 600, width: 95 }}>P.U. Achat</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right', color: colors.focus, fontWeight: 600, width: 100 }}>Total Achat</th>
                        <th style={{ padding: '7px 10px', textAlign: 'center', color: colors.inkMuted, fontWeight: 500, width: 80 }}>Mode</th>
                        <th style={{ padding: '7px 10px', textAlign: 'center', color: colors.inkMuted, fontWeight: 500, width: 110 }}>Nature</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(lignesParLot[lot.numero] || []).map((l, i) => {
                        const isEdited = !!lignesEditees[l.id]
                        const inputStyle = cellInput(isEdited)
                        // Glissable comme une ligne normale (voir deplacerLigne,
                        // désormais aussi autorisé pour 'titre') — avant, un
                        // titre n'avait ni poignée ni zone de dépôt, impossible
                        // à déplacer (remonté par Louis sur le dernier titre
                        // d'un lot).
                        if (l.type === 'titre') return (
                          <tr key={i} onDragOver={e => onDragOverCible(e, l.id)} onDrop={e => onDropSurLigne(e, l)}
                            style={{ background: colors.bg, borderTop: ligneDragOverKey === l.id ? '2px solid ' + colors.focus : '2px solid transparent', opacity: ligneDrag?.id === l.id ? 0.35 : 1 }}>
                            <td style={{ padding: '6px 10px', color: colors.inkMuted, fontWeight: 600, fontSize: 11 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                <span draggable onDragStart={e => onDragStartLigne(e, l)} onDragEnd={onDragEndLigne} title="Glisser pour déplacer ce titre vers un autre lot"
                                  // Zone cliquable agrandie (padding + marge négative pour ne
                                  // pas déplacer le reste de la ligne) — l'icône elle-même ne
                                  // fait que 13px, difficile à attraper précisément au trackpad
                                  // (remonté par Louis).
                                  style={{ display: 'flex', color: colors.inkFaint, cursor: 'grab', opacity: 0.55, padding: 5, margin: -5 }}
                                  onMouseEnter={e => e.currentTarget.style.opacity = '1'} onMouseLeave={e => e.currentTarget.style.opacity = '0.55'}>
                                  <IconGlisser />
                                </span>
                                {l.numero}
                              </div>
                            </td>
                            <td colSpan={10} style={{ padding: '6px 10px' }}>
                              {/* Avant, le texte du titre n'était affiché que
                                  statiquement (ni éditable ni glissable) —
                                  remonté par Louis, même correctif que la
                                  poignée de glisser ci-dessus : même
                                  mécanisme que la Désignation d'une ligne
                                  normale (editLigne/getLigneVal), juste un
                                  input simple sans mini-toolbar G/I/S (un
                                  titre n'a pas besoin de mise en forme
                                  riche). */}
                              <input value={getLigneVal(l, 'descriptif')} onChange={e => editLigne(l.id, 'descriptif', e.target.value, l)}
                                style={{ ...cellInput(isEdited), fontWeight: 600, fontSize: 11, textTransform: 'uppercase', color: colors.inkMuted }} />
                            </td>
                          </tr>
                        )
                        const qte = parseFloat(getLigneVal(l, 'qte')) || 0
                        const puVente = parseFloat(getLigneVal(l, 'prix_unit_ht')) || 0
                        const puAchat = parseFloat(getLigneVal(l, 'prix_achat_ht')) || 0
                        const totalVente = qte * puVente
                        const totalAchat = qte * puAchat
                        const nature = getNatureEff(l)
                        // Une ligne Honoraire (vente seule) n'a pas de notion
                        // d'achat/coeff — le mode ac/vc/av choisi par
                        // l'utilisateur est ignoré, voir editLigne.
                        const estHonoraire = nature === 'honoraire'
                        const modeLocal = estHonoraire ? 'honoraire' : (modeLignes[l.id] || 'ac')
                        const compteDansTotal = nature !== 'option' && nature !== 'texte' && nature !== 'variante_inactive'
                        return (
                          <tr key={i} onDragOver={e => onDragOverCible(e, l.id)} onDrop={e => onDropSurLigne(e, l)}
                            style={{ borderBottom: '1px solid ' + colors.line, borderTop: ligneDragOverKey === l.id ? '2px solid ' + colors.focus : '2px solid transparent',
                              opacity: ligneDrag?.id === l.id ? 0.35 : compteDansTotal ? 1 : 0.7 }}>
                            <td style={{ padding: '4px 6px', color: colors.inkFaint, whiteSpace: 'nowrap' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                                <span draggable onDragStart={e => onDragStartLigne(e, l)} onDragEnd={onDragEndLigne} title="Glisser pour déplacer cette ligne vers un autre lot"
                                  // Zone cliquable agrandie (padding + marge négative pour ne
                                  // pas déplacer le reste de la ligne) — l'icône elle-même ne
                                  // fait que 13px, difficile à attraper précisément au trackpad
                                  // (remonté par Louis).
                                  style={{ display: 'flex', color: colors.inkFaint, cursor: 'grab', opacity: 0.55, padding: 5, margin: -5 }}
                                  onMouseEnter={e => e.currentTarget.style.opacity = '1'} onMouseLeave={e => e.currentTarget.style.opacity = '0.55'}>
                                  <IconGlisser />
                                </span>
                                <input type="checkbox" checked={lignesSelectionnees.has(l.id)} onChange={() => toggleLigneSelection(l.id)}
                                  style={{ cursor: 'pointer' }} />
                                <span style={{ fontSize: 11 }}>{l.numero}</span>
                                <button onClick={() => dupliquerLigne(l.id)} disabled={ligneDuplicationBusy} title="Dupliquer cette ligne"
                                  style={{ background: 'none', border: 'none', color: colors.inkMuted, cursor: ligneDuplicationBusy ? 'default' : 'pointer', padding: '0 2px', lineHeight: 1, opacity: 0.55 }}
                                  onMouseEnter={e => e.currentTarget.style.opacity = '1'}
                                  onMouseLeave={e => e.currentTarget.style.opacity = '0.55'}><IconDupliquer /></button>
                                <button onClick={() => supprimerLigne(l.id)} title="Supprimer cette ligne"
                                  style={{ background: 'none', border: 'none', color: colors.danger, cursor: 'pointer', fontSize: 11, padding: '0 2px', lineHeight: 1, opacity: 0.6 }}
                                  onMouseEnter={e => e.currentTarget.style.opacity = '1'}
                                  onMouseLeave={e => e.currentTarget.style.opacity = '0.6'}>✕</button>
                              </div>
                            </td>
                            <td style={{ padding: '4px 6px', color: colors.ink }}>
                              {/* Zone de descriptif auto-extensible (contentEditable, voir
                                  plus bas) plutôt qu'un input une ligne : avant, un descriptif
                                  long défilait horizontalement dans la case sans jamais tout
                                  montrer à la fois, ce qui le rendait impossible à relire/
                                  modifier directement. Mini-toolbar G/I/S affichée seulement
                                  pendant l'édition de cette ligne. */}
                              {ligneFocusDescriptif === l.id && (
                                <div style={{ display: 'flex', gap: 2, marginBottom: 2, alignItems: 'center' }}>
                                  {BOUTONS_FORMAT.map(b => (
                                    <button key={b.commande} type="button" title={b.titre}
                                      onMouseDown={e => e.preventDefault()}
                                      onClick={() => formaterSelectionLigne(l.id, l, ligneTextareaRefs.current[l.id], b.commande)}
                                      style={{ ...b.style, width: 20, height: 18, lineHeight: '18px', padding: 0, fontSize: 11, background: colors.neutralChip, color: colors.ink, border: 'none', cursor: 'pointer' }}>
                                      {b.label}
                                    </button>
                                  ))}
                                  <span style={{ width: 1, height: 14, background: colors.line, margin: '0 3px' }} />
                                  {/* Pastille "couleur par défaut" — remet explicitement la couleur
                                      d'encre normale (execCommand 'foreColor' a besoin d'une valeur
                                      concrète, il n'existe pas de "retirer la couleur" natif) plutôt
                                      qu'une des couleurs de PALETTE_COULEURS, ci-dessous. */}
                                  <button type="button" title="Couleur par défaut"
                                    onMouseDown={e => e.preventDefault()}
                                    onClick={() => formaterSelectionLigne(l.id, l, ligneTextareaRefs.current[l.id], 'foreColor', colors.ink)}
                                    style={{ width: 14, height: 14, borderRadius: '50%', padding: 0, cursor: 'pointer', border: '1px solid ' + colors.line,
                                      background: `linear-gradient(135deg, transparent calc(50% - 1px), ${colors.inkMuted} 50%, transparent calc(50% + 1px))` }} />
                                  {PALETTE_COULEURS.map(([nom, hex]) => (
                                    <button key={nom} type="button" title={nom.charAt(0).toUpperCase() + nom.slice(1)}
                                      onMouseDown={e => e.preventDefault()}
                                      onClick={() => formaterSelectionLigne(l.id, l, ligneTextareaRefs.current[l.id], 'foreColor', hex)}
                                      style={{ width: 14, height: 14, borderRadius: '50%', padding: 0, cursor: 'pointer', border: '1px solid rgba(0,0,0,0.15)', background: hex }} />
                                  ))}
                                </div>
                              )}
                              {/* contentEditable plutôt qu'un textarea : affiche vraiment le
                                  gras/italique/souligné (voir lib/richTextEditeur.js) au lieu des
                                  marqueurs **texte** littéraux — Louis trouvait ça peu pratique à
                                  enlever une fois posé. Le ref est rappelé à chaque rendu (identité
                                  de fonction inline différente à chaque fois) mais ne réinitialise
                                  le contenu affiché QUE si la ligne (l.id) ou resetDescriptifsToken
                                  (bouton "Annuler") a changé depuis — sinon la frappe/sélection en
                                  cours de l'utilisateur ne serait jamais laissée tranquille. */}
                              <div contentEditable suppressContentEditableWarning
                                ref={el => {
                                  ligneTextareaRefs.current[l.id] = el
                                  const cle = l.id + ':' + resetDescriptifsToken
                                  if (el && el.dataset.cle !== cle) {
                                    el.innerHTML = markupVersHtml(getLigneVal(l, 'descriptif'))
                                    el.dataset.cle = cle
                                  }
                                }}
                                onInput={e => editLigne(l.id, 'descriptif', domVersMarkup(e.currentTarget), l)}
                                onKeyDown={interceptionEntree} onPaste={interceptionCollage}
                                onFocus={() => setLigneFocusDescriptif(l.id)} onBlur={() => setLigneFocusDescriptif(prev => prev === l.id ? null : prev)}
                                style={{ ...inputStyle, textAlign: 'left', display: 'block', minHeight: 20, lineHeight: 1.4, whiteSpace: 'pre-wrap', wordBreak: 'break-word', outline: 'none' }} />
                            </td>
                            <td style={{ padding: '4px 4px', textAlign: 'center' }}>
                              <input value={getLigneVal(l, 'unite')} onChange={e => editLigne(l.id, 'unite', e.target.value, l)}
                                style={{ ...inputStyle, width: 44, textAlign: 'center' }} />
                            </td>
                            <td style={{ padding: '4px 4px' }}>
                              <input type="number" min="0" value={getLigneVal(l, 'qte')} onChange={e => editLigne(l.id, 'qte', e.target.value, l)}
                                style={inputStyle} />
                            </td>
                            <td style={{ padding: '4px 4px' }}>
                              {/* P.U. Vente — bloqué en mode A×C (calculé) */}
                              {modeLocal === 'ac' ? (
                                <div style={{ padding: '3px 6px', fontSize: 12, textAlign: 'right', color: colors.inkFaint }}>
                                  {getLigneVal(l, 'prix_unit_ht') || '—'}
                                </div>
                              ) : (
                                <input type="number" min="0" value={getLigneVal(l, 'prix_unit_ht')} onChange={e => editLigne(l.id, 'prix_unit_ht', e.target.value, l)}
                                  style={{ ...inputStyle, color: colors.success }} />
                              )}
                            </td>
                            <td style={{ padding: '4px 6px', textAlign: 'right', fontWeight: 600, color: totalVente !== 0 ? colors.success : colors.inkFaint, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>
                              {totalVente !== 0 ? Number(totalVente).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}
                            </td>
                            <td style={{ padding: '4px 4px' }}>
                              {/* Coeff — sans objet pour une ligne Honoraire, bloqué en mode V÷A (calculé) */}
                              {estHonoraire ? (
                                <div style={{ padding: '3px 6px', fontSize: 12, textAlign: 'right', color: colors.inkFaint }}>—</div>
                              ) : modeLocal === 'av' ? (
                                <div style={{ padding: '3px 6px', fontSize: 12, textAlign: 'right', color: colors.inkFaint }}>
                                  {getLigneVal(l, 'coeff') || '—'}
                                </div>
                              ) : (
                                <input type="number" min="0" value={getLigneVal(l, 'coeff')} onChange={e => editLigne(l.id, 'coeff', e.target.value, l)}
                                  style={{ ...inputStyle, color: ACCENT_MARGE }} />
                              )}
                            </td>
                            <td style={{ padding: '4px 4px' }}>
                              {/* P.U. Achat — sans objet pour une ligne Honoraire, bloqué en mode V÷C (calculé) */}
                              {estHonoraire ? (
                                <div style={{ padding: '3px 6px', fontSize: 12, textAlign: 'right', color: colors.inkFaint }}>—</div>
                              ) : modeLocal === 'vc' ? (
                                <div style={{ padding: '3px 6px', fontSize: 12, textAlign: 'right', color: colors.inkFaint }}>
                                  {getLigneVal(l, 'prix_achat_ht') || '—'}
                                </div>
                              ) : (
                                <input type="number" min="0" value={getLigneVal(l, 'prix_achat_ht')} onChange={e => editLigne(l.id, 'prix_achat_ht', e.target.value, l)}
                                  style={{ ...inputStyle, color: colors.focus }} />
                              )}
                            </td>
                            <td style={{ padding: '4px 6px', textAlign: 'right', fontWeight: 600, color: totalAchat !== 0 ? colors.focus : colors.inkFaint, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>
                              {estHonoraire ? '—' : totalAchat !== 0 ? Number(totalAchat).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}
                            </td>
                            <td style={{ padding: '4px 4px', whiteSpace: 'nowrap' }}>
                              {estHonoraire ? (
                                <span style={{ fontSize: 10, color: colors.inkFaint }} title="Ligne Honoraire : vente seule, sans achat">vente seule</span>
                              ) : (
                                <div style={{ display: 'flex', gap: 8 }}>
                                  {[['ac', 'A×C'], ['vc', 'V÷C'], ['av', 'V÷A']].map(([mode, label]) => (
                                    <button key={mode} onClick={() => setModeLignes(prev => ({ ...prev, [l.id]: mode }))}
                                      style={{ background: 'none', border: 'none', padding: '0 0 2px', borderBottom: '1px solid ' + (modeLocal === mode ? colors.ink : 'transparent'),
                                        color: modeLocal === mode ? colors.ink : colors.inkFaint,
                                        cursor: 'pointer', fontSize: 10, fontFamily: fonts.display, fontWeight: modeLocal === mode ? 600 : 400 }}>
                                      {label}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '4px 4px' }}>
                              <select value={nature} onChange={e => editLigneNature(l.id, e.target.value)} title="Nature de la ligne — pilote si elle compte dans le total du devis"
                                style={{ width: '100%', padding: '3px 4px', border: 'none', borderBottom: '1px solid ' + (compteDansTotal ? colors.line : colors.warning), fontSize: 10, cursor: 'pointer', background: 'transparent', color: colors.ink, fontFamily: fonts.display }}>
                                {NATURE_LIGNE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.shortLabel}</option>)}
                              </select>
                            </td>
                          </tr>
                        )
                      })}
                      {/* Zone de dépôt explicite en fin de lot — sans ça, le
                          seul moyen de déposer une ligne APRÈS la dernière
                          était le conteneur du lot en dehors du tableau, une
                          zone en pratique inexistante puisque la dernière
                          ligne occupe tout l'espace restant (remonté par
                          Louis, "impossible" de replacer la dernière ligne
                          d'un lot). Même principe que la zone "Déposer ici
                          pour mettre en dernière position" des LOTS
                          eux-mêmes, plus bas. */}
                      {ligneDrag && (
                        <tr onDragOver={e => onDragOverCible(e, 'fin:' + lot.numero)} onDrop={e => onDropFinGroupe(e, lot.numero)}>
                          <td colSpan={11} style={{ padding: '7px 10px', textAlign: 'center', fontSize: 10, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '0.04em',
                            border: '1px dashed ' + (ligneDragOverKey === 'fin:' + lot.numero ? colors.focus : colors.line) }}>
                            Déposer ici pour mettre en dernière position
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                  </div>
                  </div>
                  )}
                </div>
              )
              })}
              {/* Zone de dépôt "fin de liste" pour le glisser-déposer de lot
                  — n'apparaît que pendant un glissement de lot (lotDrag),
                  pour déposer le lot en toute dernière position. */}
              {lotDrag && (
                <div onDragOver={e => onDragOverLot(e, null)} onDrop={e => onDropSurLot(e, null)}
                  style={{ marginBottom: 12, padding: '10px 16px', border: '1px dashed ' + (lotDragOverNumero === null ? colors.focus : colors.line),
                    textAlign: 'center', fontSize: 11, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Déposer ici pour mettre en dernière position
                </div>
              )}
              {/* Lignes sans lot — affiché aussi le temps d'un glissement en
                  cours (ligneDrag) même quand ce groupe est vide, pour
                  servir de zone de dépôt "retirer du lot". */}
              {((lignesParLot['sans'] || []).filter(l => l.type === 'ligne' || l.type === 'titre').length > 0 || ligneDrag) && (
                <div onDragOver={e => onDragOverCible(e, 'lot:sans')} onDrop={e => onDropFinGroupe(e, null)}
                  style={{ marginBottom: 12, border: '1px solid ' + (ligneDragOverKey === 'lot:sans' ? colors.focus : colors.line) }}>
                  <div style={{ background: colors.bg, borderBottom: '1px solid ' + colors.line, color: colors.ink, padding: '10px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ fontWeight: 600, fontSize: 13 }}>Lignes sans lot</span>
                      {ligneDrag && ligneDrag.lot && <span style={{ fontSize: 10, color: colors.focus, fontWeight: 400, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Déposer ici</span>}
                      {/* Ce groupe n'est pas un vrai lot (pas de ligne `type:
                          'lot'` en base) : impossible de le nommer ou de le
                          glisser comme LOT 2/3/4/5 (remonté par Louis). Ce
                          bouton crée un vrai lot et lui rattache toutes ces
                          lignes en une fois — voir transformerSansLotEnLot. */}
                      {!ligneDrag && !lotDrag && (lignesParLot['sans'] || []).some(l => l.type === 'ligne' || l.type === 'titre') && (
                        <button onClick={() => setShowTransformSansLot(true)} style={quietLink}>Transformer en lot</button>
                      )}
                    </div>
                    <span style={{ fontSize: 12, color: colors.success, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>
                      Vente : {Number((lignesParLot['sans'] || []).filter(l => l.type === 'ligne' && ligneCompteDansTotal(l)).reduce((s, l) => s + (l.total_ht || 0), 0)).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €
                    </span>
                  </div>
                  {showTransformSansLot && (
                    <div style={{ background: colors.bg, borderBottom: '1px solid ' + colors.line, padding: 16 }}>
                      <h4 style={{ margin: '0 0 14px', fontSize: 14, fontWeight: 600 }}>Transformer en lot — N° {prochainNumeroLot(lignes)} (automatique)</h4>
                      {transformSansLotError && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>{transformSansLotError}</div>}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 12, marginBottom: 12 }}>
                        <div>
                          <label style={fieldLabel}>Catégorie *</label>
                          <input value={formTransformSansLot.categorie} onChange={e => setFormTransformSansLot(p => ({ ...p, categorie: e.target.value }))} placeholder="Ex. Généralités"
                            style={inputUnderline} />
                        </div>
                        <div>
                          <label style={fieldLabel}>Descriptif</label>
                          <input value={formTransformSansLot.descriptif} onChange={e => setFormTransformSansLot(p => ({ ...p, descriptif: e.target.value }))} placeholder="Optionnel"
                            style={inputUnderline} />
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                        <button onClick={() => { setShowTransformSansLot(false); setTransformSansLotError(''); setFormTransformSansLot({ categorie: '', descriptif: '' }) }} style={btnGhost}>Annuler</button>
                        <button onClick={transformerSansLotEnLot} disabled={savingTransformSansLot} style={btnPrimary}>
                          {savingTransformSansLot ? 'Transformation...' : 'Créer le lot et y rattacher ces lignes'}
                        </button>
                      </div>
                    </div>
                  )}
                  {/* Même wrapper "défilement contenu" que le tableau du lot
                      ci-dessus. */}
                  <div style={{ overflow: isMobile ? 'auto' : 'hidden' }}>
                  <div style={{ minWidth: isMobile ? 900 : 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr style={{ background: colors.bg, borderBottom: '1px solid ' + colors.line }}>
                        <th style={{ padding: '7px 10px', textAlign: 'left', color: colors.inkMuted, fontWeight: 500, width: 50 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                            {(() => {
                              const idsGroupeSansLot = (lignesParLot['sans'] || []).filter(l => l.type === 'ligne').map(l => l.id)
                              if (idsGroupeSansLot.length === 0) return null
                              const toutSelectionne = idsGroupeSansLot.every(i => lignesSelectionnees.has(i))
                              return <input type="checkbox" checked={toutSelectionne} onChange={() => toggleSelectionGroupe(idsGroupeSansLot)}
                                title="Tout sélectionner" style={{ cursor: 'pointer' }} />
                            })()}
                            N°
                          </div>
                        </th>
                        <th style={{ padding: '7px 10px', textAlign: 'left', color: colors.inkMuted, fontWeight: 500 }}>Désignation</th>
                        <th style={{ padding: '7px 10px', textAlign: 'center', color: colors.inkMuted, fontWeight: 500, width: 50 }}>Unité</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right', color: colors.inkMuted, fontWeight: 500, width: 50 }}>Qté</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right', color: colors.success, fontWeight: 600, width: 95 }}>P.U. Vente</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right', color: colors.success, fontWeight: 600, width: 100 }}>Total Vente</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right', color: colors.inkMuted, fontWeight: 500, width: 60 }}>Coeff.</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right', color: colors.focus, fontWeight: 600, width: 95 }}>P.U. Achat</th>
                        <th style={{ padding: '7px 10px', textAlign: 'right', color: colors.focus, fontWeight: 600, width: 100 }}>Total Achat</th>
                        <th style={{ padding: '7px 10px', textAlign: 'center', color: colors.inkMuted, fontWeight: 500, width: 80 }}>Mode</th>
                        <th style={{ padding: '7px 10px', textAlign: 'center', color: colors.inkMuted, fontWeight: 500, width: 110 }}>Nature</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(lignesParLot['sans'] || []).map((l, i) => {
                        const isEdited = !!lignesEditees[l.id]
                        const inputStyle = cellInput(isEdited)
                        // Glissable comme une ligne normale (voir deplacerLigne,
                        // désormais aussi autorisé pour 'titre') — avant, un
                        // titre n'avait ni poignée ni zone de dépôt, impossible
                        // à déplacer (remonté par Louis sur le dernier titre
                        // d'un lot).
                        if (l.type === 'titre') return (
                          <tr key={i} onDragOver={e => onDragOverCible(e, l.id)} onDrop={e => onDropSurLigne(e, l)}
                            style={{ background: colors.bg, borderTop: ligneDragOverKey === l.id ? '2px solid ' + colors.focus : '2px solid transparent', opacity: ligneDrag?.id === l.id ? 0.35 : 1 }}>
                            <td style={{ padding: '6px 10px', color: colors.inkMuted, fontWeight: 600, fontSize: 11 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                <span draggable onDragStart={e => onDragStartLigne(e, l)} onDragEnd={onDragEndLigne} title="Glisser pour déplacer ce titre vers un autre lot"
                                  // Zone cliquable agrandie (padding + marge négative pour ne
                                  // pas déplacer le reste de la ligne) — l'icône elle-même ne
                                  // fait que 13px, difficile à attraper précisément au trackpad
                                  // (remonté par Louis).
                                  style={{ display: 'flex', color: colors.inkFaint, cursor: 'grab', opacity: 0.55, padding: 5, margin: -5 }}
                                  onMouseEnter={e => e.currentTarget.style.opacity = '1'} onMouseLeave={e => e.currentTarget.style.opacity = '0.55'}>
                                  <IconGlisser />
                                </span>
                                {l.numero}
                              </div>
                            </td>
                            <td colSpan={10} style={{ padding: '6px 10px' }}>
                              {/* Avant, le texte du titre n'était affiché que
                                  statiquement (ni éditable ni glissable) —
                                  remonté par Louis, même correctif que la
                                  poignée de glisser ci-dessus : même
                                  mécanisme que la Désignation d'une ligne
                                  normale (editLigne/getLigneVal), juste un
                                  input simple sans mini-toolbar G/I/S (un
                                  titre n'a pas besoin de mise en forme
                                  riche). */}
                              <input value={getLigneVal(l, 'descriptif')} onChange={e => editLigne(l.id, 'descriptif', e.target.value, l)}
                                style={{ ...cellInput(isEdited), fontWeight: 600, fontSize: 11, textTransform: 'uppercase', color: colors.inkMuted }} />
                            </td>
                          </tr>
                        )
                        const qte = parseFloat(getLigneVal(l, 'qte')) || 0
                        const puVente = parseFloat(getLigneVal(l, 'prix_unit_ht')) || 0
                        const puAchat = parseFloat(getLigneVal(l, 'prix_achat_ht')) || 0
                        const totalVente = qte * puVente
                        const totalAchat = qte * puAchat
                        const nature = getNatureEff(l)
                        // Une ligne Honoraire (vente seule) n'a pas de notion
                        // d'achat/coeff — le mode ac/vc/av choisi par
                        // l'utilisateur est ignoré, voir editLigne.
                        const estHonoraire = nature === 'honoraire'
                        const modeLocal = estHonoraire ? 'honoraire' : (modeLignes[l.id] || 'ac')
                        const compteDansTotal = nature !== 'option' && nature !== 'texte' && nature !== 'variante_inactive'
                        return (
                          <>
                          <tr key={i} onDragOver={e => onDragOverCible(e, l.id)} onDrop={e => onDropSurLigne(e, l)}
                            style={{ borderBottom: '1px solid ' + colors.line, borderTop: ligneDragOverKey === l.id ? '2px solid ' + colors.focus : '2px solid transparent',
                              opacity: ligneDrag?.id === l.id ? 0.35 : compteDansTotal ? 1 : 0.7 }}>
                            <td style={{ padding: '4px 6px', color: colors.inkFaint, whiteSpace: 'nowrap' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                                <span draggable onDragStart={e => onDragStartLigne(e, l)} onDragEnd={onDragEndLigne} title="Glisser pour déplacer cette ligne vers un autre lot"
                                  // Zone cliquable agrandie (padding + marge négative pour ne
                                  // pas déplacer le reste de la ligne) — l'icône elle-même ne
                                  // fait que 13px, difficile à attraper précisément au trackpad
                                  // (remonté par Louis).
                                  style={{ display: 'flex', color: colors.inkFaint, cursor: 'grab', opacity: 0.55, padding: 5, margin: -5 }}
                                  onMouseEnter={e => e.currentTarget.style.opacity = '1'} onMouseLeave={e => e.currentTarget.style.opacity = '0.55'}>
                                  <IconGlisser />
                                </span>
                                <input type="checkbox" checked={lignesSelectionnees.has(l.id)} onChange={() => toggleLigneSelection(l.id)}
                                  style={{ cursor: 'pointer' }} />
                                <span style={{ fontSize: 11 }}>{l.numero}</span>
                                <button onClick={() => dupliquerLigne(l.id)} disabled={ligneDuplicationBusy} title="Dupliquer cette ligne"
                                  style={{ background: 'none', border: 'none', color: colors.inkMuted, cursor: ligneDuplicationBusy ? 'default' : 'pointer', padding: '0 2px', lineHeight: 1, opacity: 0.55 }}
                                  onMouseEnter={e => e.currentTarget.style.opacity='1'} onMouseLeave={e => e.currentTarget.style.opacity='0.55'}><IconDupliquer /></button>
                                <button onClick={() => supprimerLigne(l.id)} title="Supprimer cette ligne" style={{ background: 'none', border: 'none', color: colors.danger, cursor: 'pointer', fontSize: 11, padding: '0 2px', opacity: 0.6 }}
                                  onMouseEnter={e => e.currentTarget.style.opacity='1'} onMouseLeave={e => e.currentTarget.style.opacity='0.6'}>✕</button>
                              </div>
                            </td>
                            <td style={{ padding: '4px 6px', color: colors.ink }}>
                              {ligneFocusDescriptif === l.id && (
                                <div style={{ display: 'flex', gap: 2, marginBottom: 2, alignItems: 'center' }}>
                                  {BOUTONS_FORMAT.map(b => (
                                    <button key={b.commande} type="button" title={b.titre}
                                      onMouseDown={e => e.preventDefault()}
                                      onClick={() => formaterSelectionLigne(l.id, l, ligneTextareaRefs.current[l.id], b.commande)}
                                      style={{ ...b.style, width: 20, height: 18, lineHeight: '18px', padding: 0, fontSize: 11, background: colors.neutralChip, color: colors.ink, border: 'none', cursor: 'pointer' }}>
                                      {b.label}
                                    </button>
                                  ))}
                                  <span style={{ width: 1, height: 14, background: colors.line, margin: '0 3px' }} />
                                  {/* Pastille "couleur par défaut" — remet explicitement la couleur
                                      d'encre normale (execCommand 'foreColor' a besoin d'une valeur
                                      concrète, il n'existe pas de "retirer la couleur" natif) plutôt
                                      qu'une des couleurs de PALETTE_COULEURS, ci-dessous. */}
                                  <button type="button" title="Couleur par défaut"
                                    onMouseDown={e => e.preventDefault()}
                                    onClick={() => formaterSelectionLigne(l.id, l, ligneTextareaRefs.current[l.id], 'foreColor', colors.ink)}
                                    style={{ width: 14, height: 14, borderRadius: '50%', padding: 0, cursor: 'pointer', border: '1px solid ' + colors.line,
                                      background: `linear-gradient(135deg, transparent calc(50% - 1px), ${colors.inkMuted} 50%, transparent calc(50% + 1px))` }} />
                                  {PALETTE_COULEURS.map(([nom, hex]) => (
                                    <button key={nom} type="button" title={nom.charAt(0).toUpperCase() + nom.slice(1)}
                                      onMouseDown={e => e.preventDefault()}
                                      onClick={() => formaterSelectionLigne(l.id, l, ligneTextareaRefs.current[l.id], 'foreColor', hex)}
                                      style={{ width: 14, height: 14, borderRadius: '50%', padding: 0, cursor: 'pointer', border: '1px solid rgba(0,0,0,0.15)', background: hex }} />
                                  ))}
                                </div>
                              )}
                              {/* contentEditable plutôt qu'un textarea : affiche vraiment le
                                  gras/italique/souligné (voir lib/richTextEditeur.js) au lieu des
                                  marqueurs **texte** littéraux — Louis trouvait ça peu pratique à
                                  enlever une fois posé. Le ref est rappelé à chaque rendu (identité
                                  de fonction inline différente à chaque fois) mais ne réinitialise
                                  le contenu affiché QUE si la ligne (l.id) ou resetDescriptifsToken
                                  (bouton "Annuler") a changé depuis — sinon la frappe/sélection en
                                  cours de l'utilisateur ne serait jamais laissée tranquille. */}
                              <div contentEditable suppressContentEditableWarning
                                ref={el => {
                                  ligneTextareaRefs.current[l.id] = el
                                  const cle = l.id + ':' + resetDescriptifsToken
                                  if (el && el.dataset.cle !== cle) {
                                    el.innerHTML = markupVersHtml(getLigneVal(l, 'descriptif'))
                                    el.dataset.cle = cle
                                  }
                                }}
                                onInput={e => editLigne(l.id, 'descriptif', domVersMarkup(e.currentTarget), l)}
                                onKeyDown={interceptionEntree} onPaste={interceptionCollage}
                                onFocus={() => setLigneFocusDescriptif(l.id)} onBlur={() => setLigneFocusDescriptif(prev => prev === l.id ? null : prev)}
                                style={{ ...inputStyle, textAlign: 'left', display: 'block', minHeight: 20, lineHeight: 1.4, whiteSpace: 'pre-wrap', wordBreak: 'break-word', outline: 'none' }} />
                            </td>
                            <td style={{ padding: '4px 4px', textAlign: 'center' }}>
                              <input value={getLigneVal(l, 'unite')} onChange={e => editLigne(l.id, 'unite', e.target.value, l)}
                                style={{ ...inputStyle, width: 44, textAlign: 'center' }} />
                            </td>
                            <td style={{ padding: '4px 4px' }}>
                              <input type="number" min="0" value={getLigneVal(l, 'qte')} onChange={e => editLigne(l.id, 'qte', e.target.value, l)}
                                style={inputStyle} />
                            </td>
                            <td style={{ padding: '4px 4px' }}>
                              {modeLocal === 'ac' ? <div style={{ padding: '3px 6px', fontSize: 12, textAlign: 'right', color: colors.inkFaint }}>{getLigneVal(l, 'prix_unit_ht') || '—'}</div>
                              : <input type="number" min="0" value={getLigneVal(l, 'prix_unit_ht')} onChange={e => editLigne(l.id, 'prix_unit_ht', e.target.value, l)} style={{ ...inputStyle, color: colors.success }} />}
                            </td>
                            <td style={{ padding: '4px 6px', textAlign: 'right', fontWeight: 600, color: totalVente !== 0 ? colors.success : colors.inkFaint, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>
                              {totalVente !== 0 ? Number(totalVente).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}
                            </td>
                            <td style={{ padding: '4px 4px' }}>
                              {estHonoraire ? <div style={{ padding: '3px 6px', fontSize: 12, textAlign: 'right', color: colors.inkFaint }}>—</div>
                              : modeLocal === 'av' ? <div style={{ padding: '3px 6px', fontSize: 12, textAlign: 'right', color: colors.inkFaint }}>{getLigneVal(l, 'coeff') || '—'}</div>
                              : <input type="number" min="0" value={getLigneVal(l, 'coeff')} onChange={e => editLigne(l.id, 'coeff', e.target.value, l)} style={{ ...inputStyle, color: ACCENT_MARGE }} />}
                            </td>
                            <td style={{ padding: '4px 4px' }}>
                              {estHonoraire ? <div style={{ padding: '3px 6px', fontSize: 12, textAlign: 'right', color: colors.inkFaint }}>—</div>
                              : modeLocal === 'vc' ? <div style={{ padding: '3px 6px', fontSize: 12, textAlign: 'right', color: colors.inkFaint }}>{getLigneVal(l, 'prix_achat_ht') || '—'}</div>
                              : <input type="number" min="0" value={getLigneVal(l, 'prix_achat_ht')} onChange={e => editLigne(l.id, 'prix_achat_ht', e.target.value, l)} style={{ ...inputStyle, color: colors.focus }} />}
                            </td>
                            <td style={{ padding: '4px 6px', textAlign: 'right', fontWeight: 600, color: totalAchat !== 0 ? colors.focus : colors.inkFaint, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>
                              {estHonoraire ? '—' : totalAchat !== 0 ? Number(totalAchat).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}
                            </td>
                            <td style={{ padding: '4px 4px', whiteSpace: 'nowrap' }}>
                              {estHonoraire ? (
                                <span style={{ fontSize: 10, color: colors.inkFaint }} title="Ligne Honoraire : vente seule, sans achat">vente seule</span>
                              ) : (
                                <div style={{ display: 'flex', gap: 8 }}>
                                  {[['ac', 'A×C'], ['vc', 'V÷C'], ['av', 'V÷A']].map(([mode, label]) => (
                                    <button key={mode} onClick={() => setModeLignes(prev => ({ ...prev, [l.id]: mode }))}
                                      style={{ background: 'none', border: 'none', padding: '0 0 2px', borderBottom: '1px solid ' + (modeLocal === mode ? colors.ink : 'transparent'), color: modeLocal === mode ? colors.ink : colors.inkFaint, cursor: 'pointer', fontSize: 10, fontFamily: fonts.display, fontWeight: modeLocal === mode ? 600 : 400 }}>
                                      {label}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '4px 4px' }}>
                              <select value={nature} onChange={e => editLigneNature(l.id, e.target.value)} title="Nature de la ligne — pilote si elle compte dans le total du devis"
                                style={{ width: '100%', padding: '3px 4px', border: 'none', borderBottom: '1px solid ' + (compteDansTotal ? colors.line : colors.warning), fontSize: 10, cursor: 'pointer', background: 'transparent', color: colors.ink, fontFamily: fonts.display }}>
                                {NATURE_LIGNE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.shortLabel}</option>)}
                              </select>
                            </td>
                          </tr>
                          </>
                        )
                      })}
                      {/* Même zone de dépôt explicite que dans un lot
                          ci-dessus — voir ce commentaire pour le pourquoi. */}
                      {ligneDrag && (
                        <tr onDragOver={e => onDragOverCible(e, 'fin:sans')} onDrop={e => onDropFinGroupe(e, null)}>
                          <td colSpan={11} style={{ padding: '7px 10px', textAlign: 'center', fontSize: 10, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '0.04em',
                            border: '1px dashed ' + (ligneDragOverKey === 'fin:sans' ? colors.focus : colors.line) }}>
                            Déposer ici pour mettre en dernière position
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                  </div>
                  </div>
                </div>
              )}
            </>)}
          </div>
        )}

        {/* ── COMMANDES ── */}
        {tab === 'commandes' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ fontSize: 15, fontWeight: 600 }}>Commandes fournisseurs · <span style={{ color: colors.focus, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{fmt(totalCommandes)}</span></div>
              {aDroit('commande_creation') && (
                <button onClick={() => { setShowForm(true); setError(''); setFileCmd(null);
                  setFormCmd({ fournisseur_id: '', numero: genNumeroCommande(projet, commandes), description: '', montant_ht: '', taux_tva: 20, statut: 'Brouillon', date_commande: new Date().toISOString().split('T')[0], regime_tva: 'normale' }) }}
                  style={btnPrimary}>
                  + Nouvelle commande
                </button>
              )}
            </div>

            {/* Petit récap achat : budget devis vs déjà commandé vs reste —
                toujours visible (pas seulement à la création d'une commande,
                voir le même calcul détaillé plus bas dans le formulaire). */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, marginBottom: 20, paddingBottom: 14, borderBottom: '1px solid ' + colors.line }}>
              {[
                ['Prévisionnel achat (devis)', totalAchatGlobal, colors.inkMuted],
                ['Déjà commandé', totalCommandesActives, colors.focus],
                ['Reste à commander', resteAchatDisponible, resteAchatDisponible >= 0 ? colors.success : colors.danger],
              ].map(([label, val, color]) => (
                <div key={label}>
                  <div style={{ fontSize: 10, color: colors.inkFaint, textTransform: 'uppercase', letterSpacing: '.05em' }}>{label}</div>
                  <div style={{ fontSize: 13, fontWeight: 600, color, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums', marginTop: 2 }}>{fmt(val)}</div>
                </div>
              ))}
            </div>

            {showForm && (
              <div style={{ background: colors.surface, padding: 20, border: '1px solid ' + colors.line, marginBottom: 16 }}>
                <h4 style={{ margin: '0 0 14px', fontSize: 14, fontWeight: 600 }}>Nouvelle commande</h4>
                {error && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>{error}</div>}
                {(() => {
                  const saisie = parseFloat(formCmd.montant_ht) || 0
                  const resteApres = resteAchatDisponible - saisie
                  return (
                    <div style={{ borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line, padding: '12px 0', marginBottom: 14, display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                      <div>
                        <div style={fieldLabel}>Budget achat (devis)</div>
                        <div style={{ fontSize: 14, fontWeight: 700, color: colors.ink, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{fmt(totalAchatGlobal)}</div>
                      </div>
                      <div>
                        <div style={fieldLabel}>Déjà commandé</div>
                        <div style={{ fontSize: 14, fontWeight: 700, color: colors.focus, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{fmt(totalCommandesActives)}</div>
                      </div>
                      <div>
                        <div style={fieldLabel}>{saisie > 0 ? 'Reste après cette commande' : 'Reste disponible'}</div>
                        <div style={{ fontSize: 14, fontWeight: 700, color: resteApres >= 0 ? colors.success : colors.danger, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{fmt(resteApres)}</div>
                      </div>
                      {resteApres < 0 && (
                        <div style={{ gridColumn: '1 / -1', fontSize: 11, color: colors.danger, marginTop: 2 }}>
                          Ce montant dépasse le budget achat prévu au devis de {fmt(Math.abs(resteApres))}.
                        </div>
                      )}
                    </div>
                  )
                })()}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
                  <div>
                    <label style={fieldLabel}>Fournisseur</label>
                    <SelecteurFournisseur fournisseurs={fournisseurs} value={formCmd.fournisseur_id}
                      onChange={fournisseur_id => {
                        // Pré-sélectionne le régime de TVA de la commande d'après le
                        // réglage "Autoliquidation par défaut" du fournisseur choisi
                        // (voir Fournisseurs.jsx) — reste modifiable juste en dessous.
                        const f = fournisseurs.find(fr => fr.id === fournisseur_id)
                        setFormCmd(p => ({ ...p, fournisseur_id, regime_tva: f?.autoliquidation ? 'autoliquidation' : 'normale' }))
                      }}
                      style={inputUnderline} />
                  </div>
                  <div>
                    <label style={fieldLabel}>N° commande (auto)</label>
                    <input value={formCmd.numero} onChange={e => setFormCmd(p => ({ ...p, numero: e.target.value }))}
                      style={inputUnderline} />
                  </div>
                  <div style={{ gridColumn: '1 / -1' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <label style={{ ...fieldLabel, marginBottom: 0 }}>Description *</label>
                      <button onClick={() => setShowLignesSelector(!showLignesSelector)} style={quietLink}>
                        Depuis lignes projet
                      </button>
                    </div>
                    {showLignesSelector && (
                      <div style={{ border: '1px solid ' + colors.line, padding: 10, marginBottom: 8, maxHeight: 200, overflow: 'auto' }}>
                        <div style={{ fontSize: 11, color: colors.inkMuted, marginBottom: 6 }}>Cliquer sur un lot ou une ligne pour l'utiliser :</div>
                        {lignes.filter(l => l.type === 'lot').map(lot => (
                          <div key={lot.id}>
                            <div onClick={() => { setFormCmd(p => ({ ...p, description: 'LOT ' + lot.numero + ' — ' + (lot.categorie || '') + (lot.descriptif ? ' · ' + lot.descriptif : ''), montant_ht: lot.total_achat || lot.total_ht || '' })); setShowLignesSelector(false) }}
                              style={{ padding: '5px 8px', cursor: 'pointer', fontWeight: 600, fontSize: 12, color: colors.ink, background: colors.neutralChip, marginBottom: 2 }}>
                              LOT {lot.numero} — {lot.categorie} · {lot.total_achat !== 0 ? Number(lot.total_achat).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €' : ''}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <input value={formCmd.description} onChange={e => setFormCmd(p => ({ ...p, description: e.target.value }))} placeholder="Ex: Cloisons vitrées lot 3"
                      style={inputUnderline} />
                  </div>
                  <div>
                    <label style={fieldLabel}>Montant</label>
                    <SaisieMontantTva montantHt={formCmd.montant_ht} tauxTva={formCmd.taux_tva}
                      onChangeMontant={v => setFormCmd(p => ({ ...p, montant_ht: v }))}
                      onChangeTaux={v => setFormCmd(p => ({ ...p, taux_tva: v }))}
                      tauxSansEffet={formCmd.regime_tva === 'autoliquidation'} style={{ paddingTop: 7 }} />
                  </div>
                  <div>
                    <label style={fieldLabel}>Date commande</label>
                    <input type="date" value={formCmd.date_commande} onChange={e => setFormCmd(p => ({ ...p, date_commande: e.target.value }))}
                      style={inputUnderline} />
                  </div>
                  <div>
                    <label style={fieldLabel}>Statut</label>
                    <select value={formCmd.statut} onChange={e => setFormCmd(p => ({ ...p, statut: e.target.value }))}
                      style={{ ...inputUnderline, cursor: 'pointer' }}>
                      {STATUTS_CMD.map(s => <option key={s}>{s}</option>)}
                    </select>
                  </div>
                  <div>
                    <label style={fieldLabel}>TVA</label>
                    <select value={formCmd.regime_tva || 'normale'} onChange={e => setFormCmd(p => ({ ...p, regime_tva: e.target.value }))}
                      title="Autoliquidation : le fournisseur facture hors taxe, vous déclarez la TVA vous-même (sous-traitance BTP, article 283 du CGI)."
                      style={{ ...inputUnderline, cursor: 'pointer' }}>
                      <option value="normale">Normale (20 %)</option>
                      <option value="autoliquidation">Autoliquidation (sous-traitance BTP)</option>
                    </select>
                  </div>
                  <div style={{ gridColumn: '1 / -1' }}>
                    <label style={fieldLabel}>Devis ou facture fournisseur (PDF) *</label>
                    <input type="file" accept="application/pdf" onChange={e => setFileCmd(e.target.files[0] || null)}
                      style={{ width: '100%', fontSize: 13, fontFamily: fonts.display }} />
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button onClick={() => { setShowForm(false); setError(''); setShowLignesSelector(false); setFileCmd(null) }} style={btnGhost}>Annuler</button>
                  <button onClick={ajouterCommande} disabled={savingCmd} style={btnPrimary}>{savingCmd ? 'Création...' : 'Créer la commande'}</button>
                </div>
              </div>
            )}

            {commandes.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px 20px', color: colors.inkFaint, borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line }}>
                <div style={{ fontSize: 14, fontWeight: 500, color: colors.ink }}>Aucune commande</div>
              </div>
            ) : (
              <>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
                <label style={{ fontSize: 11, color: colors.inkMuted, display: 'flex', alignItems: 'center', gap: 8 }}>
                  Grouper par
                  <select value={groupeCmd} onChange={e => setGroupeCmd(e.target.value)}
                    style={{ ...inputUnderline, cursor: 'pointer', fontSize: 12, paddingTop: 2, paddingBottom: 2 }}>
                    <option value="">Aucun</option>
                    <option value="fournisseur">Fournisseur</option>
                    <option value="statut">Statut</option>
                  </select>
                </label>
              </div>
              <div style={{ background: colors.surface, border: '1px solid ' + colors.line, overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: colors.bg, borderBottom: '1px solid ' + colors.line }}>
                      {[
                        { label: 'Code CF', col: 'numero' },
                        { label: 'Statut', col: 'statut' },
                        { label: 'Date', col: 'date' },
                        { label: 'Fournisseur', col: 'fournisseur' },
                        { label: 'Description', col: 'description' },
                        { label: 'Achat HT', col: 'montant', right: true },
                        { label: 'Facturé', col: 'facture', right: true },
                        { label: 'TVA', col: 'tva' },
                        { label: 'Actions', col: null },
                      ].map(({ label, col, right }) => (
                        <th key={label} onClick={col ? () => toggleTriCmd(col) : undefined}
                          style={{ padding: '10px 14px', textAlign: right ? 'right' : 'left', color: colors.inkMuted, fontWeight: 500, whiteSpace: 'nowrap', cursor: col ? 'pointer' : 'default', userSelect: 'none' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, justifyContent: right ? 'flex-end' : 'flex-start', width: '100%' }}>
                            {label}
                            {col && triCmd.col === col && (
                              <span style={{ fontSize: 9, color: colors.focus }}>{triCmd.dir === 'asc' ? '▲' : '▼'}</span>
                            )}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      const renderLigneCommande = (c) => {
                      const isEdited = !!cmdEditees[c.id]
                      const inStyle = cellInput(isEdited)
                      // Tant qu'une commande Validée n'a pas été explicitement
                      // déverrouillée (clic sur le cadenas 🔒, voir plus bas),
                      // AUCUN champ de la ligne n'est modifiable — fini de
                      // tomber sur l'invite de motif au milieu d'une saisie,
                      // le cadenas est désormais le seul point d'entrée.
                      const verrouille = c.statut === 'Validée' && !cmdDeverrouillees.has(c.id)
                      // Au verrou existant s'ajoutent les droits par rôle
                      // (voir useDroits en haut du fichier) : modifier les
                      // champs d'une commande demande commande_modification,
                      // changer son statut (le passage à "Validée" en
                      // particulier) demande commande_validation.
                      const bloqueModif = verrouille || !aDroit('commande_modification')
                      const bloqueValidation = verrouille || !aDroit('commande_validation')
                      const styleBloqueModif = bloqueModif ? { opacity: 0.55, cursor: 'not-allowed' } : {}
                      const styleBloqueValidation = bloqueValidation ? { opacity: 0.55, cursor: 'not-allowed' } : {}
                      return (
                        <Fragment key={c.id}>
                        <tr id={'row-' + c.id} style={{ borderBottom: '1px solid ' + colors.line, borderLeft: c.id === focusId ? '2px solid ' + colors.focus : 'none' }}>
                          <td style={{ padding: '8px 14px', fontWeight: 600, color: colors.ink, fontSize: 12, whiteSpace: 'nowrap' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                              {c.statut === 'Validée' && !cmdDeverrouillees.has(c.id) && (
                                <button type="button" onClick={() => demanderDeverrouillage('Cette commande est validée — elle est normalement figée. Pourquoi la modifier ? (motif obligatoire, conservé dans l\'Historique)', cmdDeverrouillees, setCmdDeverrouillees, 'commandes', c.id)}
                                  title="Commande validée — figée, cliquer pour déverrouiller (modification tracée)"
                                  style={{ fontSize: 11, background: 'none', border: 'none', padding: 0, cursor: 'pointer', lineHeight: 1 }}>🔒</button>
                              )}
                              <input value={getCmdVal(c, 'numero')} onChange={e => editCmd(c.id, 'numero', e.target.value)} disabled={bloqueModif}
                                style={{ ...inStyle, width: 140, fontWeight: 600, color: colors.ink, ...styleBloqueModif }} />
                            </span>
                          </td>
                          <td style={{ padding: '8px 14px' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: colors.inkMuted }}>
                              <span style={marker(STATUT_COMMANDE_MARKER[getCmdVal(c, 'statut')])} />
                              <select value={getCmdVal(c, 'statut')} onChange={e => { editCmd(c.id, 'statut', e.target.value) }} disabled={bloqueValidation}
                                style={{ border: 'none', background: 'transparent', fontSize: 11, cursor: 'pointer', color: colors.inkMuted, fontFamily: fonts.display, ...styleBloqueValidation }}
                                title={verrouille ? 'Commande validée — cliquer sur le cadenas pour déverrouiller' : !aDroit('commande_validation') ? 'Droit "Valider une commande fournisseur" requis' : ''}>
                                {STATUTS_CMD.map(s => <option key={s}>{s}</option>)}
                              </select>
                            </span>
                          </td>
                          <td style={{ padding: '8px 14px', color: colors.inkFaint, whiteSpace: 'nowrap' }}>
                            <input type="date" value={getCmdVal(c, 'date_commande')} onChange={e => editCmd(c.id, 'date_commande', e.target.value)} disabled={bloqueModif}
                              style={{ ...inStyle, width: 120, color: colors.inkMuted, ...styleBloqueModif }} />
                          </td>
                          <td style={{ padding: '8px 14px' }}>
                            <SelecteurFournisseur fournisseurs={fournisseurs} value={getCmdVal(c, 'fournisseur_id') || ''} disabled={bloqueModif}
                              onChange={fournisseur_id => {
                                editCmd(c.id, 'fournisseur_id', fournisseur_id)
                                // Même pré-sélection automatique du régime de TVA qu'à la
                                // création — voir formCmd.fournisseur_id ci-dessus.
                                const f = fournisseurs.find(fr => fr.id === fournisseur_id)
                                editCmd(c.id, 'regime_tva', f?.autoliquidation ? 'autoliquidation' : 'normale')
                              }}
                              style={{ ...inStyle, width: 160, ...styleBloqueModif }} />
                          </td>
                          <td style={{ padding: '8px 14px' }}>
                            <input value={getCmdVal(c, 'description')} onChange={e => editCmd(c.id, 'description', e.target.value)} disabled={bloqueModif}
                              style={{ ...inStyle, minWidth: 200, ...styleBloqueModif }} />
                          </td>
                          <td style={{ padding: '8px 14px', textAlign: 'right' }}>
                            {/* 0% est une valeur valide (pas "non renseigné") : on chaîne les
                                ?? à la main plutôt que d'utiliser getCmdVal (qui réduit un
                                champ absent à '' puis, avec || 20, aurait aussi écrasé un vrai
                                0% choisi exprès — || traite 0 comme "faux" au même titre que
                                vide ou absent). */}
                            <SaisieMontantTva montantHt={getCmdVal(c, 'montant_ht')} tauxTva={cmdEditees[c.id]?.taux_tva ?? c.taux_tva ?? 20}
                              onChangeMontant={v => editCmd(c.id, 'montant_ht', v)} onChangeTaux={v => editCmd(c.id, 'taux_tva', v)}
                              tauxSansEffet={getCmdVal(c, 'regime_tva') === 'autoliquidation'}
                              disabled={bloqueModif} compact />
                          </td>
                          <td style={{ padding: '8px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                            {(() => {
                              // Rappel visuel de la part déjà facturée sur cette commande,
                              // pour éviter d'avoir à ouvrir chaque commande une à une
                              // (voir onglet Factures frs pour le détail des lignes).
                              const montantCmd = parseFloat(getCmdVal(c, 'montant_ht')) || 0
                              const montantFacture = facturesFrs.filter(f => f.commande_id === c.id).reduce((s, f) => s + (f.montant_ht || 0), 0)
                              if (montantCmd <= 0 && montantFacture <= 0) return <span style={{ fontSize: 11, color: colors.inkFaint }}>—</span>
                              const pct = montantCmd > 0 ? Math.round((montantFacture / montantCmd) * 100) : 100
                              const teinte = pct <= 0 ? colors.inkFaint : pct > 100 ? colors.danger : pct >= 100 ? colors.success : colors.warning
                              return (
                                <span title={fmt(montantFacture) + ' facturé sur ' + fmt(montantCmd)} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, justifyContent: 'flex-end' }}>
                                  <span style={{ width: 38, height: 4, borderRadius: 2, background: colors.line, overflow: 'hidden', flexShrink: 0 }}>
                                    <span style={{ display: 'block', height: '100%', width: Math.min(Math.max(pct, 0), 100) + '%', background: teinte }} />
                                  </span>
                                  <span style={{ fontSize: 11.5, fontWeight: 600, color: teinte, fontVariantNumeric: 'tabular-nums', minWidth: 30 }}>{pct}%</span>
                                </span>
                              )
                            })()}
                          </td>
                          <td style={{ padding: '8px 14px' }}>
                            <select value={getCmdVal(c, 'regime_tva') || 'normale'} onChange={e => editCmd(c.id, 'regime_tva', e.target.value)} disabled={bloqueModif}
                              title="Autoliquidation : le fournisseur facture hors taxe, vous déclarez la TVA vous-même (sous-traitance BTP, article 283 du CGI)."
                              style={{ border: 'none', borderBottom: '1px solid ' + (getCmdVal(c, 'regime_tva') === 'autoliquidation' ? colors.warning : 'transparent'), background: 'transparent', fontSize: 11, cursor: 'pointer', padding: '3px 2px', fontFamily: fonts.display,
                                color: getCmdVal(c, 'regime_tva') === 'autoliquidation' ? colors.warning : colors.inkMuted, ...styleBloqueModif }}>
                              <option value="normale">Normale</option>
                              <option value="autoliquidation">Autoliq.</option>
                            </select>
                          </td>
                          <td style={{ padding: '8px 14px', whiteSpace: 'nowrap' }}>
                            <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                              {isEdited && (
                                <button onClick={() => saveCmd(c.id)} style={quietLink}>Enregistrer</button>
                              )}
                              <button onClick={() => ouvrirApercuCommande({ ...c, ...cmdEditees[c.id], fournisseurs: fournisseurs.find(f => f.id === (cmdEditees[c.id]?.fournisseur_id || c.fournisseur_id)) })}
                                title="Aperçu du PDF" style={iconBtn()}><IconApercu /></button>
                              {c.statut === 'Validée' && (
                                <button onClick={() => ouvrirEnvoiCommande(c)} title="Envoyer la commande par email (PDF joint)" style={iconBtn()}><IconEnvoyer /></button>
                              )}
                              <button onClick={() => { if (expandedCmd === c.id) { setExpandedCmd(null) } else { setExpandedCmd(c.id); fetchCmdDocs(c.id) } }}
                                title={'Pièces jointes' + (cmdDocs[c.id]?.length > 0 ? ' (' + cmdDocs[c.id].length + ')' : '')} style={{ ...iconBtn(ACCENT_MARGE), position: 'relative' }}>
                                <IconPieces />
                                {cmdDocs[c.id]?.length > 0 && (
                                  <span style={{ position: 'absolute', top: -3, right: -3, fontSize: 9, fontWeight: 700, background: ACCENT_MARGE, color: colors.surface, borderRadius: 8, minWidth: 13, height: 13, display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 }}>
                                    {cmdDocs[c.id].length}
                                  </span>
                                )}
                              </button>
                              <button onClick={() => supprimer('commandes', c.id)} title="Supprimer" style={iconBtn(colors.danger)}><IconSupprimer /></button>
                            </div>
                          </td>
                        </tr>
                        {/* Zone documents commande */}
                        {expandedCmd === c.id && (
                          <tr key={c.id + '_docs'} style={{ background: colors.bg }}>
                            <td colSpan={9} style={{ padding: '12px 20px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 10 }}>
                                <span style={{ fontSize: 12, fontWeight: 600, color: ACCENT_MARGE }}>Pièces jointes — {c.numero}</span>
                                <label style={{ ...quietLink, cursor: 'pointer' }}>
                                  {uploadingDoc === c.id ? '...' : '+ Ajouter'}
                                  <input type="file" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx" style={{ display: 'none' }}
                                    onChange={async (e) => {
                                      const file = e.target.files[0]; if (!file) return
                                      setUploadingDoc(c.id)
                                      await uploadDoc(file, 'commandes/' + c.id, () => fetchCmdDocs(c.id))
                                      setUploadingDoc(null)
                                      e.target.value = ''
                                    }} />
                                </label>
                              </div>
                              {!cmdDocs[c.id] || cmdDocs[c.id].length === 0 ? (
                                <div style={{ fontSize: 12, color: colors.inkFaint, fontStyle: 'italic' }}>Aucun document — ajoutez le devis fournisseur, bon de livraison...</div>
                              ) : (
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
                                  {cmdDocs[c.id].map(doc => (
                                    <div key={doc.name} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '5px 0', fontSize: 12 }}>
                                      <a href={getDocUrl('commandes/' + c.id + '/' + doc.name)} target="_blank" rel="noopener noreferrer" style={{ ...quietLink, color: ACCENT_MARGE, borderBottomColor: ACCENT_MARGE, maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {doc.name.replace(/^\d+_/, '')}
                                      </a>
                                      <button onClick={() => deleteCmdDoc(c.id, 'commandes/' + c.id + '/' + doc.name)}
                                        style={{ background: 'none', border: 'none', color: colors.danger, cursor: 'pointer', fontSize: 11, padding: 0 }}>✕</button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                        </Fragment>
                      )
                      }

                      // Tri (clic sur un en-tête de colonne, voir
                      // toggleTriCmd/valeurTriCmd) appliqué avant un éventuel
                      // regroupement ci-dessous.
                      const commandesTriees = [...commandes]
                      if (triCmd.col) {
                        commandesTriees.sort((a, b) => {
                          const va = valeurTriCmd(a, triCmd.col)
                          const vb = valeurTriCmd(b, triCmd.col)
                          const cmp = (typeof va === 'number' && typeof vb === 'number') ? va - vb : String(va).localeCompare(String(vb), 'fr')
                          return triCmd.dir === 'asc' ? cmp : -cmp
                        })
                      }

                      if (!groupeCmd) return commandesTriees.map(renderLigneCommande)

                      // Regroupement "Grouper par" (Fournisseur / Statut) —
                      // sections repliables avec sous-total (Achat HT), même
                      // principe visuel que les lots de l'onglet Lignes
                      // (voir lotsReduits).
                      const groupes = new Map()
                      commandesTriees.forEach(c => {
                        const label = groupeCmd === 'fournisseur' ? (c.fournisseurs?.nom || 'Sans fournisseur') : (c.statut || 'Sans statut')
                        if (!groupes.has(label)) groupes.set(label, [])
                        groupes.get(label).push(c)
                      })
                      const groupesTries = Array.from(groupes.entries()).sort((a, b) => groupeCmd === 'statut'
                        ? STATUTS_CMD.indexOf(a[0]) - STATUTS_CMD.indexOf(b[0])
                        : a[0].localeCompare(b[0], 'fr'))

                      return groupesTries.flatMap(([label, items]) => {
                        const reduit = !!groupesCmdReduits[label]
                        const sousTotal = items.reduce((s, c) => s + (parseFloat(getCmdVal(c, 'montant_ht')) || 0), 0)
                        return [
                          <tr key={'grp-' + label} onClick={() => setGroupesCmdReduits(p => ({ ...p, [label]: !p[label] }))}
                            style={{ background: colors.bg, borderBottom: '1px solid ' + colors.line, cursor: 'pointer' }}>
                            <td colSpan={9} style={{ padding: '8px 14px' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                  <span style={{ fontSize: 12, color: colors.inkFaint, transition: 'transform 0.2s', display: 'inline-block', transform: reduit ? 'rotate(-90deg)' : 'rotate(0deg)' }}>▼</span>
                                  <span style={{ fontWeight: 600, fontSize: 12 }}>{label}</span>
                                  <span style={{ fontSize: 11, color: colors.inkFaint }}>({items.length})</span>
                                </span>
                                <span style={{ fontSize: 12, fontWeight: 600, color: colors.focus, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{fmt(sousTotal)}</span>
                              </div>
                            </td>
                          </tr>,
                          ...(reduit ? [] : items.map(renderLigneCommande)),
                        ]
                      })
                    })()}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>
        )}

        {/* ── FACTURES FRS ── */}
        {tab === 'factures_frs' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ fontSize: 15, fontWeight: 600 }}>Factures fournisseurs · <span style={{ color: colors.warning, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{fmt(totalFfrs)}</span></div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button onClick={verifierQontoFrs} disabled={rapprochementBusy === 'frs'} style={btnGhost}>
                  {rapprochementBusy === 'frs' ? 'Vérification...' : 'Vérifier sur Qonto'}
                </button>
                <button onClick={() => {
                  setShowForm(true); setError(''); setEcheanceFfrsVerrouillee(true)
                  // Pré-remplit la date de facture avec aujourd'hui (même
                  // réflexe que "+ Nouvelle commande" ci-dessus) : sans ça,
                  // le champ reste vide tant qu'on n'y touche pas, alors que
                  // le PDF/l'aperçu affiche malgré tout la date du jour en
                  // valeur par défaut — l'écart entre "visuellement daté" et
                  // "vraiment enregistré en base" fait sortir la facture du
                  // Compte de résultat (voir Resultat.jsx, sansDate) sans
                  // que ce soit visible. Reste modifiable/effaçable si la
                  // date réelle de la facture fournisseur est différente.
                  const dateFacture = new Date().toISOString().split('T')[0]
                  setFormFfrs(p => ({ ...p, date_facture: dateFacture, date_echeance: echeanceFfrsAuto(dateFacture, p.fournisseur_id) }))
                }} style={btnPrimary}>+ Nouvelle facture</button>
              </div>
            </div>
            {rapprochementError && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>{rapprochementError}</div>}
            {suggestionsQontoFrs.length > 0 && (
              <div style={{ borderLeft: '2px solid ' + colors.warning, padding: '10px 14px', marginBottom: 16 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: colors.ink, marginBottom: 8 }}>Correspondances Qonto à valider ({suggestionsQontoFrs.length})</div>
                {suggestionsQontoFrs.map(r => (
                  <div key={r.facture.id} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', padding: '8px 0', borderTop: '1px solid ' + colors.line }}>
                    <div style={{ fontSize: 12 }}>
                      <strong>{r.facture.numero}</strong> ({fmt(r.facture.montant_ht)} HT) ↔ {r.transaction.label || r.transaction.reference || 'Transaction Qonto'} — {(Number(r.transaction.amount_cents || 0) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € ({r.base}){r.confiance === 'partiel' && <span style={{ color: colors.warning, fontWeight: 600 }}> · il restera {fmt(r.reste)} TTC</span>}
                    </div>
                    <button onClick={() => confirmerSuggestionQonto('factures_frs', r)} disabled={rapprochementBusy === 'confirm:' + r.facture.id} style={quietLink}>
                      {rapprochementBusy === 'confirm:' + r.facture.id ? '...' : r.confiance === 'partiel' ? 'Enregistrer ce paiement' : 'Marquer payée'}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {showForm && (
              <div style={{ background: colors.surface, padding: 20, border: '1px solid ' + colors.line, marginBottom: 16 }}>
                <h4 style={{ margin: '0 0 14px', fontSize: 14, fontWeight: 600 }}>Nouvelle facture fournisseur</h4>
                {error && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>{error}</div>}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
                  <div><label style={fieldLabel}>N° facture *</label>
                    <input value={formFfrs.numero} onChange={e => setFormFfrs(p => ({ ...p, numero: e.target.value }))} placeholder="FAC-2026-001"
                      style={inputUnderline} /></div>
                  <div><label style={fieldLabel}>Fournisseur</label>
                    <SelecteurFournisseur fournisseurs={fournisseurs} value={formFfrs.fournisseur_id}
                      onChange={fournisseur_id => setFormFfrs(p => ({ ...p, fournisseur_id, date_echeance: echeanceFfrsVerrouillee ? echeanceFfrsAuto(p.date_facture, fournisseur_id) : p.date_echeance }))}
                      style={inputUnderline} /></div>
                  <div><label style={fieldLabel}>Commande liée</label>
                    <select value={formFfrs.commande_id} onChange={e => setFormFfrs(p => ({ ...p, commande_id: e.target.value }))}
                      style={{ ...inputUnderline, cursor: 'pointer' }}>
                      <option value=''>— Aucune —</option>{commandes.map(c => <option key={c.id} value={c.id}>{(c.numero || c.description) + mentionStatutCommande(c)}</option>)}</select>
                    {blocageCommande(commandes.find(c => c.id === formFfrs.commande_id)) && (
                      <div style={{ fontSize: 11.5, color: colors.danger, marginTop: 4 }}>{blocageCommande(commandes.find(c => c.id === formFfrs.commande_id))}</div>
                    )}</div>
                  <div><label style={fieldLabel}>Montant</label>
                    <SaisieMontantTva montantHt={formFfrs.montant_ht} tauxTva={formFfrs.taux_tva}
                      onChangeMontant={v => setFormFfrs(p => ({ ...p, montant_ht: v }))}
                      onChangeTaux={v => setFormFfrs(p => ({ ...p, taux_tva: v }))} style={{ paddingTop: 7 }} /></div>
                  <div><label style={fieldLabel}>Date facture *</label>
                    <input type="date" value={formFfrs.date_facture} onChange={e => { const date_facture = e.target.value; setFormFfrs(p => ({ ...p, date_facture, date_echeance: echeanceFfrsVerrouillee ? echeanceFfrsAuto(date_facture, p.fournisseur_id) : p.date_echeance })) }}
                      style={inputUnderline} /></div>
                  <div><label style={fieldLabel}>Date échéance * {echeanceFfrsVerrouillee && <span style={{ color: colors.inkFaint, fontWeight: 400, textTransform: 'none' }}>(auto)</span>}</label>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                      <input type="date" value={formFfrs.date_echeance} disabled={echeanceFfrsVerrouillee} onChange={e => setFormFfrs(p => ({ ...p, date_echeance: e.target.value }))}
                        style={{ ...inputUnderline, flex: 1, color: echeanceFfrsVerrouillee ? colors.inkMuted : colors.ink }} />
                      {echeanceFfrsVerrouillee ? (
                        <button type="button" title="Modifier l'échéance manuellement"
                          onClick={() => { if (confirm('L\'échéance est calculée automatiquement à partir des conditions de paiement du fournisseur. La modifier manuellement ?')) setEcheanceFfrsVerrouillee(false) }}
                          style={quietLink}>Déverrouiller</button>
                      ) : (
                        <button type="button" title="Revenir au calcul automatique" onClick={() => { setEcheanceFfrsVerrouillee(true); setFormFfrs(p => ({ ...p, date_echeance: echeanceFfrsAuto(p.date_facture, p.fournisseur_id) })) }}
                          style={quietLink}>Auto</button>
                      )}
                    </div></div>
                  <div><label style={fieldLabel}>Statut</label>
                    <select value={formFfrs.statut} onChange={e => setFormFfrs(p => ({ ...p, statut: e.target.value }))}
                      style={{ ...inputUnderline, cursor: 'pointer' }}>
                      {STATUTS_FFRS.map(s => <option key={s}>{s}</option>)}</select></div>
                  <div style={{ gridColumn: '1 / -1' }}>
                    <label style={fieldLabel}>PDF de la facture (reçu du fournisseur) *</label>
                    <input type="file" accept="application/pdf" onChange={e => setFileFfrs(e.target.files[0] || null)}
                      style={{ width: '100%', fontSize: 13, fontFamily: fonts.display }} />
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button onClick={() => { setShowForm(false); setError(''); setFileFfrs(null) }} style={btnGhost}>Annuler</button>
                  <button onClick={ajouterFactureFrs} disabled={savingFactureFrs} style={btnPrimary}>{savingFactureFrs ? 'Ajout...' : 'Ajouter'}</button>
                </div>
              </div>
            )}
            {pennylaneError && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>Pennylane : {pennylaneError}</div>}
            {facturesFrs.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px 20px', color: colors.inkFaint, borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line }}>
                <div style={{ fontSize: 14, fontWeight: 500, color: colors.ink }}>Aucune facture fournisseur</div>
              </div>
            ) : (
              <>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
                <label style={{ fontSize: 11, color: colors.inkMuted, display: 'flex', alignItems: 'center', gap: 8 }}>
                  Grouper par
                  <select value={groupeFfrs} onChange={e => setGroupeFfrs(e.target.value)}
                    style={{ ...inputUnderline, cursor: 'pointer', fontSize: 12, paddingTop: 2, paddingBottom: 2 }}>
                    <option value="">Aucun</option>
                    <option value="fournisseur">Fournisseur</option>
                    <option value="statut">Statut</option>
                  </select>
                </label>
              </div>
              <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', background: colors.surface, border: '1px solid ' + colors.line, fontSize: 13 }}>
                <thead><tr style={{ background: colors.bg, borderBottom: '1px solid ' + colors.line }}>
                  {[
                    { label: 'N°', col: 'numero' },
                    { label: 'Fournisseur', col: 'fournisseur' },
                    { label: 'Commande', col: 'commande' },
                    { label: 'Date', col: 'date' },
                    { label: 'Échéance', col: 'echeance' },
                    { label: 'Montant HT', col: 'montant', right: true },
                    { label: 'Statut', col: 'statut' },
                    { label: 'Pennylane', col: null },
                    { label: '', col: null },
                  ].map(({ label, col, right }) => (
                    <th key={label || 'actions'} onClick={col ? () => toggleTriFfrs(col) : undefined}
                      style={{ padding: '10px 14px', textAlign: right ? 'right' : 'left', color: colors.inkMuted, fontWeight: 500, cursor: col ? 'pointer' : 'default', userSelect: 'none' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, justifyContent: right ? 'flex-end' : 'flex-start', width: '100%' }}>
                        {label}
                        {col && triFfrs.col === col && (
                          <span style={{ fontSize: 9, color: colors.focus }}>{triFfrs.dir === 'asc' ? '▲' : '▼'}</span>
                        )}
                      </span>
                    </th>
                  ))}
                </tr></thead>
                <tbody>
                  {(() => {
                    const renderLigneFacFrs = (f) => {
                    const isEdited = !!facFrsEditees[f.id]
                    const inStyle = cellInput(isEdited)
                    const enRetard = !estAvoir(f) && f.statut === 'À payer' && f.date_echeance && new Date(f.date_echeance) < new Date()
                    // Avoirs déjà imputés sur cette facture (voir lib/avoirsFrs.js).
                    const avoirsImputes = estAvoir(f) ? [] : avoirsDeLaFacture(f, facturesFrs)
                    // Même principe que côté commandes : rien n'est modifiable
                    // tant que le cadenas n'a pas été cliqué explicitement.
                    const verrouille = !facFrsDeverrouillees.has(f.id)
                    const styleVerrouille = verrouille ? { opacity: 0.55, cursor: 'not-allowed' } : {}
                    return (
                    <tr key={f.id} id={'row-' + f.id} style={{ borderBottom: '1px solid ' + colors.line, borderLeft: f.id === focusId ? '2px solid ' + colors.focus : enRetard ? '2px solid ' + colors.danger : 'none' }}>
                      <td style={{ padding: '8px 14px', fontWeight: 500 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          {!facFrsDeverrouillees.has(f.id) && (
                            <button type="button" onClick={() => demanderDeverrouillage('Cette facture fournisseur est verrouillée (justificatif comptable). Pourquoi la modifier ? (motif obligatoire, conservé dans l\'Historique)', facFrsDeverrouillees, setFacFrsDeverrouillees, 'factures_frs', f.id)}
                              title="Facture fournisseur — figée dès la création, cliquer pour déverrouiller (modification tracée)"
                              style={{ fontSize: 11, background: 'none', border: 'none', padding: 0, cursor: 'pointer', lineHeight: 1 }}>🔒</button>
                          )}
                          <input value={getFacFrsVal(f, 'numero')} onChange={e => editFacFrs(f.id, 'numero', e.target.value)} disabled={verrouille} style={{ ...inStyle, width: 110, fontWeight: 600, ...styleVerrouille }} />
                          {/* Avoir fournisseur (montant négatif, voir
                              sql/avoir_facture_frs_migration.sql et la
                              Boîte de réception). */}
                          {f.type_facture === 'avoir' && (
                            <span title={f.facture_origine_numero ? 'Avoir sur la facture ' + f.facture_origine_numero : 'Avoir fournisseur'}
                              style={{ fontSize: 10, fontWeight: 600, color: colors.danger, border: '1px solid ' + colors.danger, padding: '0 5px', whiteSpace: 'nowrap' }}>Avoir</span>
                          )}
                        </span>
                      </td>
                      <td style={{ padding: '8px 14px' }}>
                        <SelecteurFournisseur fournisseurs={fournisseurs} value={getFacFrsVal(f, 'fournisseur_id') || ''} disabled={verrouille}
                          onChange={fournisseur_id => editFacFrs(f.id, 'fournisseur_id', fournisseur_id)}
                          style={{ ...inStyle, width: 140, ...styleVerrouille }} />
                      </td>
                      <td style={{ padding: '8px 14px' }}>
                        <select value={getFacFrsVal(f, 'commande_id') || ''} onChange={e => editFacFrs(f.id, 'commande_id', e.target.value)} disabled={verrouille}
                          style={{ ...inStyle, width: 140, cursor: 'pointer', fontSize: 12, ...styleVerrouille }}>
                          <option value=''>— Aucune —</option>
                          {commandes.map(c => <option key={c.id} value={c.id}>{(c.numero || c.description) + mentionStatutCommande(c)}</option>)}
                        </select>
                      </td>
                      <td style={{ padding: '8px 14px', color: colors.inkFaint }}>
                        <input type="date" value={getFacFrsVal(f, 'date_facture')} onChange={e => editFacFrs(f.id, 'date_facture', e.target.value)} disabled={verrouille} style={{ ...inStyle, width: 130, ...styleVerrouille }} />
                      </td>
                      <td style={{ padding: '8px 14px' }}>
                        <input type="date" value={getFacFrsVal(f, 'date_echeance')} onChange={e => editFacFrsEcheance(f.id, e.target.value)} disabled={verrouille}
                          style={{ ...inStyle, width: 130, color: enRetard ? colors.danger : colors.ink, ...styleVerrouille }} />
                      </td>
                      <td style={{ padding: '8px 14px', textAlign: 'right' }}>
                        {/* 0% est une valeur valide, pas "non renseigné" — voir le même
                            commentaire côté commandes ci-dessus (|| 20 écraserait un vrai 0%). */}
                        <SaisieMontantTva montantHt={getFacFrsVal(f, 'montant_ht')} tauxTva={facFrsEditees[f.id]?.taux_tva ?? f.taux_tva ?? 20}
                          onChangeMontant={v => editFacFrs(f.id, 'montant_ht', v)} onChangeTaux={v => editFacFrs(f.id, 'taux_tva', v)}
                          disabled={verrouille} compact />
                      </td>
                      <td style={{ padding: '8px 14px' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: colors.inkMuted }}>
                          <span style={marker(STATUT_FFRS_MARKER[getFacFrsVal(f, 'statut')])} />
                          <select value={getFacFrsVal(f, 'statut')} onChange={e => editFacFrs(f.id, 'statut', e.target.value)} disabled={verrouille || !aDroit('facture_frs_validation')}
                            title={!aDroit('facture_frs_validation') ? 'Droit "Valider une facture fournisseur" requis' : ''}
                            style={{ border: 'none', background: 'transparent', fontSize: 11, cursor: 'pointer', color: colors.inkMuted, fontFamily: fonts.display, ...styleVerrouille }}>
                            {STATUTS_FFRS.map(s => <option key={s}>{s}</option>)}
                          </select>
                        </span>
                        {enRetard && (
                          <div style={{ fontSize: 10, marginTop: 4, color: colors.danger, fontWeight: 600 }}>
                            Impayée (en retard){avoirsImputes.length ? ' · reste ' + fmt(resteApresAvoirs(f, facturesFrs)) : ''}
                          </div>
                        )}
                        {/* Avoirs fournisseurs : imputé sur quelle facture, ou
                            choix de la facture à solder ; côté facture,
                            soldée (ou reste dû) par avoir. */}
                        {estAvoir(f) ? (
                          f.facture_origine_id ? (
                            <div style={{ fontSize: 10, marginTop: 4, color: colors.inkMuted }}>Imputé sur {f.facture_origine_numero || 'la facture d\'origine'}</div>
                          ) : f.statut !== 'Payée' && facturesImputables(f, facturesFrs).length > 0 && (
                            <select value="" onChange={e => imputerAvoirDepuisProjet(f, e.target.value)} disabled={!aDroit('facture_frs_validation')}
                              title="Choisir la facture que cet avoir vient solder ou réduire"
                              style={{ display: 'block', marginTop: 4, fontSize: 10, border: '1px solid ' + colors.warning, color: colors.warning, background: 'transparent', fontFamily: fonts.display, cursor: 'pointer' }}>
                              <option value="">Imputer sur…</option>
                              {facturesImputables(f, facturesFrs).map(x => <option key={x.id} value={x.id}>{(x.numero || 'Sans numéro') + ' — reste ' + fmt(resteApresAvoirs(x, facturesFrs))}</option>)}
                            </select>
                          )
                        ) : avoirsImputes.length > 0 && !enRetard && (
                          <div style={{ fontSize: 10, marginTop: 4, color: resteApresAvoirs(f, facturesFrs) <= 0.01 ? colors.success : colors.warning }}>
                            {resteApresAvoirs(f, facturesFrs) <= 0.01
                              ? 'Soldée par avoir ' + avoirsImputes.map(a => a.numero).filter(Boolean).join(', ')
                              : 'Reste ' + fmt(resteApresAvoirs(f, facturesFrs)) + ' après avoir'}
                          </div>
                        )}
                        {f.qonto_transaction_id ? (
                          <div title={'Rapproché avec une transaction Qonto (' + (f.qonto_match_confiance === 'exact' ? 'numéro + montant' : 'montant seul') + '), le ' + (f.qonto_matched_at ? new Date(f.qonto_matched_at).toLocaleDateString('fr-FR') : '?')}
                            style={{ fontSize: 10, marginTop: 4, color: colors.focus }}>
                            Qonto{f.qonto_match_confiance === 'montant' ? ' (manuel)' : ''}
                          </div>
                        ) : f.statut === 'Payée' && !estAvoir(f) && avoirsImputes.length === 0 ? (
                          <div style={{ fontSize: 10, marginTop: 4, color: colors.inkFaint }}>saisi manuellement</div>
                        ) : null}
                        <PaiementsFacture facture={frsAvecPaiements([f])[0]} />
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        {f.pennylane_invoice_id ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span style={{ fontSize: 11, color: ACCENT_MARGE, fontWeight: 500 }}>{f.pennylane_statut || 'Envoyée'}</span>
                            <button onClick={() => actualiserFactureFrsPennylane(f)} disabled={pennylaneBusy === f.id} style={{ ...quietLink, color: ACCENT_MARGE, borderBottomColor: ACCENT_MARGE }}>
                              {pennylaneBusy === f.id ? '...' : 'Actualiser'}
                            </button>
                          </div>
                        ) : f.pennylane_synced_at ? (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: colors.inkMuted }}>
                            <span style={marker(colors.success)} />Envoyée par email le {new Date(f.pennylane_synced_at).toLocaleDateString('fr-FR')}
                          </span>
                        ) : (
                          <span style={{ fontSize: 11, color: colors.inkFaint }}>—</span>
                        )}
                      </td>
                      <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                          {isEdited && (
                            <button onClick={() => saveFacFrs(f)} disabled={pennylaneBusy === f.id} style={quietLink}>Enregistrer</button>
                          )}
                          {f.fichier_path && (
                            <button onClick={() => ouvrirApercuFichier('Facture ' + (f.numero || f.fournisseurs?.nom || ''), f.fichier_path)}
                              title="Revoir le PDF de la facture" style={iconBtn(ACCENT_MARGE)}><IconApercu /></button>
                          )}
                          <button onClick={() => supprimer('factures_frs', f.id)} title="Supprimer" style={iconBtn(colors.danger)}><IconSupprimer /></button>
                        </div>
                      </td>
                    </tr>
                    )
                    }

                    // Tri (voir toggleTriFfrs/valeurTriFfrs) puis regroupement
                    // éventuel — même principe que Commandes fournisseurs.
                    const facturesFrsTriees = [...facturesFrs]
                    if (triFfrs.col) {
                      facturesFrsTriees.sort((a, b) => {
                        const va = valeurTriFfrs(a, triFfrs.col)
                        const vb = valeurTriFfrs(b, triFfrs.col)
                        const cmp = (typeof va === 'number' && typeof vb === 'number') ? va - vb : String(va).localeCompare(String(vb), 'fr')
                        return triFfrs.dir === 'asc' ? cmp : -cmp
                      })
                    }

                    if (!groupeFfrs) return facturesFrsTriees.map(renderLigneFacFrs)

                    const groupes = new Map()
                    facturesFrsTriees.forEach(f => {
                      const label = groupeFfrs === 'fournisseur' ? (f.fournisseurs?.nom || 'Sans fournisseur') : (f.statut || 'Sans statut')
                      if (!groupes.has(label)) groupes.set(label, [])
                      groupes.get(label).push(f)
                    })
                    const groupesTries = Array.from(groupes.entries()).sort((a, b) => groupeFfrs === 'statut'
                      ? STATUTS_FFRS.indexOf(a[0]) - STATUTS_FFRS.indexOf(b[0])
                      : a[0].localeCompare(b[0], 'fr'))

                    return groupesTries.flatMap(([label, items]) => {
                      const reduit = !!groupesFfrsReduits[label]
                      const sousTotal = items.reduce((s, f) => s + (parseFloat(getFacFrsVal(f, 'montant_ht')) || 0), 0)
                      return [
                        <tr key={'grp-' + label} onClick={() => setGroupesFfrsReduits(p => ({ ...p, [label]: !p[label] }))}
                          style={{ background: colors.bg, borderBottom: '1px solid ' + colors.line, cursor: 'pointer' }}>
                          <td colSpan={9} style={{ padding: '8px 14px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontSize: 12, color: colors.inkFaint, transition: 'transform 0.2s', display: 'inline-block', transform: reduit ? 'rotate(-90deg)' : 'rotate(0deg)' }}>▼</span>
                                <span style={{ fontWeight: 600, fontSize: 12 }}>{label}</span>
                                <span style={{ fontSize: 11, color: colors.inkFaint }}>({items.length})</span>
                              </span>
                              <span style={{ fontSize: 12, fontWeight: 600, color: colors.warning, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{fmt(sousTotal)}</span>
                            </div>
                          </td>
                        </tr>,
                        ...(reduit ? [] : items.map(renderLigneFacFrs)),
                      ]
                    })
                  })()}
                </tbody>
              </table>
              </div>
              </>
            )}
          </div>
        )}

        {/* ── FACTURES CLI ── */}
        {tab === 'factures_cli' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 600 }}>Factures clients · <span style={{ color: colors.success, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{fmt(totalFcli)}</span></div>
                {/* Reste à facturer / % déjà facturé — par rapport au budget
                    vente du devis (montantFacturable/resteAFacturer, voir plus
                    haut), même base que le récapitulatif affiché dans le
                    formulaire "+ Nouvelle facture" ci-dessous. N'a de sens
                    que si le devis a des lignes chiffrées. */}
                {montantFacturable > 0 && (
                  <div style={{ fontSize: 12, color: colors.inkMuted, marginTop: 4 }}>
                    Reste à facturer : <span style={{ fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: resteAFacturer >= 0 ? colors.ink : colors.danger }}>{fmt(resteAFacturer)}</span>
                    {' '}· <span style={{ fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: colors.ink }}>{(totalFcli / montantFacturable * 100).toFixed(1)}%</span> déjà facturé
                  </div>
                )}
                {avenantEnAttente && (
                  <div style={{ fontSize: 12, color: colors.warning, marginTop: 4 }}>
                    Avenant de {comparaisonAvenant.ecart > 0 ? '+' : ''}{fmt(comparaisonAvenant.ecart)} en attente de validation : il ne peut pas être facturé avant d'être validé (onglet Lignes).
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button onClick={verifierQontoCli} disabled={rapprochementBusy === 'cli'} style={btnGhost}>
                  {rapprochementBusy === 'cli' ? 'Vérification...' : 'Vérifier sur Qonto'}
                </button>
                {aDroit('facturation_client') && (
                  <button onClick={() => {
                    setShowForm(true); setError(''); setEcheanceFcliVerrouillee(true)
                    // Même pré-remplissage que côté factures fournisseurs
                    // ci-dessus (voir le commentaire associé) — ici c'est
                    // encore plus net puisque c'est Louis lui-même qui émet
                    // la facture : la date du jour est la bonne valeur par
                    // défaut dans l'immense majorité des cas.
                    const dateFacture = new Date().toISOString().split('T')[0]
                    setFormFcli(p => ({ ...p, date_facture: dateFacture, date_echeance: echeanceFcliAuto(dateFacture, p.type_facture === 'acompte' && p.paiement_comptant) }))
                  }} style={btnPrimary}>+ Nouvelle facture</button>
                )}
              </div>
            </div>
            {rapprochementError && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>{rapprochementError}</div>}
            {suggestionsQontoCli.length > 0 && (
              <div style={{ borderLeft: '2px solid ' + colors.success, padding: '10px 14px', marginBottom: 16 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: colors.ink, marginBottom: 8 }}>Correspondances Qonto à valider ({suggestionsQontoCli.length})</div>
                {suggestionsQontoCli.map(r => (
                  <div key={r.facture.id} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', padding: '8px 0', borderTop: '1px solid ' + colors.line }}>
                    <div style={{ fontSize: 12 }}>
                      <strong>{r.facture.numero}</strong> ({fmt(r.facture.montant_ht)} HT) ↔ {r.transaction.label || r.transaction.reference || 'Transaction Qonto'} — {(Number(r.transaction.amount_cents || 0) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € ({r.base}){r.confiance === 'partiel' && <span style={{ color: colors.warning, fontWeight: 600 }}> · il restera {fmt(r.reste)} TTC</span>}
                    </div>
                    <button onClick={() => confirmerSuggestionQonto('factures_cli', r)} disabled={rapprochementBusy === 'confirm:' + r.facture.id} style={quietLink}>
                      {rapprochementBusy === 'confirm:' + r.facture.id ? '...' : r.confiance === 'partiel' ? 'Enregistrer ce paiement' : 'Marquer payée'}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {showForm && (
              <div style={{ background: colors.surface, padding: 20, border: '1px solid ' + colors.line, marginBottom: 16 }}>
                <h4 style={{ margin: '0 0 14px', fontSize: 14, fontWeight: 600 }}>{formFcli.type_facture === 'avoir' ? 'Nouvel avoir' : 'Nouvelle facture client'}</h4>
                {error && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>{error}</div>}
                {formFcli.type_facture === 'avoir' ? (
                  // Le recap "Budget vente / Déjà facturé / Reste à facturer"
                  // n'a pas de sens pour un avoir (il ne consomme pas le
                  // budget du devis, il vient en déduction du CA déjà
                  // facturé) — remplacé par une note simple.
                  <div style={{ borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line, padding: '12px 0', marginBottom: 14, fontSize: 12, color: colors.inkMuted }}>
                    Un avoir vient en déduction du Chiffre d'affaires et de la TVA collectée du Compte de résultat — il n'affecte pas le suivi du budget devis ci-dessus.
                  </div>
                ) : (() => {
                  const saisie = parseFloat(formFcli.montant_ht) || 0
                  const resteApres = resteAFacturer - saisie
                  const pctSaisi = montantFacturable > 0 ? (saisie / montantFacturable * 100) : 0
                  return (
                    <div style={{ borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line, padding: '12px 0', marginBottom: 14, display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                      <div>
                        <div style={fieldLabel}>{comparaisonAvenant ? 'Montant signé' : 'Budget vente (devis)'}</div>
                        <div style={{ fontSize: 14, fontWeight: 700, color: colors.ink, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{fmt(montantFacturable)}</div>
                      </div>
                      <div>
                        <div style={fieldLabel}>Déjà facturé</div>
                        <div style={{ fontSize: 14, fontWeight: 700, color: colors.success, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{fmt(totalFcli)}{montantFacturable > 0 && <span style={{ fontSize: 11, color: colors.inkMuted, fontWeight: 400 }}> · {(totalFcli / montantFacturable * 100).toFixed(1)}%</span>}</div>
                      </div>
                      <div>
                        <div style={fieldLabel}>{saisie > 0 ? 'Reste après cette facture' : 'Reste à facturer'}</div>
                        <div style={{ fontSize: 14, fontWeight: 700, color: resteApres >= 0 ? colors.success : colors.danger, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{fmt(resteApres)}</div>
                      </div>
                      {saisie > 0 && (
                        <div style={{ gridColumn: '1 / -1', fontSize: 11, color: colors.inkMuted }}>
                          Cette facture représente <strong style={{ color: colors.ink }}>{pctSaisi.toFixed(1)}%</strong> du budget vente du devis.
                        </div>
                      )}
                      {resteApres < 0 && (
                        <div style={{ gridColumn: '1 / -1', fontSize: 11, color: colors.danger }}>
                          Ce montant dépasse le reste à facturer sur le devis de {fmt(Math.abs(resteApres))}.
                        </div>
                      )}
                    </div>
                  )
                })()}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
                  <div><label style={fieldLabel}>N° facture</label>
                    <div style={{ fontSize: 13, color: colors.inkFaint, fontStyle: 'italic', padding: '8px 2px' }}>
                      Généré automatiquement à la création
                    </div></div>
                  <div><label style={fieldLabel}>{formFcli.type_facture === 'avoir' ? "Montant de l'avoir (€)" : 'Montant HT (€)'}</label>
                    <input type="number" min="0" value={formFcli.montant_ht} onChange={e => { setFormFcli(p => ({ ...p, montant_ht: e.target.value })); setFormFcliPct('') }}
                      style={inputUnderline} />
                    {formFcli.type_facture === 'avoir' && (
                      <div style={{ fontSize: 11, color: colors.inkFaint, marginTop: 4 }}>Saisis un montant positif — il sera enregistré en négatif (déduction du CA).</div>
                    )}</div>
                  <div><label style={fieldLabel}>— ou % du devis</label>
                    <div style={{ position: 'relative' }}>
                      <input type="number" min="0" max="100" value={formFcliPct} placeholder="Ex: 30" disabled={montantFacturable <= 0}
                        onChange={e => {
                          const pct = e.target.value
                          setFormFcliPct(pct)
                          const montant = montantFacturable > 0 && pct !== '' ? (montantFacturable * parseFloat(pct) / 100) : ''
                          setFormFcli(p => ({ ...p, montant_ht: montant === '' ? '' : montant.toFixed(2) }))
                        }}
                        style={{ ...inputUnderline, paddingRight: 20 }} />
                      <span style={{ position: 'absolute', right: 2, top: '50%', transform: 'translateY(-50%)', fontSize: 12, color: colors.inkFaint }}>%</span>
                    </div></div>
                  <div><label style={fieldLabel}>Date facture</label>
                    <input type="date" value={formFcli.date_facture} onChange={e => { const date_facture = e.target.value; setFormFcli(p => ({ ...p, date_facture, date_echeance: echeanceFcliVerrouillee ? echeanceFcliAuto(date_facture, p.type_facture === 'acompte' && p.paiement_comptant) : p.date_echeance })) }}
                      style={inputUnderline} /></div>
                  <div><label style={fieldLabel}>Date échéance {echeanceFcliVerrouillee && <span style={{ color: colors.inkFaint, fontWeight: 400, textTransform: 'none' }}>(auto)</span>}</label>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                      <input type="date" value={formFcli.date_echeance} disabled={echeanceFcliVerrouillee} onChange={e => setFormFcli(p => ({ ...p, date_echeance: e.target.value }))}
                        style={{ ...inputUnderline, flex: 1, color: echeanceFcliVerrouillee ? colors.inkMuted : colors.ink }} />
                      {echeanceFcliVerrouillee ? (
                        <button type="button" title="Modifier l'échéance manuellement"
                          onClick={() => { if (confirm('L\'échéance est calculée automatiquement à partir des conditions de paiement du client. La modifier manuellement ?')) setEcheanceFcliVerrouillee(false) }}
                          style={quietLink}>Déverrouiller</button>
                      ) : (
                        <button type="button" title="Revenir au calcul automatique" onClick={() => { setEcheanceFcliVerrouillee(true); setFormFcli(p => ({ ...p, date_echeance: echeanceFcliAuto(p.date_facture, p.type_facture === 'acompte' && p.paiement_comptant) })) }}
                          style={quietLink}>Auto</button>
                      )}
                    </div></div>
                  <div><label style={fieldLabel}>Statut</label>
                    <select value={formFcli.statut} onChange={e => setFormFcli(p => ({ ...p, statut: e.target.value }))}
                      style={{ ...inputUnderline, cursor: 'pointer' }}>
                      {STATUTS_FCLI.map(s => <option key={s}>{s}</option>)}</select></div>
                  <div><label style={fieldLabel}>Type de facture</label>
                    <select value={formFcli.type_facture} onChange={e => {
                        const type_facture = e.target.value
                        // La case "paiement comptant" n'a de sens que pour une
                        // facture d'acompte — on la réinitialise en repassant
                        // sur "avancement" pour ne pas garder un état caché.
                        const paiement_comptant = type_facture === 'acompte' ? formFcli.paiement_comptant : false
                        setFormFcli(p => ({ ...p, type_facture, paiement_comptant, date_echeance: echeanceFcliVerrouillee ? echeanceFcliAuto(p.date_facture, type_facture === 'acompte' && paiement_comptant) : p.date_echeance }))
                      }}
                      style={{ ...inputUnderline, cursor: 'pointer' }}>
                      <option value="avancement">Facture d'avancement</option>
                      <option value="acompte">Facture d'acompte</option>
                      <option value="avoir">Avoir</option>
                    </select></div>
                  {formFcli.type_facture === 'avoir' && (
                    <div><label style={fieldLabel}>Facture d'origine (optionnel)</label>
                      <select value={formFcli.origine_facture_id} onChange={e => {
                          const origineId = e.target.value
                          // Sélectionner une facture d'origine pré-remplit le
                          // montant avec son montant HT (valeur absolue, même
                          // convention que la saisie manuelle — voir
                          // ajouterFactureCli) pour permettre une annulation
                          // complète en un clic ; reste librement modifiable
                          // ensuite pour un avoir partiel.
                          const origine = origineId ? facturesCli.find(f => f.id === origineId) : null
                          setFormFcli(p => ({ ...p, origine_facture_id: origineId, montant_ht: origine ? String(Math.abs(origine.montant_ht)) : p.montant_ht }))
                        }}
                        style={{ ...inputUnderline, cursor: 'pointer' }}>
                        <option value="">— Aucune (avoir global) —</option>
                        {facturesCli.filter(f => f.type_facture !== 'avoir').map(f => (
                          <option key={f.id} value={f.id}>{f.numero} — {fmt(f.montant_ht)} HT</option>
                        ))}
                      </select>
                      <div style={{ fontSize: 11, color: colors.inkFaint, marginTop: 4 }}>Rappelée sur le PDF de l'avoir ("Avoir sur la facture n° ..."). Sélectionner une facture pré-remplit le montant pour une annulation complète — modifiable pour un avoir partiel.</div>
                    </div>
                  )}
                  {formFcli.type_facture === 'acompte' && (
                    <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 8 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, color: colors.ink, cursor: 'pointer' }}>
                        <input type="checkbox" checked={formFcli.paiement_comptant} onChange={e => {
                            const paiement_comptant = e.target.checked
                            setFormFcli(p => ({ ...p, paiement_comptant, date_echeance: echeanceFcliVerrouillee ? echeanceFcliAuto(p.date_facture, paiement_comptant) : p.date_echeance }))
                          }} />
                        Paiement comptant <span style={{ color: colors.inkFaint }}>(pas de délai de 30 jours — échéance = date de facture)</span>
                      </label>
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button onClick={() => { setShowForm(false); setError('') }} style={btnGhost}>Annuler</button>
                  <button onClick={ajouterFactureCli} disabled={savingFactureCli} style={btnPrimary}>{savingFactureCli ? 'Ajout...' : 'Ajouter'}</button>
                </div>
              </div>
            )}
            {pennylaneError && <div style={{ borderLeft: '2px solid ' + colors.danger, color: colors.danger, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>Pennylane : {pennylaneError}</div>}
            {facturesCli.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px 20px', color: colors.inkFaint, borderTop: '1px solid ' + colors.line, borderBottom: '1px solid ' + colors.line }}>
                <div style={{ fontSize: 14, fontWeight: 500, color: colors.ink }}>Aucune facture client</div>
              </div>
            ) : (
              <>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
                <label style={{ fontSize: 11, color: colors.inkMuted, display: 'flex', alignItems: 'center', gap: 8 }}>
                  Grouper par
                  <select value={groupeFcli} onChange={e => setGroupeFcli(e.target.value)}
                    style={{ ...inputUnderline, cursor: 'pointer', fontSize: 12, paddingTop: 2, paddingBottom: 2 }}>
                    <option value="">Aucun</option>
                    <option value="statut">Statut</option>
                    <option value="type">Type de facture</option>
                  </select>
                </label>
              </div>
              <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', background: colors.surface, border: '1px solid ' + colors.line, fontSize: 13 }}>
                <thead><tr style={{ background: colors.bg, borderBottom: '1px solid ' + colors.line }}>
                  {[
                    { label: 'N°', col: 'numero' },
                    { label: 'Date', col: 'date' },
                    { label: 'Échéance', col: 'echeance' },
                    { label: 'Montant HT', col: 'montant', right: true },
                    { label: 'Statut', col: 'statut' },
                    { label: 'Pennylane', col: null },
                    { label: '', col: null },
                  ].map(({ label, col, right }) => (
                    <th key={label || 'actions'} onClick={col ? () => toggleTriFcli(col) : undefined}
                      style={{ padding: '10px 14px', textAlign: right ? 'right' : 'left', color: colors.inkMuted, fontWeight: 500, cursor: col ? 'pointer' : 'default', userSelect: 'none' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, justifyContent: right ? 'flex-end' : 'flex-start', width: '100%' }}>
                        {label}
                        {col && triFcli.col === col && (
                          <span style={{ fontSize: 9, color: colors.focus }}>{triFcli.dir === 'asc' ? '▲' : '▼'}</span>
                        )}
                      </span>
                    </th>
                  ))}
                </tr></thead>
                <tbody>
                  {(() => {
                    const renderLigneFacCli = (f) => {
                    const isEdited = !!facCliEditees[f.id]
                    const inStyle = cellInput(isEdited)
                    const enRetard = f.statut === 'Envoyée' && f.date_echeance && new Date(f.date_echeance) < new Date()
                    // Même principe que côté commandes/factures fournisseurs :
                    // rien n'est modifiable tant que le cadenas n'a pas été
                    // cliqué explicitement (le numéro, lui, reste toujours
                    // non modifiable — obligation légale, voir le title ci-
                    // dessous — déverrouiller ne change rien pour ce champ).
                    const verrouille = f.statut !== 'À envoyer' && !facCliDeverrouillees.has(f.id)
                    const styleVerrouille = verrouille ? { opacity: 0.55, cursor: 'not-allowed' } : {}
                    return (
                    <tr key={f.id} id={'row-' + f.id} style={{ borderBottom: '1px solid ' + colors.line, borderLeft: f.id === focusId ? '2px solid ' + colors.focus : enRetard ? '2px solid ' + colors.danger : 'none' }}>
                      <td style={{ padding: '8px 14px', fontWeight: 600, color: colors.ink }} title="Numéro non modifiable (obligation légale de numérotation séquentielle)">
                        {f.numero}
                        {f.statut !== 'À envoyer' && !facCliDeverrouillees.has(f.id) && (
                          <button type="button" onClick={() => demanderDeverrouillage('Cette facture est ' + f.statut.toLowerCase() + ' — elle est normalement figée. Pourquoi la modifier ? (motif obligatoire, conservé dans l\'Historique)', facCliDeverrouillees, setFacCliDeverrouillees, 'factures_cli', f.id)}
                            title="Facture envoyée — figée, cliquer pour déverrouiller (modification tracée)"
                            style={{ fontSize: 11, marginLeft: 6, background: 'none', border: 'none', padding: 0, cursor: 'pointer', lineHeight: 1 }}>🔒</button>
                        )}
                        {f.type_facture === 'acompte' && (
                          <div style={{ marginTop: 3, fontSize: 10, fontWeight: 500, color: ACCENT_MARGE }}>
                            Acompte{f.paiement_comptant ? ' · comptant' : ''}
                          </div>
                        )}
                        {f.type_facture === 'avoir' && (
                          <div style={{ marginTop: 3, fontSize: 10, fontWeight: 500, color: colors.danger }}>
                            Avoir{f.facture_origine_numero ? ' · sur ' + f.facture_origine_numero : ''}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '8px 14px', color: colors.inkFaint }}>
                        <input type="date" value={getFacCliVal(f, 'date_facture')} onChange={e => editFacCli(f.id, 'date_facture', e.target.value, f)} disabled={verrouille} style={{ ...inStyle, width: 130, ...styleVerrouille }} />
                      </td>
                      <td style={{ padding: '8px 14px' }}>
                        <input type="date" value={getFacCliVal(f, 'date_echeance')} onChange={e => editFacCliEcheance(f.id, e.target.value)} disabled={verrouille}
                          style={{ ...inStyle, width: 130, color: enRetard ? colors.danger : colors.ink, ...styleVerrouille }} />
                      </td>
                      <td style={{ padding: '8px 14px', textAlign: 'right' }}>
                        {/* Un avoir a un montant négatif en base (voir
                            ajouterFactureCli) — pas de min="0" pour cette
                            ligne, sinon impossible de le modifier ensuite. */}
                        <input type="number" min={f.type_facture === 'avoir' ? undefined : 0} value={getFacCliVal(f, 'montant_ht')} onChange={e => editFacCli(f.id, 'montant_ht', e.target.value)} disabled={verrouille} style={{ ...inStyle, width: 90, textAlign: 'right', fontWeight: 600, color: (parseFloat(getFacCliVal(f, 'montant_ht')) || 0) < 0 ? colors.danger : colors.success, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums', ...styleVerrouille }} />
                      </td>
                      <td style={{ padding: '8px 14px' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: colors.inkMuted }}>
                          <span style={marker(STATUT_FCLI_MARKER[getFacCliVal(f, 'statut')])} />
                          <select value={getFacCliVal(f, 'statut')} onChange={e => editFacCli(f.id, 'statut', e.target.value)} disabled={verrouille}
                            style={{ border: 'none', background: 'transparent', fontSize: 11, cursor: 'pointer', color: colors.inkMuted, fontFamily: fonts.display, ...styleVerrouille }}>
                            {STATUTS_FCLI.map(s => <option key={s}>{s}</option>)}
                          </select>
                        </span>
                        {enRetard && (
                          <div style={{ fontSize: 10, marginTop: 4, color: colors.danger, fontWeight: 600 }}>
                            Impayée (en retard)
                          </div>
                        )}
                        {f.qonto_transaction_id ? (
                          <div title={'Rapproché avec une transaction Qonto (' + (f.qonto_match_confiance === 'exact' ? 'numéro + montant' : 'montant seul') + '), le ' + (f.qonto_matched_at ? new Date(f.qonto_matched_at).toLocaleDateString('fr-FR') : '?')}
                            style={{ fontSize: 10, marginTop: 4, color: colors.focus }}>
                            Qonto{f.qonto_match_confiance === 'montant' ? ' (manuel)' : ''}
                          </div>
                        ) : f.statut === 'Payée' ? (
                          <div style={{ fontSize: 10, marginTop: 4, color: colors.inkFaint }}>saisi manuellement</div>
                        ) : null}
                        <PaiementsFacture facture={cliAvecPaiements([f])[0]} />
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        {f.pennylane_invoice_id ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span style={{ fontSize: 11, color: ACCENT_MARGE, fontWeight: 500 }}>{f.pennylane_statut || 'Envoyée'}</span>
                            <button onClick={() => actualiserFactureCliPennylane(f)} disabled={pennylaneBusy === f.id} style={{ ...quietLink, color: ACCENT_MARGE, borderBottomColor: ACCENT_MARGE }}>
                              {pennylaneBusy === f.id ? '...' : 'Actualiser'}
                            </button>
                          </div>
                        ) : f.pennylane_synced_at ? (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: colors.inkMuted }}>
                            <span style={marker(colors.success)} />Envoyée par email le {new Date(f.pennylane_synced_at).toLocaleDateString('fr-FR')}
                          </span>
                        ) : (
                          <span style={{ fontSize: 11, color: colors.inkFaint }}>—</span>
                        )}
                      </td>
                      <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                          {isEdited && (
                            <button onClick={() => saveFacCli(f)} disabled={pennylaneBusy === f.id} style={quietLink}>Enregistrer</button>
                          )}
                          <button onClick={() => ouvrirApercuFactureCli(f, 'fr')}
                            title="Aperçu du PDF (français)" style={iconBtn()}><IconApercu /></button>
                          <button onClick={() => ouvrirEnvoiFactureCli(f)} title="Envoyer la facture par email (PDF joint)" style={iconBtn()}><IconEnvoyer /></button>
                          {enRetard && (
                            relance.envoiRelance[f.id] === 'envoye' ? (
                              <span style={{ fontSize: 11, color: colors.success, fontWeight: 500 }}>Envoyé</span>
                            ) : projet.clients?.email ? (
                              <a onClick={() => relance.ouvrirRelance({ ...cliAvecPaiements([f])[0], projets: { nom: projet.nom, clients: projet.clients } }, projet.client_id)} style={{ ...quietLink, fontSize: 11 }}>Relancer</a>
                            ) : (
                              <span style={{ fontSize: 11, color: colors.inkFaint }} title="Aucun email renseigné pour ce client">pas d'email</span>
                            )
                          )}
                          <button onClick={() => supprimer('factures_cli', f.id)} title="Supprimer" style={iconBtn(colors.danger)}><IconSupprimer /></button>
                        </div>
                      </td>
                    </tr>
                    )
                    }
                    const TYPE_FACTURE_LABEL = { avancement: "Facture d'avancement", acompte: 'Acompte', avoir: 'Avoir' }
                    const facturesCliTriees = [...facturesCli]
                    if (triFcli.col) {
                      facturesCliTriees.sort((a, b) => {
                        const va = valeurTriFcli(a, triFcli.col)
                        const vb = valeurTriFcli(b, triFcli.col)
                        const cmp = (typeof va === 'number' && typeof vb === 'number') ? va - vb : String(va).localeCompare(String(vb), 'fr')
                        return triFcli.dir === 'asc' ? cmp : -cmp
                      })
                    }
                    if (!groupeFcli) return facturesCliTriees.map(renderLigneFacCli)
                    const groupes = new Map()
                    facturesCliTriees.forEach(f => {
                      const label = groupeFcli === 'type' ? (TYPE_FACTURE_LABEL[f.type_facture] || 'Facture standard') : (f.statut || 'Sans statut')
                      if (!groupes.has(label)) groupes.set(label, [])
                      groupes.get(label).push(f)
                    })
                    const groupesTries = Array.from(groupes.entries()).sort((a, b) => groupeFcli === 'statut'
                      ? STATUTS_FCLI.indexOf(a[0]) - STATUTS_FCLI.indexOf(b[0])
                      : a[0].localeCompare(b[0], 'fr'))
                    return groupesTries.flatMap(([label, items]) => {
                      const reduit = !!groupesFcliReduits[label]
                      const sousTotal = items.reduce((s, f) => s + (parseFloat(getFacCliVal(f, 'montant_ht')) || 0), 0)
                      return [
                        <tr key={'grp-' + label} onClick={() => setGroupesFcliReduits(p => ({ ...p, [label]: !p[label] }))}
                          style={{ background: colors.bg, borderBottom: '1px solid ' + colors.line, cursor: 'pointer' }}>
                          <td colSpan={7} style={{ padding: '8px 14px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontSize: 12, color: colors.inkFaint, transition: 'transform 0.2s', display: 'inline-block', transform: reduit ? 'rotate(-90deg)' : 'rotate(0deg)' }}>▼</span>
                                <span style={{ fontWeight: 600, fontSize: 12 }}>{label}</span>
                                <span style={{ fontSize: 11, color: colors.inkFaint }}>({items.length})</span>
                              </span>
                              <span style={{ fontSize: 12, fontWeight: 600, color: colors.success, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{fmt(sousTotal)}</span>
                            </div>
                          </td>
                        </tr>,
                        ...(reduit ? [] : items.map(renderLigneFacCli)),
                      ]
                    })
                  })()}
                </tbody>
              </table>
              </div>
              </>
            )}
          </div>
        )}

        {/* ── RENTABILITÉ ── */}
        {tab === 'rentabilite' && (() => {
          // Calculs prévisionnels depuis les LOTS + les lignes sans lot
          // (mêmes totaux que ceux affichés dans l'onglet Lignes) — hors
          // Options / variantes non retenues / texte, voir ligneCompteDansTotal.
          const lignesSansLot = (lignesParLot['sans'] || []).filter(l => l.type === 'ligne' && ligneCompteDansTotal(l))
          const achatLotsOnly = lots.reduce((s, l) => s + (l.total_achat || 0), 0)
          const achatSansLot = lignesSansLot.reduce((s, l) => s + (l.total_achat || 0), 0)
          const achatPrevu = achatLotsOnly + achatSansLot

          // CA = totalVenteGlobal (calculé plus haut dans ce composant, déjà
          // net de la remise exceptionnelle éventuelle — voir montantRemise)
          // plutôt que projet.montant_ht (brut) : la marge/rentabilité doit
          // refléter ce qui est réellement vendu, pas le chiffrage avant
          // remise.
          const ca = totalVenteGlobal
          const margePrevu = ca - achatPrevu
          const tauxMargePrevu = ca > 0 ? ((margePrevu / ca) * 100).toFixed(1) : 0
          // Coefficient (Vente ÷ Achat) affiché systématiquement à côté du
          // taux de marge — un pourcentage de marge seul prête à confusion
          // (marge sur vente ou marge sur achat/"markup" ? cf. discussion
          // avec Louis), alors que le coefficient est sans ambiguïté :
          // Achat × Coeff = Vente, comme dans le formulaire de ligne.
          const coeffPrevu = achatPrevu > 0 ? (ca / achatPrevu).toFixed(2) : '—'

          // Trois temps de lecture du budget achat/vente d'un projet :
          //  1. Prévisionnel : ce qui a été chiffré au devis (lignes projet)
          //  2. En cours     : ce qui est réellement engagé — commandes
          //                    fournisseurs émises côté achat (hors
          //                    "Annulée", voir totalCommandesActives) ; côté
          //                    vente, rien de plus fiable que le devis tant
          //                    que la facturation n'est pas là, donc on
          //                    reprend le CA prévisionnel tel quel.
          //  3. Réel         : ce qui a été effectivement facturé — factures
          //                    fournisseurs reçues côté achat (et non plus
          //                    les commandes, qui ne sont qu'un engagement),
          //                    factures clients émises côté vente.
          // Tant qu'aucune commande / facture n'existe, un achat "à 0" ne veut
          // rien dire (ce n'est pas "on a dépensé 0 et donc tout est marge",
          // c'est juste "rien n'a encore été saisi") — sans ce garde-fou, un
          // projet fraîchement créé affiche une marge "en cours"/"réelle" à
          // 100%, verte, alors qu'il n'y a simplement aucune donnée. On
          // n'affiche donc un chiffre en cours/réel que s'il y a au moins une
          // commande/facture derrière.
          const aCommandesActives = commandes.some(c => c.statut !== 'Annulée')
          const aFacturesFrs = facturesFrs.length > 0
          const aFacturesCli = facturesCli.length > 0

          const caEnCours = ca
          const achatEnCours = aCommandesActives ? totalCommandesActives : null
          const margeEnCours = achatEnCours !== null ? caEnCours - achatEnCours : null
          const tauxMargeEnCours = margeEnCours !== null && caEnCours > 0 ? ((margeEnCours / caEnCours) * 100).toFixed(1) : null
          const coeffEnCours = achatEnCours !== null && achatEnCours > 0 ? (caEnCours / achatEnCours).toFixed(2) : null

          const caReel = aFacturesCli ? totalFcli : null
          const achatReel = aFacturesFrs ? totalFfrs : null
          const margeReelle = (caReel !== null || achatReel !== null) ? (caReel || 0) - (achatReel || 0) : null
          const tauxMargeReelle = margeReelle !== null && caReel > 0 ? ((margeReelle / caReel) * 100).toFixed(1) : null
          const coeffReel = achatReel !== null && achatReel > 0 ? (caReel / achatReel).toFixed(2) : null

          // Formatte "12.3%" en "12.3% (coeff. 1.45)" — coeff "—" si
          // l'achat correspondant est nul/inconnu (division impossible).
          const fmtTauxCoeff = (taux, coeff) => taux === null ? '—' : (taux + '% (coeff. ' + (coeff ?? '—') + ')')

          // Écarts (réel vs prévisionnel — la comparaison qui compte au
          // final) : uniquement quand il y a vraiment un réel à comparer,
          // sinon un "-1 500 € d'écart" ne ferait que comparer le devis à du
          // vide et laisserait croire à tort qu'on est sous le budget.
          const ecartAchatEnCours = achatEnCours !== null ? achatEnCours - achatPrevu : null
          const ecartAchat = achatReel !== null ? achatReel - achatPrevu : null
          const ecartMarge = margeReelle !== null ? margeReelle - margePrevu : null

          const col = (val, positifBon = true) => {
            if (val === 0) return colors.inkFaint
            if (positifBon) return val > 0 ? colors.success : colors.danger
            return val > 0 ? colors.danger : colors.success
          }

          return (
            <div style={{ maxWidth: 720 }}>
              <div style={sectionTitle}>Rentabilité</div>

              {/* Tableau comparatif */}
              <div style={{ overflow: isMobile ? 'auto' : 'hidden', marginBottom: 20 }}>
                <div style={{ minWidth: isMobile ? 620 : 'auto' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr 1fr', borderBottom: '1px solid ' + colors.line, borderTop: '1px solid ' + colors.line }}>
                  <div style={{ padding: '10px 12px', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: colors.inkFaint }}></div>
                  <div style={{ padding: '10px 12px', fontSize: 11, fontWeight: 600, textAlign: 'right', color: colors.focus, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Prévisionnel</div>
                  <div style={{ padding: '10px 12px', fontSize: 11, fontWeight: 600, textAlign: 'right', color: colors.warning, textTransform: 'uppercase', letterSpacing: '0.05em' }}>En cours</div>
                  <div style={{ padding: '10px 12px', fontSize: 11, fontWeight: 600, textAlign: 'right', color: colors.success, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Réel</div>
                </div>

                {/* Colonne "Écart" retirée (demande de Louis) : la case
                    "verdict" plus bas (meilleure/moins bonne marge que prévu)
                    donne déjà ce chiffre, inutile de le répéter ici. */}
                {[
                  { label: "Chiffre d'affaires (vente)", prev: ca, enCours: caEnCours, reel: caReel },
                  { label: 'Coût achats', prev: achatPrevu, enCours: achatEnCours, reel: achatReel },
                  { label: 'Marge brute', prev: margePrevu, enCours: margeEnCours, reel: margeReelle, bold: true },
                  { label: 'Taux de marge', prev: fmtTauxCoeff(tauxMargePrevu, coeffPrevu), enCours: fmtTauxCoeff(tauxMargeEnCours, coeffEnCours), reel: fmtTauxCoeff(tauxMargeReelle, coeffReel), isTaux: true },
                ].map(({ label, prev, enCours, reel, bold, isTaux }, i) => (
                  <div key={label} style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr 1fr', borderBottom: i < 3 ? '1px solid ' + colors.line : 'none' }}>
                    <div style={{ padding: '12px', fontSize: 13, fontWeight: bold ? 700 : 500, color: colors.ink }}>{label}</div>
                    <div style={{ padding: '12px', textAlign: 'right', fontSize: 13, fontWeight: bold ? 700 : 500, color: colors.focus, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>
                      {isTaux ? prev : fmt(prev)}
                    </div>
                    <div style={{ padding: '12px', textAlign: 'right', fontSize: 13, fontWeight: bold ? 700 : 500, color: colors.warning, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>
                      {isTaux ? enCours : fmt(enCours)}
                    </div>
                    <div style={{ padding: '12px', textAlign: 'right', fontSize: 13, fontWeight: bold ? 700 : 500, color: colors.success, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>
                      {isTaux ? reel : fmt(reel)}
                    </div>
                  </div>
                ))}
                </div>
              </div>
              <div style={{ fontSize: 11, color: colors.inkFaint, marginTop: -14, marginBottom: 20 }}>
                En cours = commandé aux fournisseurs (achat) — la vente reprend le prévisionnel tant qu'elle n'est pas facturée. Réel = effectivement facturé (factures fournisseurs et clients).
              </div>

              {/* Piège classique de cette colonne "Réel" : le CA facturé peut
                  être total (une seule facture client pour tout le marché)
                  alors que le coût, lui, ne reflète que les factures
                  fournisseurs déjà reçues — pas les commandes en attente de
                  facturation. La marge/le taux "Réel" affichés ci-dessus
                  paraissent alors flatteurs sans l'être vraiment tant que ces
                  factures fournisseurs manquantes n'arrivent pas. */}
              {achatEnCours !== null && achatReel !== null && (achatEnCours - achatReel) > 0.01 && (
                <div style={{ borderLeft: '2px solid ' + colors.warning, color: colors.warning, padding: '8px 12px', marginTop: -8, marginBottom: 20, fontSize: 12 }}>
                  {fmt(achatEnCours - achatReel)} déjà commandés aux fournisseurs mais pas encore facturés par eux — la marge et le taux "Réel" ci-dessus ne tiennent pas encore compte de cette dépense, ils surestiment donc la rentabilité tant que ces factures ne sont pas arrivées.
                </div>
              )}

              {/* Avancement achat (commandé) et vente (facturé) — complètent
                  le tableau ci-dessus sans porter de jugement bon/mauvais
                  (un chantier en cours n'est normalement ni commandé ni
                  facturé à 100%, ce n'est pas un écart au sens "dérapage"). */}
              {ca > 0 && (
                <div style={{ fontSize: 12, color: colors.inkMuted, marginBottom: 6 }}>
                  Facturé aux clients à ce jour : <strong style={{ color: colors.ink, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{fmt(caReel)}</strong> ({(caReel / ca * 100).toFixed(1)}% du CA prévu) · Reste à facturer : <strong style={{ color: colors.ink, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{fmt(Math.max(0, ca - caReel))}</strong>
                </div>
              )}
              {achatPrevu > 0 && (
                <div style={{ fontSize: 12, color: colors.inkMuted, marginBottom: 16 }}>
                  Commandé aux fournisseurs à ce jour : <strong style={{ color: colors.ink, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{fmt(achatEnCours)}</strong> ({(achatEnCours / achatPrevu * 100).toFixed(1)}% du budget achat
                  {ecartAchatEnCours > 0 && <span style={{ color: colors.danger }}> · +{fmt(ecartAchatEnCours)} vs devis</span>}) · Facturé par les fournisseurs : <strong style={{ color: colors.ink, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{fmt(achatReel)}</strong>
                </div>
              )}

              {/* Cartes résumé + budget par coefficient (voir resteADepenserParCoeff,
                  lib/calculs.js) — ce dernier répond à "jusqu'où je peux encore
                  commander sans descendre sous tel coefficient ?", à partir de
                  ce qui est déjà commandé (achatEnCours), pas de ce qui est
                  déjà facturé : décision prise avec Louis. */}
              {/* Les 3 pavés "Marge prévisionnelle/en cours/réelle" qui
                  étaient ici ont été retirés (demande de Louis) : ils ne
                  faisaient que répéter la ligne "Marge brute" du tableau
                  ci-dessus en plus gros. Le budget par coefficient, lui, est
                  gardé tel quel — seul endroit où cette info apparaît. */}
              {ca > 0 && (
                <div style={{ width: isMobile ? '100%' : 320, marginBottom: 20, paddingTop: 16, borderTop: '1px solid ' + colors.line }}>
                  <div style={eyebrow}>Budget par coefficient</div>
                  <div style={{ fontSize: 11, color: colors.inkFaint, marginTop: 2, marginBottom: 8 }}>
                    Reste à commander avant de descendre sous ce coeff. (CA ÷ coeff − déjà commandé)
                  </div>
                  {resteADepenserParCoeff(ca, achatEnCours ?? 0).map(({ coeff, reste }) => (
                    <div key={coeff} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '4px 0', borderBottom: '1px solid ' + colors.line, fontSize: 12 }}>
                      <span style={{ color: colors.inkMuted, fontFamily: fonts.mono }}>{coeff.toFixed(2)}</span>
                      <span style={{ fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: reste >= 0 ? colors.ink : colors.danger }}>{fmt(reste)}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Verdict global — seulement quand il y a un vrai réel (au
                  moins une facture) à comparer au prévisionnel, sinon le
                  calcul compare le devis à du vide et affiche à tort
                  "meilleure marge que prévu". Le sous-texte reformulé pour ne
                  plus utiliser le mot "Écart" (demande de Louis) — c'est
                  désormais le seul endroit de la page qui chiffre cette
                  différence sur les achats. */}
              {ca > 0 && ecartMarge !== null && (
                <div style={{ borderLeft: '2px solid ' + (ecartMarge >= 0 ? colors.success : colors.danger), padding: '12px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: ecartMarge >= 0 ? colors.success : colors.danger }}>
                      {ecartMarge >= 0 ? 'Meilleure marge que prévu' : 'Marge inférieure au prévisionnel'}
                    </div>
                    <div style={{ fontSize: 12, color: colors.inkMuted, marginTop: 4 }}>
                      dont <strong style={{ color: col(ecartAchat, false), fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{ecartAchat > 0 ? '+' : ''}{fmt(ecartAchat)}</strong> sur les achats
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 18, fontWeight: 700, color: ecartMarge >= 0 ? colors.success : colors.danger, fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums' }}>{ecartMarge > 0 ? '+' : ''}{fmt(ecartMarge)}</div>
                    <div style={{ fontSize: 11, color: colors.inkFaint }}>sur la marge</div>
                  </div>
                </div>
              )}
              {ca > 0 && ecartMarge === null && (
                <div style={{ padding: '10px 0', borderTop: '1px solid ' + colors.line, fontSize: 12, color: colors.inkMuted }}>
                  Pas encore de facture client ou fournisseur sur ce projet — la marge réelle s'affichera dès la première facture.
                </div>
              )}

              {/* Info si pas de lignes du tout */}
              {lots.length === 0 && lignesSansLot.length === 0 && (
                <div style={{ marginTop: 12, borderLeft: '2px solid ' + colors.warning, padding: '10px 16px', fontSize: 12, color: colors.inkMuted }}>
                  Importez les lignes du projet (onglet Lignes) pour voir le prévisionnel avec coefficients
                </div>
              )}
            </div>
          )
        })()}

        {/* ── DOCUMENTS ── */}
        {tab === 'documents' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 32, maxWidth: 720 }}>

            {/* Dossier Documents officiels */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid ' + colors.line, paddingBottom: 10, marginBottom: 12 }}>
                <div style={sectionTitle}>Documents officiels</div>
                <label style={{ ...quietLink, cursor: 'pointer' }}>
                  {uploadingDoc === 'officiels' ? '...' : '+ Ajouter'}
                  <input type="file" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx" style={{ display: 'none' }}
                    onChange={async (e) => {
                      const file = e.target.files[0]; if (!file) return
                      setUploadingDoc('officiels')
                      const fileName = 'officiel_' + Date.now() + '_' + file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
                      await supabase.storage.from('documents').upload('projets/' + id + '/officiels/' + fileName, file)
                      const { data } = await supabase.storage.from('documents').list('projets/' + id + '/officiels')
                      setDocuments(prev => ({ ...prev, officiels: data || [] }))
                      setUploadingDoc(null)
                      e.target.value = ''
                    }} />
                </label>
              </div>
              {(!documents.officiels || documents.officiels.length === 0) ? (
                <div style={{ padding: '16px 0', color: colors.inkFaint, fontSize: 13 }}>
                  Devis signé, ordre de service, PV de réception...
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  {documents.officiels.map(doc => (
                    <div key={doc.name} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: '1px solid ' + colors.line }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <a href={getDocUrl('projets/' + id + '/officiels/' + doc.name)} target="_blank" rel="noopener noreferrer"
                          style={{ fontSize: 13, color: colors.ink, textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block', borderBottom: '1px solid ' + colors.line }}>
                          {doc.name.replace(/^officiel_\d+_/, '')}
                        </a>
                      </div>
                      <button onClick={async () => {
                        if (!confirm('Supprimer ?')) return
                        await supabase.storage.from('documents').remove(['projets/' + id + '/officiels/' + doc.name])
                        const { data } = await supabase.storage.from('documents').list('projets/' + id + '/officiels')
                        setDocuments(prev => ({ ...prev, officiels: data || [] }))
                      }} style={{ ...quietLink, color: colors.danger, borderBottomColor: colors.danger }}>Supprimer</button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Dossier Documents du projet */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid ' + colors.line, paddingBottom: 10, marginBottom: 12 }}>
                <div style={sectionTitle}>Documents du projet</div>
                <label style={{ ...quietLink, cursor: 'pointer' }}>
                  {uploadingDoc === 'projet' ? '...' : '+ Ajouter'}
                  <input type="file" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx" style={{ display: 'none' }}
                    onChange={async (e) => {
                      const file = e.target.files[0]; if (!file) return
                      setUploadingDoc('projet')
                      await uploadDoc(file, 'projets/' + id, async () => {
                        const { data } = await supabase.storage.from('documents').list('projets/' + id)
                        setDocuments(prev => ({ ...prev, projet: (data || []).filter(estUnDocumentReel) }))
                      })
                      setUploadingDoc(null)
                      e.target.value = ''
                    }} />
                </label>
              </div>
              {(!documents.projet || documents.projet.filter(estUnDocumentReel).length === 0) ? (
                <div style={{ padding: '16px 0', color: colors.inkFaint, fontSize: 13 }}>
                  Plans, photos chantier, rapports...
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  {(documents.projet || []).filter(estUnDocumentReel).map(doc => (
                    <div key={doc.name} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: '1px solid ' + colors.line }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <a href={getDocUrl('projets/' + id + '/' + doc.name)} target="_blank" rel="noopener noreferrer"
                          style={{ fontSize: 13, color: colors.ink, textDecoration: 'none', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', borderBottom: '1px solid ' + colors.line }}>
                          {doc.name.replace(/^\d+_/, '')}
                        </a>
                      </div>
                      <button onClick={() => deleteDoc('projets/' + id + '/' + doc.name)}
                        style={{ ...quietLink, color: colors.danger, borderBottomColor: colors.danger }}>Supprimer</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
