import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Palette as PaletteIcon } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
  Label,
  Select,
  Switch,
  Text,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import figma from "@technova/tokens/figma/variables.json";
import { useEffect, useState, type ReactNode } from "react";
import { Help, NoAccess, PageHeader } from "../../../components/notices";
import { useLang, type Text as Pair } from "../../../lib/i18n";
import { usePermissions } from "../../../lib/permissions";
import { apiGet, apiPost, errorText } from "../../../lib/sdk";
import {
  CARD_STYLE_NAMES,
  FLAG_NAMES,
  HEADING_FONT_NAMES,
  RADIUS_NAMES,
  RADIUS_PX,
  swatches,
  themeAccess,
  type Palette,
  type Swatches,
  type ThemeOptions,
  type ThemeSettings,
} from "../../../lib/theme";

// Theme & Layout (issue 358): the shop's look, picked from curated presets only. Publishing saves
// the choices and the shop shows them at once; every publish is in the activity log.

const SWATCH_NAMES: { key: keyof Swatches; label: Pair }[] = [
  { key: "primary", label: { en: "Primary", bn: "প্রাইমারি" } },
  { key: "primaryDark", label: { en: "Header", bn: "হেডার" } },
  { key: "accent", label: { en: "Buy buttons", bn: "কেনার বাটন" } },
  { key: "highlight", label: { en: "Highlight", bn: "হাইলাইট" } },
];

function Section(props: { title: Pair; help: Pair; children: ReactNode }) {
  return (
    <Container className="divide-y p-0">
      <PageHeader title={props.title} help={props.help} langSwitch={false} level="h2" />
      <div className="flex flex-col gap-4 px-6 py-4">{props.children}</div>
    </Container>
  );
}

