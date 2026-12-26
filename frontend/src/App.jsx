import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import ErrorBoundary from './components/ErrorBoundary'
import LandingPage from './pages/LandingPage'
import NotFoundPage from './pages/NotFoundPage'
import { BASE } from './lib/base'
import { recentRepos } from './lib/chatStorage'
import { repoPath } from './lib/repo'

// The workspace brings the syntax highlighter and the diagram library with it,
// so it only loads once someone opens a repo.
const RepoPage = lazy(() => import('./pages/RepoPage'))

// The workspace used to live at /chat.
function OldAddress() {
  const [last] = recentRepos()
  return <Navigate to={last ? repoPath(last.repoName) : '/'} replace />
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter basename={BASE || '/'}>
        <Suspense fallback={<div className="min-h-screen bg-paper" />}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/r/:owner/:repo" element={<RepoPage />} />
            <Route path="/chat" element={<OldAddress />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ErrorBoundary>
  )
}
