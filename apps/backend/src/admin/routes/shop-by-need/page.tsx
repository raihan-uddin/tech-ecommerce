import { defineRouteConfig } from "@medusajs/admin-sdk";
import { SquaresPlusSolid } from "@medusajs/icons";
import { Button, Container, Input, Label, Select, Text, toast } from "@medusajs/ui";
import {
  NEED_TILES_MAX,
  shopByNeedSchema,
  type NeedTileSetting,
  type ShopByNeed,
} from "@technova/clients/shop-by-need";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Help, NoAccess, PageHeader } from "../../components/notices";
import { useLang, type Text as Pair } from "../../lib/i18n";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorText } from "../../lib/sdk";

// Shop by need (issue 1271): the home page's "Shop by need" tiles, edited without a release.
// Saved as the `shop_by_need` setting through the audited settings route (read `content.view`
// or `settings.view`, save `content.publish` or `settings.edit`); the server checks every field
// and that each tile's category exists. Without saved tiles the shop shows its built-in ones
// (client.json); a saved empty list hides the section.

type L10n = { en: string; bn?: string };
type Tile = Omit<NeedTileSetting, "subtitle"> & { subtitle?: L10n };

const TEXTS: ["title" | "subtitle", Pair, boolean][] = [
  ["title", { en: "Title", bn: "শিরোনাম" }, true],
  ["subtitle", { en: "Short line", bn: "ছোট লাইন" }, false],
];

/** Drops empty optional texts and Bangla, so the server sees only what staff wrote. */
function clean(tile: Tile): Tile {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(tile)) {
    if (v === undefined || v === "") continue;
    if (v && typeof v === "object" && "en" in v) {
      const t = v as L10n;
      if (k !== "title" && !t.en.trim() && !t.bn?.trim()) continue;
      out[k] = t.bn?.trim() ? { en: t.en, bn: t.bn } : { en: t.en };
      continue;
    }
    out[k] = v;
  }
  return out as Tile;
}

