import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ELFI CHAT",
  description: "A considered workspace for AI conversations.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

const themeInit = `try{var theme=localStorage.getItem('elfi-theme');if(theme==='light'||theme==='dark'){document.documentElement.dataset.theme=theme}}catch{}`;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
