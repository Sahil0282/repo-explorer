import { Component } from 'react'
import { BASE } from '../lib/base'

// If something in the page breaks, say so and offer a way back.
export default class ErrorBoundary extends Component {
  state = { broken: false }

  static getDerivedStateFromError() {
    return { broken: true }
  }

  componentDidCatch(error, info) {
    console.error(error, info.componentStack)
  }

  render() {
    if (!this.state.broken) return this.props.children
    return (
      <main className="min-h-[100dvh] bg-mint px-5 sm:px-8 grid place-items-center">
        <div className="max-w-[36rem]" role="alert">
          <h1 className="font-bold tracking-[-0.02em] leading-[1] text-[2.5rem] sm:text-[3.25rem]">This page broke</h1>
          <p className="mt-5 text-[1.125rem] leading-relaxed">Your questions are saved in this browser. Reloading usually fixes it.</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <button type="button" className="btn" onClick={() => window.location.reload()}>Reload</button>
            <a href={BASE || '/'} className="btn-quiet min-h-[44px]">Go to the home page</a>
          </div>
        </div>
      </main>
    )
  }
}
