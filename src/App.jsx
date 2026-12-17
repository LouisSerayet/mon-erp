import { Suspense, lazy } from 'react'
import { Routes, Route, Navigate, useParams } from 'react-router-dom'
import { DataProvider } from './DataContext'
import { AuthProvider, useAuth } from './lib/AuthContext'
import { useDroits } from './lib/useDroits'
import Layout from './components/Layout'
import Login from './pages/Login'

// Chargement différé : chaque page n'est téléchargée que lorsqu'on y
// accède, au lieu de tout charger d'un bloc au premier écran — utile
// surtout sur mobile/4G où le premier chargement compte. Login reste en
// chargement immédiat car c'est le tout premier écran vu par quelqu'un de
// non connecté, pas la peine de lui ajouter un aller-retour réseau.
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Projets = lazy(() => import('./pages/Projets'))
const ProjetDetail = lazy(() => import('./pages/ProjetDetail'))
const Batiment = lazy(() => import('./pages/Batiment'))
const Batiments = lazy(() => import('./pages/Batiments'))
const Opportunites = lazy(() => import('./pages/Opportunites'))
const Clients = lazy(() => import('./pages/Clients'))
const Fournisseurs = lazy(() => import('./pages/Fournisseurs'))
const FacturesClients = lazy(() => import('./pages/FacturesClients'))
const FacturesFournisseurs = lazy(() => import('./pages/FacturesFournisseurs'))
const CommandesFournisseurs = lazy(() => import('./pages/CommandesFournisseurs'))
const Recherche = lazy(() => import('./pages/Recherche'))
const Financier = lazy(() => import('./pages/Financier'))
const Corbeille = lazy(() => import('./pages/Corbeille'))
const Historique = lazy(() => import('./pages/Historique'))
const Exports = lazy(() => import('./pages/Exports'))
const BoiteReceptionFactures = lazy(() => import('./pages/BoiteReceptionFactures'))
const Parametres = lazy(() => import('./pages/Parametres'))

function ChargementPage() {
  return (
    <div style={{ padding: 40, textAlign: 'center', color: '#9CA3AF', fontFamily: 'Inter, sans-serif', fontSize: 13 }}>
      Chargement...
    </div>
  )
}

// <Navigate> exige une cible "to" statique — pour préserver un lien du
// type /tresorerie/<tab> (ancienne URL par onglet, avant la fusion dans
// Financier) sans perdre l'onglet demandé, il faut lire :tab et choisir
// la cible dynamiquement, d'où ce petit composant au lieu d'une simple
// <Route element={<Navigate .../>} />.
function RedirectTresorerieTab() {
  const { tab } = useParams()
  // 'rapprochement' et non 'comptes' : l'onglet Comptes a été retiré (voir
  // Financier.jsx) — un vieux lien vers /tresorerie/comptes ou
  // /tresorerie/tva tombe maintenant sur Rapprochement plutôt que sur un
  // onglet qui n'existe plus (Financier.jsx a de toute façon ce même repli
  // si `tab` ne correspond à aucun onglet restant).
  return <Navigate to={'/financier/' + (tab || 'rapprochement')} replace />
}

// Onglet Financier réservé aux rôles ayant le droit "financier_acces"
// (voir sql/droits_roles_migration.sql, src/lib/useDroits.js) — tant que
// les droits n'ont pas fini de charger, on affiche "Chargement..." plutôt
// que de montrer la page un instant avant de la masquer.
function RequireFinancier({ children }) {
  const { aDroit, charge } = useDroits()
  if (!charge) return <ChargementPage />
  if (!aDroit('financier_acces')) {
    return (
      <div style={{ padding: 60, textAlign: 'center', color: '#9CA3AF', fontFamily: 'Inter, sans-serif', fontSize: 13 }}>
        Accès non autorisé — cette section est réservée à certains rôles (voir "Mes informations").
      </div>
    )
  }
  return children
}

function Gate() {
  const { session, loading } = useAuth()

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#9CA3AF', fontFamily: 'Inter, sans-serif', fontSize: 13 }}>
        Chargement...
      </div>
    )
  }

  if (!session) return <Login />

  return (
    <DataProvider>
      <Suspense fallback={<ChargementPage />}>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route index element={<Navigate to="/dashboard" replace />} />
            <Route path="dashboard" element={<Dashboard />} />
            <Route path="projets" element={<Projets />} />
            <Route path="projets/:id" element={<ProjetDetail />} />
            <Route path="batiments" element={<Batiments />} />
            <Route path="opportunites" element={<Opportunites />} />
            <Route path="batiments/:id" element={<Batiment />} />
            {/* Ancien onglet "Devis" fusionné dans Projets (un projet démarre
                directement en devis, statut "Brouillon") — on garde une
                redirection pour les anciens liens/favoris. */}
            <Route path="devis" element={<Navigate to="/projets" replace />} />
            <Route path="clients" element={<Clients />} />
            <Route path="fournisseurs" element={<Fournisseurs />} />
            <Route path="factures-clients" element={<FacturesClients />} />
            <Route path="factures-fournisseurs" element={<FacturesFournisseurs />} />
            <Route path="commandes-fournisseurs" element={<CommandesFournisseurs />} />
            <Route path="boite-reception-factures" element={<BoiteReceptionFactures />} />
            <Route path="recherche" element={<Recherche />} />
            {/* Financier (ex-"Trésorerie") regroupe Rapprochement/Compte de
                résultat en onglets (voir Financier.jsx — Comptes, TVA et
                Dépenses y figuraient aussi avant, retirés à la demande de
                Louis). Les anciennes URLs (/tresorerie, /tresorerie/:tab,
                /resultat, /rapprochement, /depenses) redirigent vers
                l'onglet correspondant pour préserver les favoris/liens
                existants (même principe que la redirection /devis ->
                /projets ci-dessus) — /depenses retombe sur Rapprochement
                puisque l'onglet Dépenses n'existe plus. */}
            <Route path="financier" element={<Navigate to="/financier/rapprochement" replace />} />
            <Route path="financier/:tab" element={<RequireFinancier><Financier /></RequireFinancier>} />
            <Route path="tresorerie" element={<Navigate to="/financier/rapprochement" replace />} />
            <Route path="tresorerie/:tab" element={<RedirectTresorerieTab />} />
            <Route path="resultat" element={<Navigate to="/financier/resultat" replace />} />
            <Route path="rapprochement" element={<Navigate to="/financier/rapprochement" replace />} />
            <Route path="depenses" element={<Navigate to="/financier/rapprochement" replace />} />
            <Route path="corbeille" element={<Corbeille />} />
            <Route path="historique" element={<Historique />} />
            <Route path="exports" element={<Exports />} />
            <Route path="parametres" element={<Parametres />} />
          </Route>
        </Routes>
      </Suspense>
    </DataProvider>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  )
}
