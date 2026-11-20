import { lazy, Suspense } from 'react'
import Dashboard from '../pages/dashboard/Dashboard'

const MapPage = lazy(() => import('../components/map/MapPage'))

function App() {
  if (window.location.pathname.replace(/\/+$/, '') === '/map') {
    return (
      <Suspense fallback={<div role="status">Cargando el mapa…</div>}>
        <MapPage />
      </Suspense>
    )
  }

  return <Dashboard />
}

export default App
