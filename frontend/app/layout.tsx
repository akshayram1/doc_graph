import type { Metadata } from 'next';
import { DM_Sans, JetBrains_Mono, Playfair_Display } from 'next/font/google';
import AuthProvider from '@/components/AuthProvider';
import ToastHost from '@/components/ToastHost';
import './globals.css';
import './studio.css';

const dmSans = DM_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-dm-sans',
  display: 'swap'
});

const playfair = Playfair_Display({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-playfair',
  display: 'swap'
});

const mono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains',
  display: 'swap'
});

export const metadata: Metadata = {
  title: 'Graph Mentor',
  description: 'Chat with your documents as knowledge graphs'
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${dmSans.variable} ${playfair.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                var t = localStorage.getItem('finsk_theme_v1') || 'system';
                var isDark = t === 'dark' || (t === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
                document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
                var c = localStorage.getItem('gm_sidebar_collapsed');
                var isCol = c === '1';
                document.documentElement.style.setProperty('--app-sidebar-w', isCol ? '64px' : '248px');
              } catch (e) {}
            `,
          }}
        />
        <AuthProvider>{children}</AuthProvider>
        <ToastHost />
      </body>
    </html>
  );
}
