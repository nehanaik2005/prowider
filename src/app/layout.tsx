import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { Navbar } from "@/components/Navbar";
import { getAdminSession } from "@/lib/auth";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Prowider — Lead Generation & Automatic Distribution System",
  description:
    "Automatically distribute customer service enquiries to eligible providers with persistent round-robin rotation, quota enforcement, real-time monitoring, and idempotent payment webhooks.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getAdminSession();

  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen flex flex-col font-sans">
        <Navbar isAdmin={Boolean(session)} adminEmail={session?.email ?? null} />
        <main className="flex-1">{children}</main>
        <footer className="border-t border-slate-200 bg-white mt-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
            <p>
              <span className="font-semibold text-slate-700">Prowider</span> — Lead Generation &amp; Automatic Distribution System
            </p>
            <p>PostgreSQL · Prisma · Next.js · Transaction-Safe Round-Robin</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
