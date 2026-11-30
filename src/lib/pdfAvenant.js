import autoTable from 'jspdf-autotable'
import { creerDocumentPDF, INK, MUTED, NAVY, WARNING, enTeteDocument, bandeauHaut, titreSection, blocMetaEtDestinataire, blocConditionsEtSignature, piedDePage, lignesAdresse, TABLE_STYLE, TABLE_HEAD_STYLE, TABLE_ALT_ROW_STYLE } from './pdfStyle'
import { L, fmtMontant, fmtDate } from './pdfI18n'

// PDF d'un avenant au devis signé (plus- ou moins-value après signature) —
// voir lib/avenants.js pour le calcul de l'écart et ProjetDetail.jsx pour
// l'affichage. Même mise en page que le devis et le bon de commande
// (pdfStyle.js) : en-tête société, client/projet, puis le détail de ce qui
// change par rapport au dernier montant signé, et un cadre de signature.
//
// `avenant` : { numero, date, montantAvant, ecart, nouveauMontant, ajouts,
// suppressions, modifications, remiseModifiee, remiseAvant, remiseApres,
// description } — c'est la forme de detailAvenant() (lib/avenants.js), plus
// numero/date/description. Sert aussi bien à l'avenant en attente qu'à la
// réimpression d'un avenant déjà validé.
export function genererAvenantPDF({ projet, avenant, contact, lang = 'fr' }) {
  const t = L[lang]
  const ta = t.avenant
  const doc = creerDocumentPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const tauxTva = Number(projet?.taux_tva ?? 20)
  const m = n => fmtMontant(n, lang)
  const signe = n => (n > 0 ? '+' : '') + m(n)

  let y = enTeteDocument(doc, { titre: ta.titre(avenant.numero), lang, contact })
  y = blocMetaEtDestinataire(doc, y, {
    metaGauche: [
      [ta.numero, String(avenant.numero)],
      [t.date, fmtDate(avenant.date || new Date(), lang)],
      [t.projetLabel, projet?.nom || '—'],
    ],
    destinataire: { titre: t.client, lignes: [projet?.clients?.nom, ...lignesAdresse(projet?.clients, lang)] },
    destinataireDroite: projet?.numero_bon_commande_client
      ? { titre: t.referenceBonCommandeClient.replace(/\s*:\s*$/, ''), lignes: [projet.numero_bon_commande_client] }
      : undefined,
  })

  doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(...INK)
  const intro = doc.splitTextToSize(ta.intro(projet?.nom || ''), 182)
  doc.text(intro, 14, y)
  y += intro.length * 4.5 + 3
  if (avenant.description) {
    doc.setTextColor(...MUTED)
    const desc = doc.splitTextToSize(ta.objet + avenant.description, 182)
    doc.text(desc, 14, y)
    y += desc.length * 4.5 + 3
  }
  y += 4

  const nouvellePageSiBesoin = (hauteur) => {
    if (y + hauteur > 270) { doc.addPage(); bandeauHaut(doc); y = 20 }
  }

  // Une section par type de changement — n'apparaît que si elle a des lignes.
  const tableau = (titre, lignes, total, accent) => {
    if (!lignes?.length) return
    nouvellePageSiBesoin(30)
    y = titreSection(doc, y, { titre, montant: signe(total), accent })
    autoTable(doc, {
      startY: y,
      head: [[t.colNumero, t.colDesignation, t.colUnite, t.colQte, t.colPuHtEur, t.colTotalHtEur]],
      body: lignes.map(l => [l.numero || '', l.designation || '', l.unite || '', String(l.qte ?? ''), m(l.prix_unit_ht), m(l.total_ht)]),
      styles: TABLE_STYLE,
      headStyles: TABLE_HEAD_STYLE,
      alternateRowStyles: TABLE_ALT_ROW_STYLE,
      columnStyles: { 0: { cellWidth: 14 }, 2: { cellWidth: 14 }, 3: { cellWidth: 14, halign: 'right' }, 4: { cellWidth: 26, halign: 'right' }, 5: { cellWidth: 28, halign: 'right' } },
      margin: { left: 14, right: 14 },
    })
    y = doc.lastAutoTable.finalY + 9
  }

  const somme = (lignes) => (lignes || []).reduce((s, l) => s + (Number(l.total_ht) || 0), 0)
  tableau(ta.ajouts, avenant.ajouts, somme(avenant.ajouts), NAVY)
  tableau(ta.suppressions, avenant.suppressions, -somme(avenant.suppressions), WARNING)

  if (avenant.modifications?.length) {
    nouvellePageSiBesoin(30)
    const totalModifs = avenant.modifications.reduce((s, l) => s + (Number(l.ecart) || 0), 0)
    y = titreSection(doc, y, { titre: ta.modifications, montant: signe(totalModifs) })
    // Quantité × prix unitaire avant et après ; l'écart (dernière colonne)
    // donne directement l'effet sur le total.
    const decrire = l => `${l.qte} ${l.unite || ''} × ${m(l.prix_unit_ht)}`.replace(/\s+/g, ' ')
    autoTable(doc, {
      startY: y,
      head: [[t.colNumero, t.colDesignation, ta.colAvant, ta.colApres, ta.colEcart]],
      body: avenant.modifications.map(l => [l.numero || '', l.designation || '', decrire(l.avant || {}), decrire(l), signe(l.ecart)]),
      styles: TABLE_STYLE,
      headStyles: TABLE_HEAD_STYLE,
      alternateRowStyles: TABLE_ALT_ROW_STYLE,
      columnStyles: { 0: { cellWidth: 14 }, 2: { cellWidth: 36, halign: 'right' }, 3: { cellWidth: 36, halign: 'right' }, 4: { cellWidth: 28, halign: 'right' } },
      margin: { left: 14, right: 14 },
    })
    y = doc.lastAutoTable.finalY + 9
  }

  if (avenant.remiseModifiee) {
    nouvellePageSiBesoin(16)
    doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(...INK)
    doc.text(ta.remiseLigne(m(avenant.remiseAvant), m(avenant.remiseApres)), 14, y)
    y += 9
  }

  // Récapitulatif — tableau simple aligné à droite (Helvetica pour le
  // glyphe €, absent de Courier : voir pdfStyle.js).
  nouvellePageSiBesoin(50)
  const tva = avenant.nouveauMontant * tauxTva / 100
  const lignesTotaux = [
    [ta.montantAvant, m(avenant.montantAvant) + ' €'],
    [avenant.ecart < 0 ? ta.moinsValue : ta.plusValue, signe(avenant.ecart) + ' €'],
    [ta.nouveauMontant, m(avenant.nouveauMontant) + ' €'],
  ]
  if (tauxTva > 0) {
    lignesTotaux.push([ta.tva(tauxTva), m(tva) + ' €'])
    lignesTotaux.push([ta.nouveauTtc, m(avenant.nouveauMontant + tva) + ' €'])
  }
  autoTable(doc, {
    startY: y,
    body: lignesTotaux,
    theme: 'plain',
    styles: { fontSize: 9, cellPadding: 2.2, textColor: INK },
    columnStyles: { 0: { halign: 'right', textColor: MUTED }, 1: { halign: 'right', cellWidth: 40 } },
    didParseCell: (data) => {
      if (data.row.index === 2) { data.cell.styles.fontStyle = 'bold'; data.cell.styles.textColor = NAVY; data.cell.styles.fontSize = 10.5 }
    },
    margin: { left: 80, right: 14 },
  })
  y = doc.lastAutoTable.finalY + 10

  nouvellePageSiBesoin(60)
  blocConditionsEtSignature(doc, y, { bullets: ta.bullets(tauxTva), avecSignature: true, lang })
  piedDePage(doc, ta.titre(avenant.numero) + ' — ' + (projet?.nom || ''), lang)
  return doc
}
