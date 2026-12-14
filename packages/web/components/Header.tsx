'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';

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
      <Link href="/" className="logo"><i />Tandemrun</Link>
      <nav className="nav">
        <Link href="/" className={path === '/' ? 'on' : ''}>Home</Link>
        <Link href="/advanced" className={path === '/advanced' ? 'on' : ''}>Advanced</Link>
        <span title={up ? 'Tandemrun is running' : up === false ? 'Tandemrun is not running' : 'Checking…'} style={{ marginLeft: 8 }}>
          <span className={`dot ${up ? 'ok' : up === false ? 'off' : ''}`} />
        </span>
      </nav>
    </header>
  );
}
