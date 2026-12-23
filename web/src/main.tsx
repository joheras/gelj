import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { initDrive } from './drive/service'
import { initPwa } from './pwa'
import { recordErrors } from './ui/diagnostics'
import { ErrorBoundary } from './ui/ErrorBoundary'

recordErrors()
initPwa()
initDrive()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
