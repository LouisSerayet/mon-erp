import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import './index.css'

// Après une mise en ligne, les fichiers des pages changent de nom
// (assets/Financier-<hash>.js...). Un onglet ouvert AVANT la mise en ligne
// demande encore les anciens noms : la page ne s'ouvre plus (ex. Financier →
// Rapprochement, déc. 2026) tant qu'on n'a pas rechargé. Vite signale cet
// échec par l'évènement « vite:preloadError » : on recharge alors la page
// une fois, automatiquement, pour récupérer la nouvelle version. Garde-fou
// anti-boucle : pas plus d'un rechargement par minute.
window.addEventListener('vite:preloadError', (event) => {
  let dernier = 0
  try { dernier = Number(sessionStorage.getItem('rechargement-version') || 0) } catch { /* stockage indisponible */ }
  if (Date.now() - dernier < 60000) return
  try { sessionStorage.setItem('rechargement-version', String(Date.now())) } catch { /* stockage indisponible */ }
  event.preventDefault()
  window.location.reload()
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
