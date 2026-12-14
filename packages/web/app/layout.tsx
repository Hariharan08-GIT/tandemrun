import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AgentMetaProvider } from '../components/AgentMeta';
import Header from '../components/Header';
import './globals.css';

export const metadata: Metadata = { title: 'Tandemrun', description: 'One prompt. A team of coding agents.' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AgentMetaProvider>
          <Header />
          <main className="wrap" style={{ paddingBottom: 80 }}>{children}</main>
        </AgentMetaProvider>
      </body>
    </html>
  );
}
