import { Button, Container, Heading, Input, Text } from "@medusajs/ui";
import type { ComponentProps, ReactNode } from "react";
import { useLang, type Lang, type Text as Pair } from "../lib/i18n";
import "./bangla.css";

/** Help text in the staff member's chosen language (English or বাংলা, one at a time). */
export function Help({ en, bn }: Pair) {
  const { lang } = useLang();
  return (
    <Text size="small" lang={lang} className="text-ui-fg-subtle">
      {lang === "bn" ? bn : en}
    </Text>
  );
}

/** EN / বাংলা switch. Every screen and widget of ours follows it; Medusa's own pages stay English. */
export function LangSwitch() {
  const { lang, setLang } = useLang();
  const options: { value: Lang; label: string }[] = [
    { value: "en", label: "EN" },
    { value: "bn", label: "বাংলা" },
  ];
  return (
    <div role="group" aria-label="Language / ভাষা" className="flex shrink-0 gap-x-1">
      {options.map((o) => (
        <Button
          key={o.value}
          size="small"
          variant={lang === o.value ? "secondary" : "transparent"}
          aria-pressed={lang === o.value}
          lang={o.value}
          onClick={() => setLang(o.value)}
        >
          {o.label}
        </Button>
      ))}
    </div>
  );
}

/**
 * Heading with help text. `langSwitch` adds the EN / বাংলা switch: one per Medusa page, so a
 * screen with several of our sections or widgets shows it once (#764). `level="h2"` is for a
 * section under the page's own heading.
 */
export function PageHeader({
  title,
  help,
  actions,
  langSwitch = true,
  level = "h1",
}: {
  title: Pair;
  help?: Pair;
  actions?: ReactNode;
  langSwitch?: boolean;
  level?: "h1" | "h2";
}) {
  const { t, lang } = useLang();
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-6 py-4">
      {/* The basis lets the buttons wrap below on a phone and stay beside the text on a desktop. */}
      <div className="flex flex-1 basis-48 flex-col gap-y-1">
        <Heading level={level} lang={lang}>
          {t(title)}
        </Heading>
        {help && <Help {...help} />}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {actions}
        {langSwitch && <LangSwitch />}
      </div>
    </div>
  );
}

/**
 * Search box named by its placeholder, or by its `<Label htmlFor>` when it has an `id`. Medusa UI
 * draws the magnifier as an unnamed `role="img"` (axe: role-img-alt, #738); it is decoration, so
 * it is hidden from screen readers.
 */
export function SearchInput(props: Omit<ComponentProps<typeof Input>, "type">) {
  return (
    <Input
      type="search"
      aria-label={props.id ? undefined : props.placeholder}
      {...props}
      ref={(el) => {
        el?.parentElement?.querySelector('[role="img"]')?.setAttribute("aria-hidden", "true");
      }}
    />
  );
}

/** Shown while the backend route for this screen is not deployed yet. */
export function ApiPending({ api }: { api: string }) {
  return (
    <div className="px-6 py-4">
      <Help
        en={`Not available yet: the server part (${api}) is still being built.`}
        bn={`এখনো চালু হয়নি: সার্ভারের অংশ (${api}) তৈরি হচ্ছে।`}
      />
    </div>
  );
}

/** Shown when the signed-in role cannot use this screen. The server refuses it anyway. */
export function NoAccess() {
  return (
    <Container className="flex items-start justify-between gap-x-4 px-6 py-4">
      <Help
        en="Your role cannot open this page. Ask the Owner if you need it."
        bn="আপনার রোলে এই পেজ খোলা যায় না। দরকার হলে মালিককে বলুন।"
      />
      <LangSwitch />
    </Container>
  );
}
