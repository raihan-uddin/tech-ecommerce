import Image from "next/image";
import Link from "next/link";
import { ProductCard } from "@/components/ProductCard";
import { getCatalog, getCategories, taka } from "@/lib/catalog";

export const revalidate = 300; // rebuild at most every 5 min; on-demand revalidation in production

export default async function Home() {
  const [all, cats] = await Promise.all([getCatalog(), getCategories()]);
  const best = [...all]
    .filter((p) => p.soldRecently > 0)
    .sort((a, b) => b.soldRecently * b.price - a.soldRecently * a.price)
    .slice(0, 8);
  const hdd = all.filter((p) => p.categorySlug === "hard-disks");
  const cheapestHdd = Math.min(...hdd.map((p) => p.price));
  const heroImg = hdd.find((p) => p.image && !p.placeholderPhoto)?.image;
  const stockFor = (re: RegExp) => all.filter((p) => re.test(p.name)).reduce((s, p) => s + p.stock, 0);
  const counters = [
    { n: stockFor(/balun/i), l: "video baluns" },
    { n: stockFor(/adapter/i), l: "CCTV adapters" },
    { n: stockFor(/rack/i), l: "2U racks" },
    { n: stockFor(/power supply/i), l: "power supplies" },
  ];

  return (
    <div className="space-y-10">
      <section className="grid items-center gap-6 rounded-2xl bg-navy p-8 text-white md:grid-cols-[1fr_300px]">
        <div className="space-y-4">
          <span className="inline-block rounded bg-brand px-2.5 py-1 text-xs font-bold">HARD DISKS FOR CCTV</span>
          <h1 className="font-display text-4xl font-extrabold leading-tight">Record more days.<br />Pay less per terabyte.</h1>
          <p className="max-w-md text-white/80">Toshiba S300 and WD surveillance drives — 500 GB to 10 TB, in stock at our store.</p>
          <p className="text-white/80">from <span className="taka font-display text-3xl font-extrabold text-white">{taka(cheapestHdd)}</span></p>
          <Link href="/hard-disks" className="inline-block rounded-lg bg-brand px-5 py-3 font-bold">Shop hard disks</Link>
        </div>
        {heroImg && (
          <div className="relative aspect-square overflow-hidden rounded-2xl bg-white">
            <Image src={heroImg} alt="Surveillance hard disk" fill sizes="300px" className="object-contain p-6" priority />
          </div>
        )}
      </section>

      <section aria-labelledby="cats" className="space-y-4">
        <h2 id="cats" className="font-display text-2xl font-extrabold">Shop by category</h2>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {cats.slice(0, 12).map((c) => (
            <li key={c.slug}>
              <Link href={`/${c.slug}`} className="flex flex-col items-center gap-2 rounded-xl border border-line bg-card p-3 text-center">
                <span className="relative block aspect-[4/3] w-full">
                  {c.image && <Image src={c.image} alt="" fill sizes="160px" className="object-contain" />}
                </span>
                <span className="text-sm font-bold">{c.label}</span>
                <span className="text-xs text-muted">{c.count} products · {c.inStock} in stock</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="best" className="space-y-4">
        <div>
          <h2 id="best" className="font-display text-2xl font-extrabold">Best sellers</h2>
          <p className="text-sm text-ink-2">Ranked by what Arvex customers bought recently</p>
        </div>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {best.map((p, i) => <ProductCard key={p.slug} p={p} priority={i < 2} />)}
        </div>
      </section>

      <section className="flex flex-wrap items-center gap-8 rounded-2xl bg-navy p-8 text-white">
        <div className="mr-auto">
          <h2 className="font-display text-2xl font-extrabold">Ready to ship today</h2>
          <p className="text-sm text-white/75">Real stock from our Anamika Concorde store — updated by our team in the store admin.</p>
        </div>
        {counters.map((c) => (
          <div key={c.l} className="text-center">
            <p className="font-display text-3xl font-extrabold">{c.n.toLocaleString("en-IN")}</p>
            <p className="text-xs text-white/75">{c.l}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
