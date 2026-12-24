import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/common'
import { CookWatchProvider, ProbeProvider, ScaleProvider } from './contexts'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <ProbeProvider>
        <ScaleProvider>
          <CookWatchProvider>
            <App />
          </CookWatchProvider>
        </ScaleProvider>
      </ProbeProvider>
    </ErrorBoundary>
  </StrictMode>,
)
