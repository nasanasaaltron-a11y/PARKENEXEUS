import type { Metadata } from "next";
import "./globals.css";
import "./dashboard.css";

export const metadata: Metadata = {
  title: "PARKENEXEUS | Verification-First Parking Discovery",
  description:
    "Read-only parking discovery MVP with transparent source provenance, operator authorization checks, and honest availability freshness.",
  applicationName: "PARKENEXEUS",
  openGraph: {
    title: "PARKENEXEUS",
    description: "Verification-first parking discovery with transparent provenance and honest availability.",
    type: "website",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
