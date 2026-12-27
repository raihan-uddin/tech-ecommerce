import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Palette as PaletteIcon } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
  Input,
  Label,
  Switch,
  Text,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import figma from "@technova/tokens/figma/variables.json";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Help, NoAccess, PageHeader } from "../../../components/notices";
import { shortDate } from "../../../lib/dates";
import { useLang, type Text as Pair } from "../../../lib/i18n";
import { usePermissions } from "../../../lib/permissions";
import { fileToBase64 } from "../../../lib/media";
import { apiDelete, apiGet, apiPost, errorText } from "../../../lib/sdk";
import {
  BANGLA_SITE_WARNING,
  banglaSiteChanges,
  FLAG_NAMES,
  withDefaultOnFlags,
  HERO_NAMES,
  LAYOUT_CHOICES,
  LAYOUT_KEYS,
  LIVE_BEFORE_VERSIONS_NOTE,
  liveVersion,
  LOGO_ACCEPT,
  LOGO_NAMES,
  LOGO_SLOTS,
  MAX_LOGO_BYTES,
  MAX_NOTE_LENGTH,
  sameTheme,
  shownFlags,
  swatches,
  themeAccess,
  type LogoSlot,
  type Palette,
  type Swatches,
  type ThemeDraft,
  type ThemeOptions,
  type StoredTheme,
  type ThemeSettings,
  type ThemeVersion,
} from "../../../lib/theme";

// Theme & Layout (issues 358, 354, 357): the shop's look, picked from curated presets only, and
// its logos. Staff with theme.edit save a draft (the shop does not change); theme.edit +
// theme.publish publish it with a version note. The last 20 versions are kept and any can be
// published again (roll back). "Preview draft" opens the shop with the saved draft for this
// browser only. Every draft save, discard, publish, roll back, preview and logo upload is in the
// activity log.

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

type ThemeLogo = NonNullable<NonNullable<ThemeSettings["logos"]>[LogoSlot]>;

/**
 * One logo slot (Figma A08 144:1531): the logo on the background it is made for, Upload and
 * Remove. An upload goes to the media library at once; the shop changes only when a draft with it
 * is published.
 */
