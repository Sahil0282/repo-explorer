import { Link } from 'react-router-dom'

// The wordmark. Set in type only.
export default function Brand({ className = '' }) {
  return (
    <Link
      to="/"
      className={`font-display font-bold tracking-[-0.01em] leading-none text-[1.375rem] ${className}`}
    >
      RepoExplorer
    </Link>
  )
}
