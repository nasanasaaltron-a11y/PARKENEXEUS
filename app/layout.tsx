import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PARKENEXEUS | Find the parking others miss",
  description: "Discover verified parking options and make every arrival simpler. A smart parking discovery concept for Nagpur.",
  applicationName: "PARKENEXEUS",
  metadataBase: new URL("https://parkenexeus.vercel.app"),
  openGraph: {
    title: "PARKENEXEUS",
    description: "Find the parking others miss.",
    type: "website",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main-content">Skip to main content</a>
        {children}
      </body>
    </html>
  );
}
