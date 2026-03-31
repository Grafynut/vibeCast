import VideoPlayer from "./components/VideoPlayer";

function BrandIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" aria-hidden="true">
      <rect
        x="3.6"
        y="5.4"
        width="11.8"
        height="13.2"
        rx="2.2"
        fill="#0f172a"
        stroke="#38bdf8"
        strokeWidth="1.6"
      />
      <path
        d="M15.4 9.4 20.2 7.5v9l-4.8-1.9"
        stroke="#38bdf8"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8.2 9.2 12.3 12l-4.1 2.8V9.2Z"
        fill="#f97316"
      />
      <circle cx="19.8" cy="7.2" r="1.3" fill="#f97316" />
    </svg>
  );
}

export default function App() {
  return (
    <main className="software-window">
      <header className="software-titlebar flex items-center justify-between px-4 py-3 md:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="inline-flex items-center gap-2 text-slate-100">
            <BrandIcon />
            <p className="truncate text-[2rem] font-semibold tracking-tight text-slate-100">
              VibeCast Room
            </p>
          </div>
          <span className="title-chip hidden md:inline-flex">
            Stream Together
          </span>
          <span className="title-chip title-chip-ready hidden md:inline-flex">
            Sync + Call
          </span>
        </div>
        <button type="button" className="header-dots" aria-label="Window menu">
          <span />
          <span />
          <span />
        </button>
      </header>

      <section className="software-content p-3 md:p-5">
        <VideoPlayer />
      </section>
    </main>
  );
}
