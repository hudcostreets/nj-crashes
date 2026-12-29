import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { HelmetProvider } from 'react-helmet-async'
import { QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from './contexts/ThemeContext'
import App from './App'
import { queryClient } from './lib/queryClient'
import { installSelectBlur } from './lib/selectFocus'
import '../styles/globals.css'
import 'leaflet/dist/leaflet.css'
import '@fortawesome/fontawesome-svg-core/styles.css'

// A lazy chunk that won't load means a deploy replaced this build (a tab left open across it, or a load inside the
// seconds the deploy takes to reach every edge): reload into the new one, at most once a minute so a broken deploy
// can't loop.
window.addEventListener('vite:preloadError', () => {
  const last = Number(sessionStorage.getItem('preload-reload') ?? 0)
  if (Date.now() - last < 60_000) return
  sessionStorage.setItem('preload-reload', String(Date.now()))
  location.reload()
})

installSelectBlur()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <HelmetProvider>
        <ThemeProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </ThemeProvider>
      </HelmetProvider>
    </QueryClientProvider>
  </React.StrictMode>,
)
