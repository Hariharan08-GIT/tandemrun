'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { ThemeMenu } from './Theme';

/** Two riders on one bike: two rings, and where they overlap is the run. */
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="8.6" cy="12" r="6.4" fill="none" style={{ stroke: "var(--text)" }} strokeWidth="1.5" />
      <circle cx="15.4" cy="12" r="6.4" fill="none" style={{ stroke: "var(--accent)" }} strokeWidth="1.5" />
      <path d="M12 6.7A6.4 6.4 0 0 1 12 17.3A6.4 6.4 0 0 1 12 6.7Z" style={{ fill: "var(--accent)" }} />
    </svg>
  );
}

export default function Header() {
  const path = usePathname();
  const [up, setUp] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    const ping = () => api.state().then(() => alive && setUp(true), () => alive && setUp(false));
    ping(); const i = setInterval(ping, 5000);
    return () => { alive = false; clearInterval(i); };
  }, []);
  return (
    <header className="wrap hdr">
      <Link href="/" className="brand" aria-label="Tandemrun, home"><Mark /><span translate="no">Tandemrun</span></Link>
      <nav className="nav" aria-label="Main">
        <Link href="/" aria-current={path === '/' ? 'page' : undefined}>Home</Link>
        <Link href="/advanced" aria-current={path === '/advanced' ? 'page' : undefined}>Advanced</Link>
        <ThemeMenu />
        <span className="status" role="status" title={up ? 'Tandemrun is running' : up === false ? 'Tandemrun is not running' : 'Checking…'}>
          <span className={`dot ${up ? 'ok' : up === false ? 'off' : ''}`} aria-hidden="true" /><span>{up ? 'Online' : up === false ? 'Offline' : 'Checking…'}</span>
        </span>
      </nav>
    </header>
  );
}
