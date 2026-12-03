import { Button, Container, Heading, Text } from "@medusajs/ui";
import type { ReactNode } from "react";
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

/** Heading with help text. `langSwitch` adds the EN / বাংলা switch (page and widget headers). */
export function PageHeader({
  title,
  help,
  actions,
  langSwitch = true,
}: {
  title: Pair;
  help?: Pair;
  actions?: ReactNode;
  langSwitch?: boolean;
}) {
  const { t, lang } = useLang();
  return (
    <div className="flex items-start justify-between gap-x-4 px-6 py-4">
      <div className="flex flex-col gap-y-1">
        <Heading lang={lang}>{t(title)}</Heading>
        {help && <Help {...help} />}
      </div>
      <div className="flex items-center gap-x-2">
        {actions}
        {langSwitch && <LangSwitch />}
      </div>
    </div>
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