function TileCard({
  index,
  tile,
  count,
  canEdit,
  categories,
  onChange,
  onMove,
  onRemove,
}: {
  index: number;
  tile: Tile;
  count: number;
  canEdit: boolean;
  categories: { handle: string; name: string }[];
  onChange: (tile: Tile) => void;
  onMove: (to: number) => void;
  onRemove: () => void;
}) {
  const { t } = useLang();
  const id = `need-${index}`;
  const text = (k: "title" | "subtitle") => tile[k] ?? { en: "" };
  // A saved handle whose category was since removed stays visible, so staff see what to fix.
  const options =
    tile.category && !categories.some((c) => c.handle === tile.category)
      ? [{ handle: tile.category, name: tile.category }, ...categories]
      : categories;
  return (
    <fieldset className="border-ui-border-base flex flex-col gap-y-3 rounded-lg border p-4">
      <legend className="px-1">
        <Text weight="plus" size="small">
          {index + 1}. {text("title").en || t({ en: "New tile", bn: "নতুন টাইল" })}
        </Text>
      </legend>
      <div className="flex min-w-48 max-w-md flex-col gap-y-1">
        <Label htmlFor={`${id}-category`} size="small">
          {t({ en: "Category *", bn: "ক্যাটাগরি *" })}
        </Label>
        <Select
          size="small"
          disabled={!canEdit}
          value={tile.category || undefined}
          onValueChange={(v) => onChange({ ...tile, category: v })}
        >
          <Select.Trigger id={`${id}-category`}>
            <Select.Value placeholder={t({ en: "Choose a category", bn: "ক্যাটাগরি বাছুন" })} />
          </Select.Trigger>
          <Select.Content>
            {options.map((c) => (
              <Select.Item key={c.handle} value={c.handle}>
                {c.name} ({c.handle})
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {TEXTS.flatMap(([field, label, required]) =>
          (["en", "bn"] as const).map((lang) => (
            <div key={`${field}-${lang}`} className="flex flex-col gap-y-1">
              <Label htmlFor={`${id}-${field}-${lang}`} size="small">
                {t(label)} · {lang === "en" ? "English" : "বাংলা"}
                {required && lang === "en" ? " *" : ""}
              </Label>
              <Input
                id={`${id}-${field}-${lang}`}
                size="small"
                lang={lang}
                maxLength={80}
                disabled={!canEdit}
                value={text(field)[lang] ?? ""}
                onChange={(e) =>
                  onChange({ ...tile, [field]: { ...text(field), [lang]: e.target.value } })
                }
              />
            </div>
          )),
        )}
      </div>
      {canEdit && (
        <div className="flex justify-end gap-x-1">
          <Button
            size="small"
            variant="secondary"
            type="button"
            disabled={index === 0}
            onClick={() => onMove(index - 1)}
          >
            {t({ en: "Move up", bn: "উপরে" })}
          </Button>
          <Button
            size="small"
            variant="secondary"
            type="button"
            disabled={index === count - 1}
            onClick={() => onMove(index + 1)}
          >
            {t({ en: "Move down", bn: "নিচে" })}
          </Button>
          <Button size="small" variant="danger" type="button" onClick={onRemove}>
            {t({ en: "Remove", bn: "সরান" })}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

const ShopByNeedPage = () => {
  const { t } = useLang();
  const { can, isLoading } = usePermissions();
  const qc = useQueryClient();
  // As the menu (lib/rbac/menu.ts): the defaults this screen loads need content.view, so a role
  // with only settings.view would get a screen that cannot load (issue 853).
  const canView = can("content.view");
  const canEdit = can("content.publish") || can("settings.edit");
  const [draft, setDraft] = useState<ShopByNeed | null>(null);
  const stored = useQuery({
    queryKey: ["settings", "shop_by_need"],
    queryFn: () => apiGet<{ value: ShopByNeed | null }>("/admin/settings/shop_by_need"),
    enabled: canView,
  });
  const defaults = useQuery({
    queryKey: ["shop-by-need-defaults"],
    queryFn: () => apiGet<{ tiles: Tile[] }>("/admin/shop-by-need/defaults"),
    enabled: canView,
  });
  const categories = useQuery({
    queryKey: ["shop-by-need-categories"],
    queryFn: () =>
      apiGet<{ product_categories: { handle: string; name: string }[] }>(
        "/admin/product-categories",
        { fields: "handle,name", limit: 500 },
      ),
    enabled: canView,
  });
  const save = useMutation({
    mutationFn: (value: ShopByNeed) => apiPost("/admin/settings/shop_by_need", { value }),
    onSuccess: () => {
      toast.success(
        t({
          en: "Shop by need saved: on the shop within a minute.",
          bn: "Shop by need সেভ হয়েছে: এক মিনিটের মধ্যে শপে দেখাবে।",
        }),
      );
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ["settings", "shop_by_need"] });
    },
    // The server names the field it refused (an unknown category, a missing title …).
    onError: (e) => toast.error(t(errorText(e))),
  });

  if (isLoading) return null;
  if (!canView) return <NoAccess />;
  const value: ShopByNeed = draft ?? stored.data?.value ?? {};
  const own = value.tiles as Tile[] | undefined;
  const cleaned: ShopByNeed = own ? { tiles: own.map(clean) as NeedTileSetting[] } : {};
  const check = shopByNeedSchema.safeParse(cleaned);
  const list = [...(categories.data?.product_categories ?? [])].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const setTiles = (tiles: Tile[] | undefined) =>
    setDraft(tiles ? { tiles: tiles as NeedTileSetting[] } : {});

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Shop by need", bn: "প্রয়োজন অনুযায়ী কেনাকাটা" }}
        help={{
          en: `Change the home page's "Shop by need" tiles without a new release: up to ${NEED_TILES_MAX}, in this order. Each tile opens a category. A save shows on the shop within a minute.`,
          bn: `নতুন রিলিজ ছাড়াই হোম পেজের "Shop by need" টাইল বদলান: এই ক্রমে সর্বোচ্চ ${NEED_TILES_MAX}টি। প্রতিটি টাইল একটি ক্যাটাগরি খোলে। সেভ করলে এক মিনিটের মধ্যে শপে দেখায়।`,
        }}
      />
      {(stored.isError || defaults.isError || categories.isError) && (
        <div className="px-6 py-4">
          <Text size="small" className="text-ui-fg-error" role="alert">
            {t(errorText(stored.error ?? defaults.error ?? categories.error))}
          </Text>
        </div>
      )}
      <section
        className="flex flex-col gap-y-3 px-6 py-4"
        aria-label={t({ en: "Tiles", bn: "টাইল" })}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Help
            en="The tile's photo comes from its category (a product photo), so pick the category that shows what the tile is about."
            bn="টাইলের ছবি তার ক্যাটাগরি থেকে আসে (একটি পণ্যের ছবি), তাই টাইলের বিষয় বোঝায় এমন ক্যাটাগরি বাছুন।"
          />
          {canEdit &&
            (own ? (
              <Button
                size="small"
                variant="secondary"
                type="button"
                onClick={() => setTiles(undefined)}
              >
                {t({ en: "Reset to defaults", bn: "ডিফল্টে ফিরিয়ে নিন" })}
              </Button>
            ) : (
              <Button
                size="small"
                variant="secondary"
                type="button"
                disabled={!defaults.data}
                onClick={() => setTiles(structuredClone(defaults.data?.tiles ?? []))}
              >
                {t({ en: "Edit these tiles", bn: "এই টাইলগুলো এডিট করুন" })}
              </Button>
            ))}
        </div>
        {!own ? (
          <Text size="small" className="text-ui-fg-subtle">
            {t({
              en: "Now showing the shop's built-in tiles:",
              bn: "এখন শপের নির্ধারিত টাইল দেখাচ্ছে:",
            })}{" "}
            {(defaults.data?.tiles ?? []).map((n) => n.title.en).join(" · ") || "—"}
          </Text>
        ) : (
          <>
            {own.length === 0 && (
              <Text size="small" className="text-ui-fg-subtle">
                {t({
                  en: "No tiles: the Shop by need section is hidden on the home page.",
                  bn: "কোনো টাইল নেই: হোম পেজে Shop by need অংশটি দেখাবে না।",
                })}
              </Text>
            )}
            {own.map((tile, i) => (
              <TileCard
                key={i}
                index={i}
                tile={tile}
                count={own.length}
                canEdit={canEdit}
                categories={list}
                onChange={(next) => setTiles(own.map((o, j) => (j === i ? next : o)))}
                onMove={(to) => {
                  const next = [...own];
                  const [moved] = next.splice(i, 1);
                  next.splice(to, 0, moved!);
                  setTiles(next);
                }}
                onRemove={() => setTiles(own.filter((_, j) => j !== i))}
              />
            ))}
            {canEdit && own.length < NEED_TILES_MAX && (
              <Button
                size="small"
                variant="secondary"
                type="button"
                className="self-start"
                onClick={() => setTiles([...own, { category: "", title: { en: "" } }])}
              >
                {t({ en: "Add a tile", bn: "টাইল যোগ করুন" })}
              </Button>
            )}
          </>
        )}
      </section>
      {canEdit && (
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 px-6 py-4">
          {draft && !check.success && (
            <Text size="small" className="text-ui-fg-error" role="alert">
              {t({
                en: `Not saved yet: ${check.error.issues[0]?.path.join(".")}: ${check.error.issues[0]?.message}`,
                bn: `এখনো সেভ হয়নি: ${check.error.issues[0]?.path.join(".")}: ${check.error.issues[0]?.message}`,
              })}
            </Text>
          )}
          <Button
            size="small"
            variant="secondary"
            type="button"
            disabled={!draft || save.isPending}
            onClick={() => setDraft(null)}
          >
            {t({ en: "Cancel", bn: "বাতিল" })}
          </Button>
          <Button
            size="small"
            type="button"
            disabled={!draft || !check.success || save.isPending}
            onClick={() => check.success && save.mutate(check.data)}
          >
            {t({ en: "Save", bn: "সেভ করুন" })}
          </Button>
        </div>
      )}
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Shop by need", icon: SquaresPlusSolid });

export default ShopByNeedPage;
