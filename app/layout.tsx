import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Policy Intelligence Platform',
  description: 'A source-grounded workspace for people policies and workplace questions.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
