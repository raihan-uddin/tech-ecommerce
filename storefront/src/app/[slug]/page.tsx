import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/JsonLd";
import { ProductCard, StockLine } from "@/components/ProductCard";
import { getCatalog, getCategories, sortForListing, taka, type Product } from "@/lib/catalog";
import { site } from "@/lib/site";

export const revalidate = 300;
export const dynamicParams = true;

type Params = { params: Promise<{ slug: string }> };

async function resolve(slug: string) {
  const [all, cats] = await Promise.all([getCatalog(), getCategories()]);
  const cat = cats.find((c) => c.slug === slug);
  if (cat) return { kind: "category" as const, cat, products: all.filter((p) => p.categorySlug === slug).sort(sortForListing) };
  const product = all.find((p) => p.slug === slug);
  if (product) return { kind: "product" as const, product, related: all.filter((p) => p.categorySlug === product.categorySlug && p.slug !== slug).sort(sortForListing).slice(0, 4), cat: cats.find((c) => c.slug === product.categorySlug)! };
  return null;
}

export async function generateStaticParams() {
  const [all, cats] = await Promise.all([getCatalog(), getCategories()]);
  return [...cats.map((c) => ({ slug: c.slug })), ...all.map((p) => ({ slug: p.slug }))];
}

const month = new Date().toLocaleString("en-GB", { month: "long", year: "numeric" });

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const r = await resolve(slug);
  if (!r) return {};
  if (r.kind === "category") {
    const min = Math.min(...r.products.map((p) => p.price));
    return {
      title: `${r.cat.label} Price in Bangladesh (${month})`,
      description: `${r.cat.count} ${r.cat.label.toLowerCase()} from ${taka(min)} — ${r.cat.inStock} in stock now. Official warranty, quantity prices and courier delivery across Bangladesh.`,
      alternates: { canonical: `/${slug}` },
    };
  }
  const p = r.product;
  return {
    title: `${p.name} Price in Bangladesh`,
    description: `${p.name} at ${taka(p.price)} — ${p.availability === "OutOfStock" ? "out of stock, get notified when back" : `${p.stock} in stock`}. ${p.description}`.slice(0, 158),
    alternates: { canonical: `/${slug}` },
    openGraph: { title: p.name, images: p.image ? [{ url: p.image }] : [], type: "website" },
  };
}

const schemaAvailability = (p: Product) =>
  p.availability === "OutOfStock" ? "https://schema.org/OutOfStock" : p.availability === "LowStock" ? "https://schema.org/LimitedAvailability" : "https://schema.org/InStock";

function Crumbs({ items }: { items: { name: string; href: string }[] }) {
  return (
    <>
      <nav aria-label="Breadcrumb" className="text-[13px] text-muted">
        {items.map((it, i) => (
          <span key={it.href}>
            {i > 0 && "  ›  "}
            {i < items.length - 1 ? <Link href={it.href} className="hover:text-brand-text">{it.name}</Link> : <span className="text-ink">{it.name}</span>}
          </span>
        ))}
      </nav>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: site.url + it.href })),
        }}
      />
    </>
  );
}

export default async function Page({ params }: Params) {
  const { slug } = await params;
  const r = await resolve(slug);
  if (!r) notFound();

  if (r.kind === "category") {
    const { cat, products } = r;
    const min = Math.min(...products.map((p) => p.price));
    return (
      <div className="space-y-6">
        <Crumbs items={[{ name: "Home", href: "/" }, { name: cat.label, href: `/${cat.slug}` }]} />
        <header className="space-y-1">
          <h1 className="font-display text-3xl font-extrabold">{cat.label} Price in Bangladesh</h1>
          <p className="text-sm text-ink-2">{cat.count} products · {cat.inStock} in stock now · from <span className="taka">{taka(min)}</span> · courier across Bangladesh</p>
        </header>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
          {products.map((p, i) => <ProductCard key={p.slug} p={p} priority={i < 4} />)}
        </div>
        <JsonLd
          data={{
            "@context": "https://schema.org",
            "@type": "ItemList",
            name: `${cat.label} Price in Bangladesh`,
            itemListElement: products.slice(0, 30).map((p, i) => ({ "@type": "ListItem", position: i + 1, url: `${site.url}/${p.slug}`, name: p.name })),
          }}
        />
      </div>
    );
  }

  const { product: p, related, cat } = r;
  return (
    <div className="space-y-8">
      <Crumbs items={[{ name: "Home", href: "/" }, { name: cat.label, href: `/${cat.slug}` }, { name: p.name, href: `/${p.slug}` }]} />
      <section className="grid gap-8 rounded-2xl border border-line bg-card p-6 md:grid-cols-[420px_1fr]">
        <div className="relative aspect-square overflow-hidden rounded-xl bg-white">
          {p.image ? (
            <Image src={p.image} alt={p.name} fill sizes="(max-width: 768px) 100vw, 420px" className="object-contain p-4" priority />
          ) : (
            <span className="grid h-full place-items-center text-sm font-semibold text-muted">Photo coming</span>
          )}
          {p.placeholderPhoto && <span className="absolute left-3 top-3 rounded bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-800">Placeholder photo</span>}
        </div>
        <div className="space-y-4">
          <p className="text-xs font-bold uppercase tracking-wide text-brand-text">{p.brand} · {cat.label}</p>
          <h1 className="font-display text-3xl font-extrabold leading-tight">{p.name}</h1>
          {p.description && <p className="text-ink-2">{p.description}</p>}
          <p className="taka font-display text-4xl font-extrabold">{taka(p.price)}</p>
          <StockLine p={p} />
          <div className="flex gap-3">
            <button type="button" className={`flex-1 rounded-lg px-5 py-3 font-bold ${p.availability === "OutOfStock" ? "border border-line" : "bg-brand text-white"}`}>
              {p.availability === "OutOfStock" ? "Notify me when available" : "Add to cart"}
            </button>
            {p.availability !== "OutOfStock" && <button type="button" className="flex-1 rounded-lg bg-navy px-5 py-3 font-bold text-white">Buy now</button>}
          </div>
          <p className="text-sm text-ink-2">Courier to all districts · Pick up at {site.address.street}</p>
        </div>
      </section>

      {Object.keys(p.specs).length > 0 && (
        <section className="rounded-2xl border border-line bg-card p-6">
          <h2 className="mb-3 font-display text-xl font-extrabold">Specifications</h2>
          <table className="w-full text-sm">
            <tbody>
              {Object.entries(p.specs).map(([k, v]) => (
                <tr key={k} className="border-t border-line">
                  <th scope="row" className="w-48 py-2.5 text-left font-semibold text-ink-2">{k}</th>
                  <td className="py-2.5">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {related.length > 0 && (
        <section className="space-y-4">
          <h2 className="font-display text-xl font-extrabold">More {cat.label.toLowerCase()}</h2>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {related.map((x) => <ProductCard key={x.slug} p={x} />)}
          </div>
        </section>
      )}

      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "Product",
          name: p.name,
          description: p.description,
          image: p.image ? [site.url + p.image] : undefined,
          sku: `ARV-${p.erpId}`,
          mpn: p.model,
          brand: { "@type": "Brand", name: p.brand },
          category: cat.label,
          offers: {
            "@type": "Offer",
            url: `${site.url}/${p.slug}`,
            priceCurrency: "BDT",
            price: p.price.toFixed(2),
            availability: schemaAvailability(p),
            itemCondition: "https://schema.org/NewCondition",
            seller: { "@type": "Organization", name: site.name },
          },
        }}
      />
    </div>
  );
}
