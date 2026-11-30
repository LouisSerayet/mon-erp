// Dictionnaire de traduction pour les PDF générés par l'ERP (devis, factures
// clients, bons de commande + CGV). Un même document peut être généré en
// français ou en anglais au choix de l'utilisateur — voir le bouton
// « PDF FR / PDF EN » sur chaque page qui génère un PDF.
//
// Les données métier (nom du projet, descriptifs de lignes, notes...) sont
// saisies librement par l'utilisateur et ne sont jamais traduites
// automatiquement : seuls les libellés fixes de la mise en page le sont.
export const L = {
  fr: {
    titreDevis: 'DEVIS',
    titreFacture: 'FACTURE',
    titreFactureAcompte: 'FACTURE D’ACOMPTE',
    titreAvoir: 'AVOIR',
    titreCommande: 'BON DE COMMANDE',
    contact: 'Contact : ',
    siret: 'SIRET : ',
    numeroDevis: 'N° devis :',
    numeroFacture: 'N° facture :',
    numeroAvoir: 'N° avoir :',
    numeroCommande: 'N° :',
    referenceBonCommandeClient: 'Réf. bon de commande :',
    date: 'Date :',
    validite: 'Validité :',
    echeance: 'Échéance :',
    projetLabel: 'Projet :',
    jours30: '30 jours',
    client: 'Client',
    fournisseur: 'Fournisseur',
    totalHt: 'Total HT',
    totalTva: taux => `Total TVA (${taux}%)`,
    totalTtc: 'Total TTC',
    sousTotalHtBrut: 'Sous-total HT (avant remise)',
    remiseExceptionnelle: 'Remise exceptionnelle',
    conditions: 'Conditions',
    bonPourAccord: 'Bon pour accord',
    dateSignature: 'Date, signature et cachet du client :',
    coordonneesBancaires: 'Coordonnées bancaires',
    banqueLabel: 'Banque : ',
    ibanLabel: 'IBAN : ',
    bicLabel: 'BIC : ',
    tel: 'Tél : ',
    colNumero: 'N°',
    colDesignation: 'Désignation',
    colUnite: 'Unité',
    colQte: 'Qté',
    colPuHt: 'P.U. HT',
    // Pas de "(€)" avec parenthèses collées au symbole : dans les polices
    // standard de jsPDF, le glyphe € n'est pas centré verticalement entre
    // deux parenthèses aussi rapprochées (constaté sur les vrais PDF, pas
    // juste cosmétique — voir pdfStyle.js pour le même souci sur les totaux).
    colPuHtEur: 'P.U. HT €',
    colTotalHt: 'Total HT',
    colTotalHtEur: 'Total HT €',
    colDescription: 'Description',
    colMontantHt: 'Montant HT',
    totalHtFoot: 'TOTAL HT',
    totalLot: numero => 'TOTAL LOT ' + numero,
    lot: numero => 'LOT ' + numero,
    lignesSansLot: 'LIGNES SANS LOT',
    syntheseLots: 'SYNTHÈSE DES LOTS',
    syntheseLotsNote: 'Détail de chaque lot en pages suivantes.',
    colCategorie: 'Catégorie',
    horsLot: 'Hors lot',
    optionsProposees: 'OPTIONS PROPOSÉES',
    optionsNote: 'Options facultatives, non incluses dans le total ci-dessus — à ajouter sur demande.',
    totalOptions: 'TOTAL OPTIONS',
    objetCommande: 'Objet de la commande',
    // Mention obligatoire quand une commande est en autoliquidation de TVA
    // (sous-traitance BTP) — le fournisseur facture hors taxe, Partenaires
    // Particuliers déclare et paie la TVA lui-même. À faire valider par un
    // expert-comptable si le libellé exact doit évoluer.
    mentionAutoliquidation: 'Autoliquidation — TVA due par le preneur (article 283 du Code général des impôts).',
    // Adresse dédiée à laquelle les fournisseurs doivent envoyer leur
    // facture — alimente directement la boîte de réception automatique de
    // l'ERP (voir api/import-factures-frs.js), qui reconnaît la commande
    // grâce au numéro rappelé plus haut sur ce document.
    mentionEnvoiFacture: 'Merci d\'adresser la facture correspondant à cette commande, en rappelant sa référence ci-dessus, à : factures@partenaires-particuliers.com',
    statutLabel: 'Statut : ',
    adresseChantier: 'Adresse chantier : ',
    debutTravaux: 'Début des travaux : ',
    finPrevue: 'Fin prévisionnelle : ',
    // Versions courtes des deux libellés ci-dessus, pour le bandeau PROJET
    // en haut du devis (voir generateDevisPDF) — pas la place pour la
    // version longue sur une seule ligne à cet endroit.
    debutCourt: 'Début : ',
    finCourt: 'Fin prévi. : ',
    surface: 'Surface : ',
    accesLivraison: 'Accès/Livraison : ',
    prestations: 'Prestations — ',
    // Avoir client (voir sql/avoir_facture_cli_migration.sql) : description
    // affichée sur le PDF à la place de "Prestations — ...", avec la
    // référence à la facture corrigée quand elle est renseignée.
    avoirLabel: 'Avoir',
    avoirSurFacture: numero => `Avoir sur la facture n° ${numero}`,
    page: (i, n) => `Page ${i} / ${n}`,
    cgvTitre: 'Conditions générales de vente',
    suite: ' (suite)',
    devisSuffix: '_devis.pdf',
    factureSuffix: '_facture.pdf',
    commandeSuffix: '_commande.pdf',
    // Fonctions du taux de TVA réel du document (20 / 10 / 5,5 / 0 — voir le
    // réglage "TVA" du projet/devis) plutôt qu'un texte figé à "20 %".
    bulletsDevisSimple: taux => [
      'Devis valable 30 jours à compter de sa date d’émission.',
      taux > 0 ? `Montants exprimés en euros HT, TVA au taux de ${taux} % en sus.` : 'Montants exprimés en euros HT — TVA non applicable sur ce devis.',
      'Conditions générales de vente jointes en annexe du présent devis.',
    ],
    bulletsDevisDetaille: taux => [
      'Devis valable 30 jours à compter de sa date d’émission.',
      taux > 0 ? `Montants exprimés en euros HT, TVA au taux de ${taux} % en sus.` : 'Montants exprimés en euros HT — TVA non applicable sur ce devis.',
      'Le détail par lot figure en annexe ; les conditions générales de vente sont jointes en fin de document.',
    ],
    bulletsFacture: taux => [
      'Facture payable à réception, dans un délai de 30 jours date de facture (voir échéance ci-dessus), par virement bancaire.',
      taux > 0 ? `Montants exprimés en euros HT, TVA au taux de ${taux} % en sus.` : 'Montants exprimés en euros HT — TVA non applicable sur cette facture.',
      'Tout retard de paiement entraîne l’application d’intérêts de retard et d’une indemnité forfaitaire de 40 € pour frais de recouvrement (art. L441-10 et D441-5 du Code de commerce). Aucun escompte pour paiement anticipé.',
    ],
    // Variante utilisée quand une facture d'acompte est réglée comptant
    // (paiement_comptant, voir sql/facture_cli_type_migration.sql) : pas de
    // délai de 30 jours, la facture est payable immédiatement. Seule la
    // première puce change ; la mention légale sur les pénalités de retard
    // reste affichée (elle s'applique quel que soit le délai convenu).
    bulletsFactureComptant: taux => [
      'Facture payable comptant, dès réception de la présente facture, par virement bancaire.',
      taux > 0 ? `Montants exprimés en euros HT, TVA au taux de ${taux} % en sus.` : 'Montants exprimés en euros HT — TVA non applicable sur cette facture.',
      'Tout retard de paiement entraîne l’application d’intérêts de retard et d’une indemnité forfaitaire de 40 € pour frais de recouvrement (art. L441-10 et D441-5 du Code de commerce). Aucun escompte pour paiement anticipé.',
    ],
    // Avoir client — pas de mention de délai de paiement (ce n'est pas une
    // somme due par le client) ni de pénalités de retard.
    bulletsAvoir: taux => [
      'Cet avoir vient en déduction de vos prochaines factures, ou fait l’objet d’un remboursement selon accord avec le client.',
      taux > 0 ? `Montants exprimés en euros HT, TVA au taux de ${taux} % en sus.` : 'Montants exprimés en euros HT — TVA non applicable sur cet avoir.',
    ],
    // Avenant au devis signé (plus- ou moins-value après signature) — voir
    // lib/pdfAvenant.js et lib/avenants.js.
    avenant: {
      titre: numero => `AVENANT N° ${numero}`,
      numero: 'N° avenant :',
      refDevis: 'Devis :',
      intro: projet => `Le présent avenant modifie le devis signé du projet « ${projet} ». Le détail des changements et le nouveau montant du marché figurent ci-dessous.`,
      objet: 'Objet : ',
      ajouts: 'Prestations ajoutées',
      suppressions: 'Prestations supprimées',
      modifications: 'Prestations modifiées',
      remise: 'Remise exceptionnelle',
      remiseLigne: (avant, apres) => `Remise exceptionnelle : ${avant} € avant l’avenant, ${apres} € après.`,
      colAvant: 'Avant',
      colApres: 'Après',
      colEcart: 'Écart HT €',
      montantAvant: 'Montant du marché avant avenant',
      plusValue: 'Plus-value de l’avenant',
      moinsValue: 'Moins-value de l’avenant',
      nouveauMontant: 'Nouveau montant du marché HT',
      tva: taux => `TVA (${taux} %)`,
      nouveauTtc: 'Nouveau montant du marché TTC',
      bullets: taux => [
        'Les autres clauses du devis signé restent inchangées.',
        taux > 0 ? `Montants exprimés en euros HT, TVA au taux de ${taux} % en sus.` : 'Montants exprimés en euros HT — TVA non applicable.',
        'Avenant à retourner signé avant l’exécution des travaux correspondants.',
      ],
      suffix: numero => `_avenant-${numero}.pdf`,
    },
  },
  en: {
    titreDevis: 'QUOTE',
    titreFacture: 'INVOICE',
    titreFactureAcompte: 'DEPOSIT INVOICE',
    titreAvoir: 'CREDIT NOTE',
    titreCommande: 'PURCHASE ORDER',
    contact: 'Contact: ',
    siret: 'SIRET: ',
    numeroDevis: 'Quote No.:',
    numeroFacture: 'Invoice No.:',
    numeroAvoir: 'Credit note No.:',
    numeroCommande: 'No.:',
    referenceBonCommandeClient: 'PO reference:',
    date: 'Date:',
    validite: 'Validity:',
    echeance: 'Due date:',
    projetLabel: 'Project:',
    jours30: '30 days',
    client: 'Client',
    fournisseur: 'Supplier',
    totalHt: 'Subtotal (excl. VAT)',
    totalTva: taux => `VAT (${taux}%)`,
    totalTtc: 'Total (incl. VAT)',
    sousTotalHtBrut: 'Subtotal (excl. VAT, before discount)',
    remiseExceptionnelle: 'Exceptional discount',
    conditions: 'Terms',
    bonPourAccord: 'Approved',
    dateSignature: 'Date, signature and client stamp:',
    coordonneesBancaires: 'Bank details',
    banqueLabel: 'Bank: ',
    ibanLabel: 'IBAN: ',
    bicLabel: 'BIC: ',
    tel: 'Phone: ',
    colNumero: 'No.',
    colDesignation: 'Description',
    colUnite: 'Unit',
    colQte: 'Qty',
    colPuHt: 'Unit price (excl. VAT)',
    colPuHtEur: 'Unit price (€, excl. VAT)',
    colTotalHt: 'Total (excl. VAT)',
    colTotalHtEur: 'Total (€, excl. VAT)',
    colDescription: 'Description',
    colMontantHt: 'Amount (excl. VAT)',
    totalHtFoot: 'TOTAL (excl. VAT)',
    totalLot: numero => 'TOTAL SECTION ' + numero,
    lot: numero => 'SECTION ' + numero,
    lignesSansLot: 'UNGROUPED ITEMS',
    syntheseLots: 'SECTION SUMMARY',
    syntheseLotsNote: 'Detail for each section on the following pages.',
    colCategorie: 'Category',
    horsLot: 'Ungrouped',
    optionsProposees: 'PROPOSED OPTIONS',
    optionsNote: 'Optional items, not included in the total above — available on request.',
    totalOptions: 'TOTAL OPTIONS',
    objetCommande: 'Purchase order details',
    mentionAutoliquidation: 'Reverse charge — VAT due by the customer (Article 283 of the French General Tax Code).',
    mentionEnvoiFacture: 'Please send the invoice for this order, quoting its reference above, to: factures@partenaires-particuliers.com',
    statutLabel: 'Status: ',
    adresseChantier: 'Site address: ',
    debutTravaux: 'Start of works: ',
    finPrevue: 'Expected completion: ',
    debutCourt: 'Start: ',
    finCourt: 'Est. end: ',
    surface: 'Surface: ',
    accesLivraison: 'Access/Delivery: ',
    prestations: 'Services — ',
    avoirLabel: 'Credit note',
    avoirSurFacture: numero => `Credit note for invoice No. ${numero}`,
    page: (i, n) => `Page ${i} of ${n}`,
    cgvTitre: 'Terms and Conditions of Sale',
    suite: ' (cont’d)',
    devisSuffix: '_quote_EN.pdf',
    factureSuffix: '_invoice_EN.pdf',
    commandeSuffix: '_EN.pdf',
    bulletsDevisSimple: taux => [
      'This quote is valid for 30 days from its issue date.',
      taux > 0 ? `Amounts are shown in euros excluding VAT; VAT applies at a rate of ${taux}% in addition.` : 'Amounts are shown in euros excluding VAT — VAT does not apply to this quote.',
      'The general terms and conditions of sale are attached as an appendix to this quote.',
    ],
    bulletsDevisDetaille: taux => [
      'This quote is valid for 30 days from its issue date.',
      taux > 0 ? `Amounts are shown in euros excluding VAT; VAT applies at a rate of ${taux}% in addition.` : 'Amounts are shown in euros excluding VAT — VAT does not apply to this quote.',
      'The breakdown by section is provided as an appendix; the general terms and conditions of sale are attached at the end of this document.',
    ],
    bulletsFacture: taux => [
      'This invoice is payable on receipt, within 30 days of the invoice date (see due date above), by bank transfer.',
      taux > 0 ? `Amounts are shown in euros excluding VAT; VAT applies at a rate of ${taux}% in addition.` : 'Amounts are shown in euros excluding VAT — VAT does not apply to this invoice.',
      'Late payment automatically incurs late-payment interest and a flat-rate compensation of €40 for collection costs (Articles L441-10 and D441-5 of the French Commercial Code). No discount is granted for early payment.',
    ],
    bulletsFactureComptant: taux => [
      'This invoice is payable in cash, immediately upon receipt, by bank transfer.',
      taux > 0 ? `Amounts are shown in euros excluding VAT; VAT applies at a rate of ${taux}% in addition.` : 'Amounts are shown in euros excluding VAT — VAT does not apply to this invoice.',
      'Late payment automatically incurs late-payment interest and a flat-rate compensation of €40 for collection costs (Articles L441-10 and D441-5 of the French Commercial Code). No discount is granted for early payment.',
    ],
    bulletsAvoir: taux => [
      'This credit note will be deducted from your next invoices, or refunded as agreed with the client.',
      taux > 0 ? `Amounts are shown in euros excluding VAT; VAT applies at a rate of ${taux}% in addition.` : 'Amounts are shown in euros excluding VAT — VAT does not apply to this credit note.',
    ],
    avenant: {
      titre: numero => `AMENDMENT No. ${numero}`,
      numero: 'Amendment No.:',
      refDevis: 'Quote:',
      intro: projet => `This amendment modifies the signed quote for the project “${projet}”. The changes and the new contract amount are detailed below.`,
      objet: 'Purpose: ',
      ajouts: 'Added works',
      suppressions: 'Removed works',
      modifications: 'Modified works',
      remise: 'Exceptional discount',
      remiseLigne: (avant, apres) => `Exceptional discount: €${avant} before this amendment, €${apres} after.`,
      colAvant: 'Before',
      colApres: 'After',
      colEcart: 'Difference excl. VAT €',
      montantAvant: 'Contract amount before amendment',
      plusValue: 'Additional cost of this amendment',
      moinsValue: 'Reduction from this amendment',
      nouveauMontant: 'New contract amount excl. VAT',
      tva: taux => `VAT (${taux}%)`,
      nouveauTtc: 'New contract amount incl. VAT',
      bullets: taux => [
        'All other terms of the signed quote remain unchanged.',
        taux > 0 ? `Amounts are shown in euros excluding VAT; VAT applies at a rate of ${taux}% in addition.` : 'Amounts are shown in euros excluding VAT — VAT does not apply.',
        'Please return this amendment signed before the corresponding works are carried out.',
      ],
      suffix: numero => `_amendment-${numero}_EN.pdf`,
    },
  },
}

// Formatage des montants sans caractère unicode que jsPDF affiche mal (voir
// lib/pdfStyle.js) : séparateur de milliers « espace » et virgule décimale en
// français, séparateur de milliers « virgule » et point décimal en anglais.
export function fmtMontant(n, lang = 'fr') {
  if (n === null || n === undefined || isNaN(n)) return '—'
  const parts = Number(n).toFixed(2).split('.')
  if (lang === 'en') {
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    return parts.join('.')
  }
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  return parts.join(',')
}

export function fmtDate(d, lang = 'fr') {
  if (!d) return '—'
  return new Date(d).toLocaleDateString(lang === 'en' ? 'en-GB' : 'fr-FR')
}