function LogoSlotCard(props: {
  slot: LogoSlot;
  value: ThemeLogo | undefined;
  darkBackground: string | undefined;
  disabled: boolean;
  onChange: (logo: ThemeLogo | undefined) => void;
}) {
  const { t } = useLang();
  const name = LOGO_NAMES[props.slot];
  const upload = useMutation({
    mutationFn: async (file: File) =>
      apiPost<ThemeLogo>("/admin/theme/logo", {
        filename: file.name,
        content: await fileToBase64(file),
        // The server checks each slot's own rules (the square mark: square, at least 512 px).
        slot: props.slot,
      }),
    onSuccess: (logo) => props.onChange(logo),
    onError: (e) => toast.error(t(errorText(e))),
  });
  const id = `logo-${props.slot}`;
  return (
    <div className="border-ui-border-base flex flex-col gap-2 rounded-lg border p-3">
      <div
        className={
          name.dark
            ? "flex h-16 items-center justify-center rounded-md px-3"
            : "bg-ui-bg-subtle flex h-16 items-center justify-center rounded-md px-3"
        }
        style={name.dark ? { background: props.darkBackground } : undefined}
      >
        {props.value ? (
          <img src={props.value.url} alt="" className="max-h-12 w-auto max-w-full object-contain" />
        ) : (
          <Text
            size="xsmall"
            className={name.dark ? "text-ui-fg-on-inverted" : "text-ui-fg-subtle"}
          >
            {t(
              props.slot === "mark"
                ? { en: "Built-in icon", bn: "আগের আইকন" }
                : { en: "Built-in logo", bn: "আগের লোগো" },
            )}
          </Text>
        )}
      </div>
      <Label htmlFor={id} size="small" weight="plus">
        {t(name.label)}
      </Label>
      <Help {...name.help} />
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={id}
          type="file"
          accept={LOGO_ACCEPT}
          disabled={props.disabled || upload.isPending}
          className="text-ui-fg-subtle w-full text-xs"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            if (file.size > MAX_LOGO_BYTES) {
              toast.error(t({ en: "The logo is larger than 2 MB", bn: "লোগোটি 2 MB-এর বড়" }));
              return;
            }
            upload.mutate(file);
          }}
        />
        {props.value && !props.disabled && (
          <Button
            size="small"
            variant="transparent"
            type="button"
            onClick={() => props.onChange(undefined)}
          >
            {t(
              props.slot === "mark"
                ? { en: "Use the built-in icon", bn: "আগের আইকন ব্যবহার করুন" }
                : { en: "Use the built-in logo", bn: "আগের লোগো ব্যবহার করুন" },
            )}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * A product card drawn with the chosen palette, under a header bar with the uploaded square mark
 * and dark-background logo (issue 1423; a bar stands in for the built-in logo). Decoration only.
 */
function Preview({
  palette,
  logos,
}: {
  palette: Palette | undefined;
  logos: ThemeSettings["logos"];
}) {
  const { t } = useLang();
  const c = palette && swatches(figma, palette.figmaMode);
  if (!c) return null;
  return (
    <div aria-hidden className="border-ui-border-base overflow-hidden rounded-lg border">
      <div className="flex items-center gap-2 px-3 py-2" style={{ background: c.primaryDark }}>
        {logos?.mark && (
          <img
            src={logos.mark.url}
            alt=""
            data-testid="preview-mark"
            className="h-6 w-6 rounded object-contain"
          />
        )}
        {logos?.dark ? (
          <img
            src={logos.dark.url}
            alt=""
            data-testid="preview-logo"
            className="h-6 w-auto max-w-[12rem] object-contain"
          />
        ) : (
          <span className="block h-2 w-24 rounded" style={{ background: c.highlight }} />
        )}
      </div>
      <div className="bg-ui-bg-subtle p-3">
        <div className="border-ui-border-base bg-ui-bg-base shadow-elevation-card-rest flex flex-col gap-2 rounded-xl border p-3">
          <Text size="small" weight="plus">
            {t({ en: "Product name", bn: "পণ্যের নাম" })}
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

/** Saved versions, newest first, with the live one marked and Roll back on the others. */
function Versions(props: {
  versions: ThemeVersion[];
  live: number | null;
  canRollback: boolean;
  busy: boolean;
  onRollback: (v: ThemeVersion) => void;
}) {
  const { t, lang } = useLang();
  if (!props.versions.length) {
    return (
      <Help
        en="No versions yet. Each publish from this screen is kept here (the last 20)."
        bn="এখনো কোনো সংস্করণ নেই। এই স্ক্রিন থেকে প্রতিটি প্রকাশ এখানে থাকবে (শেষ 20টি)।"
      />
    );
  }
  return (
    <ul className="divide-y">
      {props.versions.map((v) => (
        <li key={v.version} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="flex flex-wrap items-center gap-2">
              <Text size="small" weight="plus">
                v{v.version}
              </Text>
              {props.live === v.version && (
                <Badge size="2xsmall" color="green">
                  {t({ en: "Live", bn: "লাইভ" })}
                </Badge>
              )}
              <Text size="small" className="break-words">
                {typeof v.rollback_of === "number"
                  ? t({
                      en: `Rollback to v${v.rollback_of}`,
                      bn: `v${v.rollback_of}-এ ফেরানো`,
                    })
                  : v.note === LIVE_BEFORE_VERSIONS_NOTE && v.by === null
                    ? t({ en: "Live before versions", bn: "সংস্করণ চালুর আগের লাইভ চেহারা" })
                    : v.note || t({ en: "Saved without a note", bn: "নোট ছাড়া সংরক্ষিত" })}
              </Text>
            </span>
            <Text size="xsmall" className="text-ui-fg-subtle">
              {shortDate(v.at, lang)}
              {v.by_email ? ` · ${v.by_email}` : ""}
            </Text>
          </div>
          {props.canRollback && props.live !== v.version && (
            <Button
              variant="secondary"
              size="small"
              disabled={props.busy}
              onClick={() => props.onRollback(v)}
            >
              {t({ en: `Roll back to v${v.version}`, bn: `v${v.version}-এ ফিরে যান` })}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

const ThemePage = () => {
  const { t, lang } = useLang();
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
  const draftQ = useQuery({
    queryKey: ["theme", "draft"],
    queryFn: () => apiGet<{ draft: ThemeDraft | null }>("/admin/theme/draft"),
    enabled: access.view,
  });
  const versionsQ = useQuery({
    queryKey: ["theme", "versions"],
    queryFn: () => apiGet<{ versions: ThemeVersion[] }>("/admin/theme/versions"),
    enabled: access.view,
  });
  // Until the shop publishes its own, the screen shows the look the shop was built with. A theme
  // published before the hero switch has no `hero`: the shop shows hero A. A switch it has no
  // value for shows its default too (wishlist and compare: on, issues 1426, 1427).
  const defaults = options.data?.defaults;
  // A flag added after the theme was saved reads as the shop has it today (default-on flags).
  const live =
    saved.data && defaults ? withDefaultOnFlags({ ...defaults, ...saved.data.value }) : null;
  const draft = draftQ.data?.draft ?? null;
  const draftTheme = draft && defaults ? withDefaultOnFlags({ ...defaults, ...draft.value }) : null;
  // The form starts from the saved draft, or the live look when there is none.
  const base = draftQ.data ? (draftTheme ?? live) : null;
  const [theme, setTheme] = useState<ThemeSettings | null>(null);
  const [note, setNote] = useState("");
  // A reload (window focus, another tab's save) moves the form to the new draft or live look only
  // when it holds no unsaved edits; unsaved edits are never wiped.
  const shownBase = useRef<ThemeSettings | null>(null);
  useEffect(() => {
    if (!base) return;
    if (!theme || sameTheme(theme, shownBase.current)) setTheme(base);
    shownBase.current = base;
  }, [JSON.stringify(base)]);

  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["settings", "theme"] });
    void client.invalidateQueries({ queryKey: ["theme", "draft"] });
    void client.invalidateQueries({ queryKey: ["theme", "versions"] });
  };
  const onError = (err: unknown) => toast.error(t(errorText(err)));

  const saveDraft = useMutation({
    mutationFn: (value: ThemeSettings) =>
      apiPost<{ draft: ThemeDraft }>("/admin/theme/draft", { value }),
    onSuccess: (res) => {
      client.setQueryData(["theme", "draft"], { draft: res.draft });
      toast.success(
        t({
          en: "Draft saved. The shop has not changed.",
          bn: "খসড়া সংরক্ষিত। দোকানে কিছু বদলায়নি।",
        }),
      );
    },
    onError,
  });
  const discard = useMutation({
    mutationFn: () => apiDelete<{ draft: null }>("/admin/theme/draft"),
    onSuccess: () => {
      client.setQueryData(["theme", "draft"], { draft: null });
      if (live) setTheme(live);
      toast.success(t({ en: "Draft discarded", bn: "খসড়া বাদ দেওয়া হয়েছে" }));
    },
    onError,
  });
  const publish = useMutation({
    mutationFn: (body: { value: ThemeSettings; note: string; draft_updated_at?: string }) =>
      apiPost<{
        value: ThemeSettings;
        version: number;
        draft_cleared: boolean;
        draft_kept: boolean;
      }>("/admin/theme/publish", body),
    onSuccess: (res, body) => {
      setNote("");
      refresh();
      if (body.draft_updated_at && !res.draft_cleared) {
        toast.info(
          t(
            res.draft_kept
              ? {
                  en: "Someone saved a newer draft meanwhile; it was kept.",
                  bn: "এর মধ্যে কেউ নতুন খসড়া সংরক্ষণ করেছেন; সেটি রাখা হয়েছে।",
                }
              : {
                  en: "The draft was discarded meanwhile; no draft is left.",
                  bn: "এর মধ্যে খসড়াটি বাদ দেওয়া হয়েছে; কোনো খসড়া আর নেই।",
                },
          ),
        );
      }
      toast.success(
        t({
          en: `Published as v${res.version}. The shop shows it now.`,
          bn: `v${res.version} হিসেবে প্রকাশ হয়েছে। দোকানে এখনই দেখা যাচ্ছে।`,
        }),
      );
    },
    onError,
  });
  const rollback = useMutation({
    mutationFn: (version: number) =>
      apiPost<{ value: ThemeSettings; version: number }>(`/admin/theme/rollback/${version}`, {}),
    onSuccess: (res) => {
      refresh();
      toast.success(
        t({
          en: `Rolled back. Live now as v${res.version}.`,
          bn: `আগের সংস্করণে ফেরানো হয়েছে। এখন v${res.version} লাইভ।`,
        }),
      );
    },
    onError,
  });

  const preview = useMutation({
    // The tab is opened on the click itself (a later window.open is blocked as a pop-up) and sent
    // to the shop once the link is ready; it cannot reach back to the admin (opener cleared).
    mutationFn: async (tab: Window | null) => {
      const res = await apiPost<{ url: string; expires_at: string }>("/admin/theme/preview", {});
      return { ...res, tab };
    },
    onSuccess: ({ url, tab }) => {
      if (tab) tab.location.href = url;
      else window.open(url, "_blank", "noopener");
    },
    onError: (err, tab) => {
      tab?.close();
      onError(err);
    },
  });

  if (isLoading) return null;
  if (!access.view) return <NoAccess />;
  const error = options.error ?? saved.error ?? draftQ.error ?? versionsQ.error;
  if (!theme || !live || !base || !defaults || !options.data) {
    return (
      <Container className="divide-y p-0">
        <PageHeader title={{ en: "Theme & layout", bn: "থিম ও লেআউট" }} />
        {error && <Text className="text-ui-fg-error px-6 py-4">{t(errorText(error))}</Text>}
      </Container>
    );
  }

  const { palettes } = options.data;
  const versions = versionsQ.data?.versions ?? [];
  const busy = saveDraft.isPending || discard.isPending || publish.isPending || rollback.isPending;
  const unsaved = !sameTheme(theme, base);
  const draftDiffers = !!draftTheme && !sameTheme(draftTheme, live);
  const differsFromLive = !sameTheme(theme, live);
  const locked = !access.edit || busy;
  const set = (patch: Partial<ThemeSettings>) => setTheme({ ...theme, ...patch });

  const onDiscard = async () => {
    const ok = await prompt({
      title: t({ en: "Discard the draft?", bn: "খসড়া বাদ দেবেন?" }),
      description: t({
        en: "The saved draft is deleted and the screen shows the live look again. The shop does not change.",
        bn: "সংরক্ষিত খসড়া মুছে যাবে এবং স্ক্রিনে আবার লাইভ চেহারা দেখাবে। দোকানে কিছু বদলাবে না।",
      }),
      confirmText: t({ en: "Discard", bn: "বাদ দিন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) discard.mutate();
  };
  // The Bangla site switch is a long-term decision (issue 1435): its warning joins the dialog.
  const withBanglaWarning = (text: string, next: StoredTheme, current: StoredTheme) =>
    banglaSiteChanges(next, current) ? `${text} ${t(BANGLA_SITE_WARNING)}` : text;
  const onSaveDraft = async () => {
    if (banglaSiteChanges(theme, base)) {
      const ok = await prompt({
        title: t(
          theme.flags.bangla_site
            ? { en: "Turn the Bangla site on?", bn: "বাংলা সাইট চালু করবেন?" }
            : { en: "Turn the Bangla site off?", bn: "বাংলা সাইট বন্ধ করবেন?" },
        ),
        description: t(BANGLA_SITE_WARNING),
        confirmText: t({ en: "Save draft", bn: "খসড়া সংরক্ষণ" }),
        cancelText: t({ en: "Cancel", bn: "বাতিল" }),
      });
      if (!ok) return;
    }
    saveDraft.mutate(theme);
  };
  const onPublish = async () => {
    const ok = await prompt({
      title: t({ en: "Publish to the live shop?", bn: "লাইভ দোকানে প্রকাশ করবেন?" }),
      description: withBanglaWarning(
        t({
          en: "Every shopper sees the new look within a minute. It is kept as a new version you can roll back to, and recorded in the activity log.",
          bn: "এক মিনিটের মধ্যে সব গ্রাহক নতুন চেহারা দেখবেন। এটি নতুন সংস্করণ হিসেবে থাকবে, যাতে পরে ফিরে যাওয়া যায়, এবং অ্যাক্টিভিটি লগে থাকবে।",
        }),
        theme,
        live,
      ),
      confirmText: t({ en: "Publish", bn: "প্রকাশ করুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
      variant: "confirmation",
    });
    if (ok) {
      publish.mutate({ value: theme, note: note.trim(), draft_updated_at: draft?.updated_at });
    }
  };
  const onRollback = async (v: ThemeVersion) => {
    const ok = await prompt({
      title: t({ en: `Roll back to v${v.version}?`, bn: `v${v.version}-এ ফিরে যাবেন?` }),
      description: withBanglaWarning(
        t({
          en: "That look is published again as a new version and every shopper sees it within a minute. A saved draft is kept.",
          bn: "ওই চেহারা নতুন সংস্করণ হিসেবে আবার প্রকাশ হবে এবং এক মিনিটের মধ্যে সব গ্রাহক দেখবেন। সংরক্ষিত খসড়া থেকে যাবে।",
        }),
        v.value,
        live,
      ),
      confirmText: t({ en: "Roll back", bn: "ফিরে যান" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
      variant: "confirmation",
    });
    if (ok) rollback.mutate(v.version);
  };

  return (
    <div className="flex flex-col gap-y-3">
      <Container className="divide-y p-0">
        <PageHeader
          title={{ en: "Theme & layout", bn: "থিম ও লেআউট" }}
          help={{
            en: "How the shop looks. Pick from the designs made for this shop and save a draft; nothing changes for shoppers until it is published.",
            bn: "দোকান দেখতে কেমন হবে। এই দোকানের জন্য তৈরি ডিজাইন থেকে বেছে খসড়া সংরক্ষণ করুন; প্রকাশ না করা পর্যন্ত গ্রাহকদের জন্য কিছু বদলায় না।",
          }}
        />
        <div className="flex flex-col gap-3 px-6 py-3" role="status">
          <span className="flex flex-wrap items-center gap-2">
            {draftDiffers ? (
              <Badge size="2xsmall" color="orange">
                {t({ en: "Draft differs from live", bn: "খসড়া লাইভ থেকে আলাদা" })}
              </Badge>
            ) : (
              draft && (
                <Badge size="2xsmall" color="grey">
                  {t({ en: "Draft matches live", bn: "খসড়া লাইভের মতোই" })}
                </Badge>
              )
            )}
            {unsaved && (
              <Badge size="2xsmall" color="blue">
                {t({ en: "Unsaved changes", bn: "সংরক্ষণ হয়নি" })}
              </Badge>
            )}
            {draft && (
              <Text size="xsmall" className="text-ui-fg-subtle">
                {t({ en: "Draft saved", bn: "খসড়া সংরক্ষিত" })} {shortDate(draft.updated_at, lang)}
                {draft.updated_by_email ? ` · ${draft.updated_by_email}` : ""}
              </Text>
            )}
            <span className="flex-1" />
            <Button
              variant="secondary"
              size="small"
              disabled={!draft || preview.isPending}
              isLoading={preview.isPending}
              onClick={() => {
                const tab = window.open("", "_blank");
                if (tab) tab.opener = null;
                preview.mutate(tab);
              }}
            >
              {t({ en: "Preview draft", bn: "খসড়ার প্রিভিউ" })}
            </Button>
          </span>
          <Help
            en={
              !draft
                ? "Save a draft to preview it on the shop."
                : unsaved
                  ? "Preview shows the saved draft. Save your changes first to see them."
                  : "Opens the shop with the saved draft, for you only, for 30 minutes. Shoppers keep seeing the live look."
            }
            bn={
              !draft
                ? "দোকানে প্রিভিউ দেখতে আগে খসড়া সংরক্ষণ করুন।"
                : unsaved
                  ? "প্রিভিউতে সংরক্ষিত খসড়া দেখায়। পরিবর্তন দেখতে আগে সংরক্ষণ করুন।"
                  : "সংরক্ষিত খসড়াসহ দোকান খোলে, শুধু আপনার জন্য, 30 মিনিট। গ্রাহকেরা লাইভ চেহারাই দেখেন।"
            }
          />
          {access.edit && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="secondary"
                size="small"
                disabled={!unsaved || busy}
                onClick={() => setTheme(base)}
              >
                {t({ en: "Undo changes", bn: "পরিবর্তন বাদ দিন" })}
              </Button>
              <Button
                variant="secondary"
                size="small"
                disabled={sameTheme(theme, defaults) || busy}
                onClick={() => setTheme(defaults)}
              >
                {t({ en: "Back to the original look", bn: "আগের মূল চেহারায় ফিরুন" })}
              </Button>
              {draft && (
                <Button variant="danger" size="small" disabled={busy} onClick={onDiscard}>
                  {t({ en: "Discard draft", bn: "খসড়া বাদ দিন" })}
                </Button>
              )}
              <Button
                variant="secondary"
                size="small"
                disabled={!unsaved || busy}
                isLoading={saveDraft.isPending}
                onClick={onSaveDraft}
              >
                {t({ en: "Save draft", bn: "খসড়া সংরক্ষণ" })}
              </Button>
            </div>
          )}
          {access.publish && (
            <div className="flex flex-wrap items-end justify-end gap-2">
              <div className="flex min-w-0 flex-1 flex-col gap-1 sm:max-w-sm">
                <Label htmlFor="theme-note" size="small">
                  {t({ en: "Version note", bn: "সংস্করণের নোট" })}
                </Label>
                <Input
                  id="theme-note"
                  size="small"
                  value={note}
                  maxLength={MAX_NOTE_LENGTH}
                  placeholder={t({ en: "e.g. Eid colours", bn: "যেমন: ঈদের রং" })}
                  disabled={busy}
                  aria-describedby="theme-note-hint"
                  onChange={(e) => setNote(e.target.value)}
                />
                <Text id="theme-note-hint" size="xsmall" className="text-ui-fg-subtle">
                  {t({
                    en: "Needed to publish: a few words on what changed.",
                    bn: "প্রকাশ করতে এটি লাগবে: কী বদলেছে তা অল্প কথায় লিখুন।",
                  })}
                </Text>
              </div>
              <Button
                size="small"
                disabled={!differsFromLive || !note.trim() || busy}
                isLoading={publish.isPending}
                onClick={onPublish}
              >
                {t({ en: "Publish", bn: "প্রকাশ করুন" })}
              </Button>
            </div>
          )}
          {access.edit && !access.publish && (
            <Help
              en="You can save a draft. The Owner publishes it to the shop."
              bn="আপনি খসড়া সংরক্ষণ করতে পারবেন। মালিক সেটি দোকানে প্রকাশ করবেন।"
            />
          )}
          {!access.edit && (
            <Help
              en="You can look, but only the Owner can change and publish the theme."
              bn="আপনি দেখতে পারবেন, তবে থিম বদলানো ও প্রকাশ করা শুধু মালিকের কাজ।"
            />
          )}
        </div>
      </Container>

      <Section
        title={{ en: "Logos", bn: "লোগো" }}
        help={{
          en: "Upload once, used on every page. PNG, WebP or JPEG up to 2 MB, wide logos about 200 x 48 or larger, the square mark at least 512 x 512. Empty = the logo the shop was built with.",
          bn: "একবার আপলোড করুন, সব পেজে ব্যবহার হবে। PNG, WebP বা JPEG, সর্বোচ্চ 2 MB; চওড়া লোগো প্রায় 200 x 48 বা বড়, বর্গাকার মার্ক কমপক্ষে 512 x 512। খালি = দোকানের আগের লোগো।",
        }}
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {LOGO_SLOTS.map((slot) => (
            <LogoSlotCard
              key={slot}
              slot={slot}
              value={theme.logos?.[slot]}
              darkBackground={
                swatches(figma, palettes.find((p) => p.id === theme.palette)?.figmaMode ?? "")
                  ?.primaryDark
              }
              disabled={locked}
              onChange={(logo) => {
                const logos = { ...theme.logos };
                if (logo) logos[slot] = logo;
                else delete logos[slot];
                set({ logos: Object.keys(logos).length ? logos : undefined });
              }}
            />
          ))}
          <div className="border-ui-border-base flex flex-col gap-2 rounded-lg border border-dashed p-3">
            <Text size="small" weight="plus">
              {t({ en: "Social share (OG)", bn: "সোশ্যাল শেয়ার (OG)" })}
            </Text>
            <Help
              en="1200 x 630, made automatically: the dark header logo on the palette's header colour. Updated within a few minutes of a publish."
              bn="1200 x 630, নিজে থেকে তৈরি: প্যালেটের হেডারের রঙে ডার্ক হেডার লোগো। প্রকাশের কয়েক মিনিটের মধ্যে আপডেট হয়।"
            />
          </div>
        </div>
      </Section>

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
        <Preview palette={palettes.find((p) => p.id === theme.palette)} logos={theme.logos} />
      </Section>

      <Section
        title={{ en: "Home page hero", bn: "হোম পেজের হিরো" }}
        help={{
          en: "The large block at the top of the home page. It shows your own offers, photos and service highlights in each version.",
          bn: "হোম পেজের উপরের বড় অংশ। প্রতিটি সংস্করণে আপনার নিজের অফার, ছবি ও সার্ভিসের তথ্য দেখায়।",
        }}
      >
        <fieldset disabled={locked} className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <legend className="sr-only">{t({ en: "Home page hero", bn: "হোম পেজের হিরো" })}</legend>
          {(Object.keys(HERO_NAMES) as ThemeSettings["hero"][]).map((hero) => (
            <label
              key={hero}
              className="border-ui-border-base has-[:checked]:border-ui-border-interactive has-[:focus-visible]:shadow-borders-focus flex cursor-pointer flex-col gap-1 rounded-lg border p-3"
            >
              <span className="flex items-center gap-2">
                <input
                  type="radio"
                  name="hero"
                  value={hero}
                  checked={theme.hero === hero}
                  onChange={() => set({ hero })}
                />
                <Text size="small" weight="plus">
                  {t(HERO_NAMES[hero].label)}
                </Text>
              </span>
              <Help {...HERO_NAMES[hero].help} />
            </label>
          ))}
        </fieldset>
      </Section>

      {LAYOUT_KEYS.map((key) => {
        const choice = LAYOUT_CHOICES[key];
        const options = Object.entries(choice.options) as [string, { label: Pair; help: Pair }][];
        return (
          <Section key={key} title={choice.title} help={choice.help}>
            <fieldset disabled={locked} className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <legend className="sr-only">{t(choice.title)}</legend>
              {options.map(([value, option]) => (
                <label
                  key={value}
                  className="border-ui-border-base has-[:checked]:border-ui-border-interactive has-[:focus-visible]:shadow-borders-focus flex cursor-pointer flex-col gap-1 rounded-lg border p-3"
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={key}
                      value={value}
                      checked={(theme[key] ?? choice.default) === value}
                      onChange={() => set({ [key]: value } as Partial<ThemeSettings>)}
                    />
                    <Text size="small" weight="plus">
                      {t(option.label)}
                    </Text>
                  </span>
                  <Help {...option.help} />
                </label>
              ))}
            </fieldset>
          </Section>
        );
      })}

      <Section
        title={{ en: "Features", bn: "ফিচার" }}
        help={{
          en: "Switch parts of the shop on or off.",
          bn: "দোকানের কিছু অংশ চালু বা বন্ধ করুন।",
        }}
      >
        {shownFlags(defaults).map((flag) => (
          <div key={flag} className="flex items-start gap-x-3">
            <Switch
              className="shrink-0"
              id={`flag-${flag}`}
              checked={!!theme.flags[flag]}
              disabled={locked}
              onCheckedChange={(on) => set({ flags: { ...theme.flags, [flag]: on } })}
            />
            <div className="flex flex-col">
              <Label htmlFor={`flag-${flag}`}>{t(FLAG_NAMES[flag].label)}</Label>
              <Help {...FLAG_NAMES[flag].help} />
              {flag === "bangla_site" && (
                <Text size="small" className="text-ui-fg-error" data-testid="bangla-site-warning">
                  {t(BANGLA_SITE_WARNING)}
                </Text>
              )}
            </div>
          </div>
        ))}
      </Section>

      <Section
        title={{ en: "Versions", bn: "সংস্করণ" }}
        help={{
          en: "Every publish, newest first. Rolling back publishes that look again as a new version.",
          bn: "প্রতিটি প্রকাশ, নতুনটি আগে। আগের সংস্করণে ফিরলে সেই চেহারা নতুন সংস্করণ হিসেবে আবার প্রকাশ হয়।",
        }}
      >
        <Versions
          versions={versions}
          live={liveVersion(versions, live)}
          canRollback={access.publish}
          busy={busy}
          onRollback={onRollback}
        />
      </Section>
    </div>
  );
};

export const config = defineRouteConfig({ label: "Theme & layout", icon: PaletteIcon });

export default ThemePage;
