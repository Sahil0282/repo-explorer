import { Link } from 'react-router-dom'
import Brand from '../components/ui/Brand'

export default function NotFoundPage() {
  return (
    <div className="min-h-[100dvh] bg-mint px-5 sm:px-8 flex flex-col">
      <header className="py-5"><Brand /></header>
      <main className="flex-1 w-full max-w-[40rem] mx-auto pt-[12vh]">
        <h1 className="font-bold tracking-[-0.02em] leading-[0.98] text-[2.75rem] sm:text-[4rem]">There’s no page here</h1>
        <p className="mt-6 text-[1.1875rem] leading-relaxed max-w-[40ch]">
          The link may be old or mistyped. To open a repo directly, use an address like /r/expressjs/express.
        </p>
        <Link to="/" className="btn mt-8">Go to the home page</Link>
      </main>
    </div>
  )
}
