import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { get } from "@/lib/db";
import { getI18n } from "@/lib/i18n/server";
import { I18nProvider } from "@/lib/i18n/client";
import AppShell from "@/components/nav/AppShell";
import { ChartDataProvider } from "@/components/ChartContext";
import { noDataSpans } from "@/lib/queries/explore";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "finn-lytics",
  description: "Analytics workbench for FINN car subscription offers",
};


function unread(): number {
  try {
    return get<{ n: number }>("SELECT count(*) n FROM alert_hits WHERE read = 0")?.n ?? 0;
  } catch {
    return 0;
  }
}

/** time of the latest scraped snapshot, e.g. "29.12. 11:00" */
function lastImport(locale: string): string | null {
  try {
    const ts = get<{ ts: string | null }>("SELECT max(ts) ts FROM snapshots WHERE n_cars > 0")?.ts;
    if (!ts) return null;
    const [d, h] = ts.split(" ");
    const [, m, day] = d.split("-");
    return locale === "de" ? `${day}.${m}. ${h}` : `${day}/${m} ${h}`;
  } catch {
    return null;
  }
}

export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { locale } = await getI18n();
  const unreadAlerts = unread();
  let spans: [number, number][] = [];
  try { spans = noDataSpans(); } catch { /* empty DB */ }
  return (
    <html lang={locale}>
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <I18nProvider locale={locale}>
          <ChartDataProvider spans={spans}>
            <AppShell unreadAlerts={unreadAlerts} lastImport={lastImport(locale)}>{children}</AppShell>
          </ChartDataProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
