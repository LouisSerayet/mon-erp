import { describe, it, expect } from 'vitest'
import { texteCompatiblePdf } from './pdfStyle'

describe('texte imprimable dans les PDF', () => {
  it('« ≈ » devient « env. »', () => {
    expect(texteCompatiblePdf('mezzanine ≈ 6,6 × 5,2 m, Ø ≈ 2,00 m')).toBe('mezzanine env. 6,6 × 5,2 m, Ø env. 2,00 m')
  })
  it('espaces fines des montants formatés en français', () => {
    expect(texteCompatiblePdf('150\u202F000,00\u00A0€ HT')).toBe('150 000,00\u00A0€ HT')
  })
  it('garde les caractères français et typographiques imprimables', () => {
    const t = 'Électricité — « prises » 2P+T, m², œuvre, 3,5 € … ’'
    expect(texteCompatiblePdf(t)).toBe(t)
  })
  it('accents décomposés recomposés, inconnus retirés sans casser la ligne', () => {
    expect(texteCompatiblePdf('e\u0301tage')).toBe('étage')
    expect(texteCompatiblePdf('Chantier 🚧 OK')).toBe('Chantier  OK')
    expect(texteCompatiblePdf('a → b, x ≤ 3')).toBe('a -> b, x <= 3')
  })
})