function PaletteCards(props: {
  palettes: Palette[];
  value: string;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const { t } = useLang();
  return (
    <fieldset disabled={props.disabled} className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <legend className="sr-only">{t({ en: "Colour palette", bn: "রঙের প্যালেট" })}</legend>
      {props.palettes.map((p) => {
        const colours = swatches(figma, p.figmaMode);
        return (
          <label
            key={p.id}
            className="border-ui-border-base has-[:checked]:border-ui-border-interactive has-[:focus-visible]:shadow-borders-focus flex cursor-pointer flex-col gap-2 rounded-lg border p-3"
          >
            <span className="flex items-center gap-2">
              <input
                type="radio"
                name="palette"
                value={p.id}
                checked={props.value === p.id}
                onChange={() => props.onChange(p.id)}
              />
              <Text size="small" weight="plus">
                {p.label}
              </Text>
            </span>
            {colours && (
              <span className="grid grid-cols-4 gap-1">
                {SWATCH_NAMES.map((s) => (
                  <span key={s.key} className="flex flex-col gap-1">
                    <span
                      aria-hidden
                      className="border-ui-border-base h-6 rounded border"
                      style={{ background: colours[s.key] }}
                    />
                    <Text size="xsmall" className="text-ui-fg-subtle">
                      {t(s.label)}
                    </Text>
                  </span>
                ))}
              </span>
            )}
          </label>
        );
      })}
    </fieldset>
  );
}

function Pick<V extends string>(props: {
  id: string;
  label: Pair;
  value: V;
  names: Record<V, Pair | string>;
  disabled: boolean;
  onChange: (v: V) => void;
}) {
  const { t } = useLang();
  const name = (n: Pair | string) => (typeof n === "string" ? n : t(n));
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={props.id}>{t(props.label)}</Label>
      <Select
        value={props.value}
        disabled={props.disabled}
        onValueChange={(v) => props.onChange(v as V)}
      >
        <Select.Trigger id={props.id}>
          <Select.Value />
        </Select.Trigger>
        <Select.Content>
          {(Object.keys(props.names) as V[]).map((key) => (
            <Select.Item key={key} value={key}>
              {name(props.names[key])}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
    </div>
  );
}

/** A product card drawn with the chosen palette, corner and card style. Decoration only. */
function Preview({ theme, palette }: { theme: ThemeSettings; palette: Palette | undefined }) {
  const { t } = useLang();
  const c = palette && swatches(figma, palette.figmaMode);
  if (!c) return null;
  const radius = RADIUS_PX[theme.radius];
  return (
    <div aria-hidden className="border-ui-border-base overflow-hidden rounded-lg border">
      <div className="px-3 py-2" style={{ background: c.primaryDark }}>
        <span className="block h-2 w-24 rounded" style={{ background: c.highlight }} />
      </div>
      <div className="bg-ui-bg-subtle p-3">
        <div
          className={`border-ui-border-base bg-ui-bg-base flex flex-col gap-2 border p-3 ${theme.card_style === "elevated" ? "shadow-elevation-card-rest" : ""}`}
          style={{ borderRadius: radius }}
        >
          <Text size="small" weight="plus">
            {t({ en: "Product name", bn: "প্রোডাক্টের নাম" })}
          </Text>
          <div className="flex gap-2">
            <span
              className="txt-compact-small rounded-md px-3 py-1"
              style={{ background: c.primary, color: c.onPrimary }}
            >
              {t({ en: "Add to cart", bn: "কার্টে যোগ করুন" })}
            </span>
            <span
              className="txt-compact-small rounded-md px-3 py-1"
              style={{ background: c.accent, color: c.onAccent }}
            >
              {t({ en: "Buy now", bn: "এখনই কিনুন" })}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const ThemePage = () => {
  const { t } = useLang();
  const prompt = usePrompt();
  const client = useQueryClient();
  const { me, isLoading } = usePermissions();
  const access = themeAccess(me);
  const options = useQuery({
    queryKey: ["theme", "options"],
    queryFn: () => apiGet<ThemeOptions>("/admin/theme/options"),
    enabled: access.view,
  });
  const saved = useQuery({
    queryKey: ["settings", "theme"],
    queryFn: () => apiGet<{ value: ThemeSettings | null }>("/admin/settings/theme"),
    enabled: access.view,
  });
  // Until the shop publishes its own, the screen shows the look the shop was built with.
  const current = saved.data && options.data ? (saved.data.value ?? options.data.defaults) : null;
  const [theme, setTheme] = useState<ThemeSettings | null>(null);
  useEffect(() => {
    if (current) setTheme(current);
  }, [JSON.stringify(current)]);

  const publish = useMutation({
    mutationFn: (value: ThemeSettings) =>
      apiPost<{ value: ThemeSettings }>("/admin/settings/theme", { value }),
    onSuccess: (res) => {
      client.setQueryData(["settings", "theme"], { value: res.value });
      toast.success(
        t({ en: "Published. The shop shows it now.", bn: "প্রকাশ হয়েছে। দোকানে এখনই দেখা যাচ্ছে।" }),
      );
    },
    onError: (err) => toast.error(t(errorText(err))),
  });

  if (isLoading) return null;
  if (!access.view) return <NoAccess />;
  const error = options.error ?? saved.error;
  if (!theme || !current || !options.data) {
    return (
      <Container className="divide-y p-0">
        <PageHeader title={{ en: "Theme & layout", bn: "থিম ও লেআউট" }} />
        {error && <Text className="text-ui-fg-error px-6 py-4">{t(errorText(error))}</Text>}
      </Container>
    );
  }

  const { palettes, defaults } = options.data;
  const dirty = !same(theme, current);
  const locked = !access.publish || publish.isPending;
  const set = (patch: Partial<ThemeSettings>) => setTheme({ ...theme, ...patch });
  const onPublish = async () => {
    const ok = await prompt({
      title: t({ en: "Publish to the live shop?", bn: "লাইভ দোকানে প্রকাশ করবেন?" }),
      description: t({
        en: "Every shopper sees the new look within a minute. The change is recorded in the activity log.",
        bn: "এক মিনিটের মধ্যে সব ক্রেতা নতুন চেহারা দেখবেন। পরিবর্তনটি অ্যাক্টিভিটি লগে থাকবে।",
      }),
      confirmText: t({ en: "Publish", bn: "প্রকাশ করুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
      variant: "confirmation",
    });
    if (ok) publish.mutate(theme);
  };

  return (
    <div className="flex flex-col gap-y-3">
      <Container className="divide-y p-0">
        <PageHeader
          title={{ en: "Theme & layout", bn: "থিম ও লেআউট" }}
          help={{
            en: "How the shop looks. Pick from the designs made for this shop; nothing changes until you publish.",
            bn: "দোকান দেখতে কেমন হবে। এই দোকানের জন্য তৈরি ডিজাইন থেকে বেছে নিন; প্রকাশ না করা পর্যন্ত কিছু বদলায় না।",
          }}
          actions={
            access.publish && (
              <>
                {dirty && (
                  <Badge size="2xsmall" color="orange" role="status">
                    {t({ en: "Not published", bn: "প্রকাশ হয়নি" })}
                  </Badge>
                )}
                <Button
                  variant="secondary"
                  size="small"
                  disabled={!dirty || publish.isPending}
                  onClick={() => setTheme(current)}
                >
                  {t({ en: "Undo changes", bn: "পরিবর্তন বাদ দিন" })}
                </Button>
                <Button
                  variant="secondary"
                  size="small"
                  disabled={same(theme, defaults) || publish.isPending}
                  onClick={() => setTheme(defaults)}
                >
                  {t({ en: "Back to the original look", bn: "আগের মূল চেহারায় ফিরুন" })}
                </Button>
                <Button
                  size="small"
                  disabled={!dirty}
                  isLoading={publish.isPending}
                  onClick={onPublish}
                >
                  {t({ en: "Publish", bn: "প্রকাশ করুন" })}
                </Button>
              </>
            )
          }
        />
        {!access.publish && (
          <div className="px-6 py-3">
            <Help
              en="You can look, but only the Owner can change and publish the theme."
              bn="আপনি দেখতে পারবেন, তবে থিম বদলানো ও প্রকাশ করা শুধু মালিকের কাজ।"
            />
          </div>
        )}
      </Container>

      <Section
        title={{ en: "Colours", bn: "রং" }}
        help={{
          en: "Designed palettes only. Every palette is checked for readable text (WCAG AA) before it can appear here.",
          bn: "শুধু ডিজাইন করা প্যালেট। লেখা সহজে পড়া যায় কি না (WCAG AA) পরীক্ষা করেই প্রতিটি প্যালেট এখানে আসে।",
        }}
      >
        <PaletteCards
          palettes={palettes}
          value={theme.palette}
          disabled={locked}
          onChange={(palette) => set({ palette })}
        />
        <Preview theme={theme} palette={palettes.find((p) => p.id === theme.palette)} />
      </Section>

      <Section
        title={{ en: "Cards and headings", bn: "কার্ড ও হেডিং" }}
        help={{
          en: "Product card corners and style, and the font of headings. Body text stays Inter; বাংলা and ৳ stay Hind Siliguri.",
          bn: "প্রোডাক্ট কার্ডের কোনা ও স্টাইল, আর হেডিংয়ের ফন্ট। সাধারণ লেখা Inter-এ থাকে; বাংলা ও ৳ Hind Siliguri-তে থাকে।",
        }}
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <Pick
            id="theme-radius"
            label={{ en: "Card corners", bn: "কার্ডের কোনা" }}
            value={theme.radius}
            names={RADIUS_NAMES}
            disabled={locked}
            onChange={(radius) => set({ radius })}
          />
          <Pick
            id="theme-card-style"
            label={{ en: "Card style", bn: "কার্ডের স্টাইল" }}
            value={theme.card_style}
            names={CARD_STYLE_NAMES}
            disabled={locked}
            onChange={(card_style) => set({ card_style })}
          />
          <Pick
            id="theme-heading-font"
            label={{ en: "Heading font", bn: "হেডিংয়ের ফন্ট" }}
            value={theme.heading_font}
            names={HEADING_FONT_NAMES}
            disabled={locked}
            onChange={(heading_font) => set({ heading_font })}
          />
        </div>
      </Section>

      <Section
        title={{ en: "Features", bn: "ফিচার" }}
        help={{
          en: "Switch parts of the shop on or off.",
          bn: "দোকানের কিছু অংশ চালু বা বন্ধ করুন।",
        }}
      >
        {(Object.keys(FLAG_NAMES) as (keyof ThemeSettings["flags"])[]).map((flag) => (
          <div key={flag} className="flex items-start gap-x-3">
            <Switch
              id={`flag-${flag}`}
              checked={theme.flags[flag]}
              disabled={locked}
              onCheckedChange={(on) => set({ flags: { ...theme.flags, [flag]: on } })}
            />
            <div className="flex flex-col">
              <Label htmlFor={`flag-${flag}`}>{t(FLAG_NAMES[flag].label)}</Label>
              <Help {...FLAG_NAMES[flag].help} />
            </div>
          </div>
        ))}
      </Section>
    </div>
  );
};

export const config = defineRouteConfig({ label: "Theme & layout", icon: PaletteIcon });

export default ThemePage;
