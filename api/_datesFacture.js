// Lecture de la date de facture et de l'échéance dans le texte d'un PDF de
// facture fournisseur (Boîte de réception, voir import-factures-frs.js).
//
// Réécrit en déc. 2026 (demandé par Louis : 14 factures sur 37 sans date) :
// la version précédente ne trouvait la date que sur 1 facture sur 29, alors
// qu'elle est imprimée sur toutes. Formes réellement rencontrées chez ses
// fournisseurs, toutes couvertes par les tests (_datesFacture.test.js) :
//   « Date d'émission 14 déc. 2026 »  (mois abrégés, apostrophe typographique)
//   « RICHEBOURG, le 09/09/2026 », « Fait à Evreux, le 10/12/2026 », « RUNGIS le, 21/10/2026 »
//   « Facture N° 460011 du 14/10/2026 », « Date : 25/11/2026 », « 18/11/2026Date : »
//   « Date de facturationDate de facturation 23/11/2026 »
//   échéance : « Date d'échéance 31 jan. 2027 », « Echéance 18/11/26 »,
//   « règlement au 01/01/27 », « Règlement : À réception » (= date de facture)
//
// Le fichier commence par « _ » : Vercel ne l'expose pas comme une route.
// Tout reste une suggestion, modifiable avant validation.

// Texte comparé sans accents, en minuscules, apostrophes et espaces
// uniformisés (les dates n'en sont pas affectées).
export function normaliserTexte(texte) {
  return String(texte || '')
    .normalize('NFC').replace(/[’‘`´]/g, "'")
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ')
}

const MOIS = [['jan', 1], ['fev', 2], ['mar', 3], ['avr', 4], ['mai', 5], ['juin', 6], ['juil', 7], ['aou', 8], ['sep', 9], ['oct', 10], ['nov', 11], ['dec', 12]]
const moisDepuisNom = nom => (MOIS.find(([p]) => nom.startsWith(p)) || [])[1] || null

// Date numérique isolée (pas un morceau de numéro de téléphone 06.11.24.50
// ni de référence F-2026-12-60) ou en toutes lettres (14 déc. 2026,
// 1er janvier 2027).
const DATE_NUM = /(?<!\d)(?<!\d[./-])(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?![./-]?\d)/
const DATE_TEXTE = /(?<!\d)(\d{1,2})(?:er)?\s+(janv?\.?|janvier|fevr?\.?|fevrier|mars|avr\.?|avril|mai|juin|juil\.?|juillet|aout|sept?\.?|septembre|oct\.?|octobre|nov\.?|novembre|dec\.?|decembre)\s+(\d{4})(?!\d)/

const ANNEE_MIN = 2015
const ANNEE_MAX = 2040
function iso(a, mo, j) {
  if (a < 100) a += 2000
  if (a < ANNEE_MIN || a > ANNEE_MAX || mo < 1 || mo > 12 || j < 1 || j > 31) return null
  const d = new Date(Date.UTC(a, mo - 1, j))
  if (d.getUTCMonth() !== mo - 1) return null // 31/02...
  return `${a}-${String(mo).padStart(2, '0')}-${String(j).padStart(2, '0')}`
}

// Première date exploitable d'un fragment (déjà normalisé ou non), au format
// ISO attendu par les champs date, ou null.
export function parseDateFr(fragment) {
  if (!fragment) return null
  const f = normaliserTexte(fragment)
  const n = f.match(DATE_NUM)
  const t = f.match(DATE_TEXTE)
  // La plus proche du début du fragment gagne.
  const candidats = []
  if (n) candidats.push({ i: n.index, d: iso(parseInt(n[3], 10), parseInt(n[2], 10), parseInt(n[1], 10)) })
  if (t) candidats.push({ i: t.index, d: iso(parseInt(t[3], 10), moisDepuisNom(t[2]), parseInt(t[1], 10)) })
  const ok = candidats.filter(c => c.d).sort((a, b) => a.i - b.i)
  return ok[0]?.d || null
}

// Pour chaque libellé, dans l'ordre, chaque occurrence dans le texte : on lit
// la date dans les `fenetre` caractères qui suivent. Toutes les occurrences
// comptent (ex. « date d'échéance » apparaît aussi dans les pénalités de
// retard, sans date derrière).
function dateApresLibelles(t, libelles) {
  for (const { re, fenetre = 40 } of libelles) {
    for (const m of t.matchAll(new RegExp(re.source, 'g'))) {
      const d = parseDateFr(t.slice(m.index + m[0].length, m.index + m[0].length + fenetre))
      if (d) return d
    }
  }
  return null
}

const LIBELLES_DATE_FACTURE = [
  { re: /date\s*(?:de\s*)?factur(?:e|ation)\s*[:-]?\s*/ },
  { re: /date\s*d'\s*emission\s*[:-]?\s*/ },
  // « Facture N° 460011 du 14/10/2026 » (Softica), « Facture du ... »
  { re: /facture\s*(?:n[°o]?|numero)?\s*:?\s*[a-z0-9/_.-]*\s+du\s+/, fenetre: 20 },
  { re: /emise?\s+le\s*/, fenetre: 20 },
  // Lieu et date d'en-tête : « RICHEBOURG, le 09/09/2026 », « RUNGIS le, 21/10/2026 »
  { re: /[a-z)]\s*,?\s+le\s*,?\s*(?=\d)/, fenetre: 14 },
  // « Date : 25/11/2026 » (EGEP, CIF, note d'honoraires)
  { re: /\bdate\s*:\s*/, fenetre: 14 },
]

export function extraireDateFacture(texte) {
  const t = normaliserTexte(texte)
  const d = dateApresLibelles(t, LIBELLES_DATE_FACTURE)
  if (d) return d
  // Date collée AVANT son libellé (mise en page en colonnes) : « 18/11/2026Date : »
  const m = t.match(/(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})\s*date\s*:/)
  return m ? parseDateFr(m[1]) : null
}

const LIBELLES_ECHEANCE = [
  { re: /date\s*d'\s*echeance\s*[:-]?\s*/ },
  { re: /date\s*limite\s*de\s*(?:paiement|reglement)\s*[:-]?\s*/ },
  { re: /a\s*regler\s*avant\s*le\s*/ },
  { re: /payable\s*(?:avant\s*)?le\s*/ },
  { re: /date\s*de\s*reglement\s*[:-]?\s*/ },
  // « Valeur en votre aimable règlement au 01/01/27 » (EGEP)
  { re: /reglement\s+au\s*/, fenetre: 14 },
  // « Echéance 18/11/26 », « Echéancier de vos règlements 31/10/2026 »
  { re: /echeanc(?:e|ier)\s*[:-]?\s*/ },
]

// Paiement à réception : l'échéance est la date de facture.
const A_RECEPTION = /(?:reglement|paiement|payer|payable|virement bancaire)\s*(?::|comptant)?\s*a\s+reception/

export function extraireDateEcheance(texte, dateFacture = null) {
  const t = normaliserTexte(texte)
  const facture = dateFacture || extraireDateFacture(texte)
  let d = dateApresLibelles(t, LIBELLES_ECHEANCE)
  // Une échéance antérieure à la facture est forcément une erreur de lecture.
  if (d && facture && d < facture) d = null
  if (!d && facture && A_RECEPTION.test(t)) d = facture
  return d
}
