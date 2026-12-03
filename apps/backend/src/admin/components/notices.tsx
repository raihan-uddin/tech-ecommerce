import { Container, Heading, Text } from "@medusajs/ui";
import type { ReactNode } from "react";

/** English text with its বাংলা line underneath (Medusa admin has no Bengali UI of its own). */
export function Help({ en, bn }: { en: string; bn: string }) {
  return (
    <div className="flex flex-col gap-y-0.5">
      <Text size="small" className="text-ui-fg-subtle">
        {en}
      </Text>
      <Text size="small" lang="bn" className="text-ui-fg-muted">
        {bn}
      </Text>
    </div>
  );
}

export function PageHeader({
  title,
  en,
  bn,
  actions,
}: {
  title: string;
  en: string;
  bn: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-x-4 px-6 py-4">
      <div className="flex flex-col gap-y-1">
        <Heading>{title}</Heading>
        <Help en={en} bn={bn} />
      </div>
      {actions}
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
    <Container className="px-6 py-4">
      <Help
        en="Your role cannot open this page. Ask the Owner if you need it."
        bn="আপনার ভূমিকায় এই পাতা খোলা যায় না। দরকার হলে মালিককে বলুন।"
      />
    </Container>
  );
}
