import Image from "next/image";
import Link from "next/link";
import { type Product, taka } from "@/lib/catalog";

export function StockLine({ p }: { p: Product }) {
  if (p.availability === "OutOfStock") return <p className="text-xs font-semibold text-bad">● Out of stock · Notify me</p>;
  if (p.availability === "LowStock") return <p className="text-xs font-semibold text-warn">● Only {p.stock} left</p>;
  return <p className="text-xs font-semibold text-ok">● {p.stock.toLocaleString("en-IN")} in stock</p>;
}

export function ProductCard({ p, priority = false }: { p: Product; priority?: boolean }) {
  return (
    <article className="flex flex-col gap-2 rounded-xl border border-line bg-card p-3.5">
      <Link href={`/${p.slug}`} className="relative block aspect-[4/3] overflow-hidden rounded-lg bg-white">
        {p.image ? (
          <Image
            src={p.image}
            alt={p.name}
            fill
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 260px"
            className="object-contain p-2"
            priority={priority}
          />
        ) : (
          <span className="grid h-full place-items-center text-xs font-semibold text-muted">Photo coming</span>
        )}
        {p.placeholderPhoto && (
          <span className="absolute left-2 top-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
            Placeholder photo
          </span>
        )}
      </Link>
      <h3 className="line-clamp-2 min-h-[2.5rem] text-sm font-semibold leading-5">
        <Link href={`/${p.slug}`} className="hover:text-brand-text">{p.name}</Link>
      </h3>
      <p className="taka font-display text-xl font-extrabold">{taka(p.price)}</p>
      <StockLine p={p} />
      <button
        type="button"
        className={`mt-auto rounded-lg px-3 py-2.5 text-sm font-bold ${
          p.availability === "OutOfStock" ? "border border-line bg-card text-ink" : "bg-brand text-white"
        }`}
      >
        {p.availability === "OutOfStock" ? "Notify me" : "Add to cart"}
      </button>
    </article>
  );
}
