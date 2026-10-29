import type { Metadata, Viewport } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Эльфа город",
  description: "Семейная игра — общий банк, владения и история операций",
  applicationName: "Эльфа город",
  manifest: "/manifest.json",
};
export const viewport: Viewport = { themeColor: "#17345a", width: "device-width", initialScale: 1 };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ru"><body>{children}</body></html>;
}
