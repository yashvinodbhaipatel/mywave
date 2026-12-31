import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { ToastProvider } from "@/components/ToastProvider";
import "./globals.css";

const interSans = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: {
    default: "MyWave | Telecom & SIP Operations",
    template: "%s | MyWave",
  },
  description:
    "Modern Eclipse telecommunications SaaS dashboard integrated with SpoofWave SIP operations and hosted WebRTC calling.",
};

const THEME_INIT_SCRIPT =
  'try{var v=localStorage.getItem("color-scheme");if(v==="dark"||v==="light"||v==="light dark"){document.querySelector(\'meta[name="color-scheme"]\').setAttribute("content",v);}}catch{}';

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${interSans.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <head>
        <meta name="color-scheme" content="light dark" />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="relative min-h-full bg-[var(--mw-bg)] text-[var(--mw-text)] flex flex-col">
        <div aria-hidden="true" className="mw-ambient-stage">
          <div className="mw-ambient-orb mw-ambient-orb-primary" />
          <div className="mw-ambient-orb mw-ambient-orb-secondary" />
          <div className="mw-ambient-grid" />
        </div>
        <div className="relative z-10 flex min-h-full flex-1 flex-col">
          <ToastProvider>{children}</ToastProvider>
        </div>
      </body>
    </html>
  );
}
