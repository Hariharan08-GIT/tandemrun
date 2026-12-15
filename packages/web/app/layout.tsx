import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';
import { AgentMetaProvider } from '../components/AgentMeta';
import Header from '../components/Header';
import { ThemeProvider } from '../components/Theme';
import { VerbosityProvider } from '../components/Verbosity';
import { THEME_BOOT } from '../lib/theme';
import './globals.css';

// Self-hosted (latin subset): no network at build or run time. Geist for text, Geist Mono for code, Instrument Serif for display.
const sans = localFont({ src: './fonts/Geist.woff2', variable: '--font-sans', display: 'swap', weight: '100 900' });
const mono = localFont({ src: './fonts/GeistMono.woff2', variable: '--font-mono', display: 'swap', weight: '100 900' });
const serif = localFont({
  src: [{ path: './fonts/InstrumentSerif.woff2', style: 'normal', weight: '400' }, { path: './fonts/InstrumentSerif-Italic.woff2', style: 'italic', weight: '400' }],
  variable: '--font-serif', display: 'swap',
});

export const metadata: Metadata = { title: 'Tandemrun', description: 'One prompt. A team of coding agents.' };
export const viewport: Viewport = { themeColor: '#0a0a0b', colorScheme: 'dark light', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${serif.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} /></head>
      <body>
        <a className="skip" href="#main">Skip to content</a>
        <ThemeProvider>
          <AgentMetaProvider>
            <VerbosityProvider>
            <Header />
            <main id="main" className="wrap">{children}</main>
            </VerbosityProvider>
          </AgentMetaProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
