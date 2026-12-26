import type { Metadata } from "next";
import { Inter } from "next/font/google";
import fs from "node:fs";
import path from "node:path";
import "./globals.css";
import {
  ThemeProvider,
  PrivacyProvider,
  ToastProvider,
  AppStateProvider,
  type DataSourceKind,
} from "@/contexts";
import { AppShell } from "@/components/shell";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Aksjeoversikt",
  description:
    "Personlig aksjeoversikt — portefølje, investeringsteser, verdsettelse, kvartalsrapporter og nyheter på lokale filer.",
};

function detectInitialDataSource(): { isDemo: boolean; source: DataSourceKind } {
  const envDir = process.env.DATA_DIR?.trim();
  if (envDir && fs.existsSync(envDir)) {
    return { isDemo: false, source: "env" };
  }
  const localDataDir = path.join(process.cwd(), "data");
  if (
    fs.existsSync(path.join(localDataDir, "accounts.yaml")) ||
    fs.existsSync(path.join(localDataDir, "companies"))
  ) {
    return { isDemo: false, source: "data" };
  }
  return { isDemo: true, source: "demo" };
}

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('aksjeoversikt-theme');var r=document.documentElement;if(t==='light'){r.classList.remove('dark');r.style.colorScheme='light';}else{r.classList.add('dark');r.style.colorScheme='dark';}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const dataSource = detectInitialDataSource();

  return (
    <html lang="nb" className={`dark ${inter.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="bg-canvas text-primary antialiased overflow-hidden">
        <ThemeProvider>
          <PrivacyProvider>
            <ToastProvider>
              <AppStateProvider
                initialIsDemo={dataSource.isDemo}
                initialDataSource={dataSource.source}
              >
                <AppShell>{children}</AppShell>
              </AppStateProvider>
            </ToastProvider>
          </PrivacyProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
