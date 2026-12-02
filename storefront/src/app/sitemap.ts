import type { MetadataRoute } from "next";
import { getCatalog, getCategories } from "@/lib/catalog";
import { site } from "@/lib/site";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [all, cats] = await Promise.all([getCatalog(), getCategories()]);
  const now = new Date();
  return [
    { url: site.url, lastModified: now, changeFrequency: "daily", priority: 1 },
    ...cats.map((c) => ({ url: `${site.url}/${c.slug}`, lastModified: now, changeFrequency: "daily" as const, priority: 0.8 })),
    ...all.map((p) => ({
      url: `${site.url}/${p.slug}`,
      lastModified: now,
      changeFrequency: "weekly" as const,
      priority: p.availability === "OutOfStock" ? 0.4 : 0.6,
      images: p.image ? [site.url + p.image] : undefined,
    })),
  ];
}
