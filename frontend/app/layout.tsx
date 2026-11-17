import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Graph Mentor',
  description: 'Chat with your documents as knowledge graphs'
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                var t = localStorage.getItem('finsk_theme_v1') || 'system';
                var isDark = t === 'dark' || (t === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
                if (isDark) {
                  document.documentElement.setAttribute('data-theme', 'dark');
                }
                var c = localStorage.getItem('gm_sidebar_collapsed');
                var isCol = c === '1';
                document.documentElement.style.setProperty('--app-sidebar-w', isCol ? '64px' : '240px');
              } catch (e) {}
            `,
          }}
        />
        {children}
      </body>
    </html>
  );
}
