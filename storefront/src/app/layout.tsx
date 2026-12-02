import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Inter, Montserrat, Hind_Siliguri } from "next/font/google";
import "./globals.css";
import { JsonLd } from "@/components/JsonLd";
import { getCategories } from "@/lib/catalog";
import { site } from "@/lib/site";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const montserrat = Montserrat({ subsets: ["latin"], weight: ["700", "800"], variable: "--font-montserrat", display: "swap" });
const hind = Hind_Siliguri({ subsets: ["bengali", "latin"], weight: ["500", "600", "700"], variable: "--font-hind", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: { default: `${site.name} — CCTV, Hard Disks & Accessories in Bangladesh`, template: `%s | ${site.name}` },
  description:
    "Hard disks, CCTV power supplies, baluns, racks, Wi-Fi and IP cameras — real stock, fair prices and courier delivery across Bangladesh.",
  openGraph: { siteName: site.name, locale: "en_BD", type: "website" },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const cats = (await getCategories()).slice(0, 8);
  return (
    <html lang="en" className={`${inter.variable} ${montserrat.variable} ${hind.variable}`}>
      <body>
        <JsonLd
          data={[
            {
              "@context": "https://schema.org",
              "@type": "Organization",
              name: site.name,
              url: site.url,
              logo: site.url + site.logo,
              email: site.email,
              telephone: site.phone,
            },
            {
              "@context": "https://schema.org",
              "@type": "WebSite",
              name: site.name,
              url: site.url,
              potentialAction: {
                "@type": "SearchAction",
                target: `${site.url}/search?q={query}`,
                "query-input": "required name=query",
              },
            },
          ]}
        />
        <div className="bg-navy text-white">
          <div className="mx-auto flex max-w-[1200px] items-center gap-6 px-4 py-2 text-[13px]">
            <span className="font-semibold">{site.tagline}</span>
            <span className="ml-auto hidden text-white/75 sm:inline">{site.address.street}</span>
            <a href={`tel:${site.phone}`} className="font-bold">{site.phoneDisplay}</a>
          </div>
        </div>
        <header className="border-b border-line bg-card">
          <div className="mx-auto flex max-w-[1200px] items-center gap-6 px-4 py-4">
            <Link href="/" aria-label={`${site.name} home`}>
              <Image src={site.logo} alt={site.name} width={190} height={18} priority />
            </Link>
            <form action="/search" className="flex flex-1 overflow-hidden rounded-lg border-2 border-brand" role="search">
              <input
                name="q"
                aria-label="Search products"
                placeholder="Search hard disk, balun, power supply, model no…"
                className="w-full px-3.5 py-2.5 text-sm outline-none"
              />
              <button className="bg-brand px-5 text-sm font-bold text-white">Search</button>
            </form>
            <a className="hidden text-sm font-bold md:block" href="/account">Account</a>
            <a className="text-sm font-bold" href="/cart">Cart</a>
          </div>
          <nav aria-label="Categories" className="mx-auto max-w-[1200px] overflow-x-auto px-4">
            <ul className="flex gap-6 whitespace-nowrap py-3 text-sm font-semibold">
              {cats.map((c) => (
                <li key={c.slug}>
                  <Link href={`/${c.slug}`} className="hover:text-brand-text">{c.label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        </header>
        <main className="mx-auto max-w-[1200px] px-4 pb-16 pt-6">{children}</main>
        <footer className="bg-navy text-white/80">
          <div className="mx-auto grid max-w-[1200px] gap-8 px-4 py-12 sm:grid-cols-3">
            <div className="space-y-3">
              <Image src={site.logoDark} alt={site.name} width={190} height={18} />
              <p className="text-sm">CCTV supplies, hard disks and accessories — stocked in bulk, sold at fair prices to everyone.</p>
            </div>
            <address className="not-italic text-sm leading-7">
              {site.address.street}, {site.address.locality}
              <br />
              <a href={`tel:${site.phone}`}>{site.phoneDisplay}</a> · <a href={`mailto:${site.email}`}>{site.email}</a>
            </address>
            <ul className="text-sm leading-7">
              {cats.slice(0, 5).map((c) => (
                <li key={c.slug}><Link href={`/${c.slug}`}>{c.label}</Link></li>
              ))}
            </ul>
          </div>
        </footer>
      </body>
    </html>
  );
}
