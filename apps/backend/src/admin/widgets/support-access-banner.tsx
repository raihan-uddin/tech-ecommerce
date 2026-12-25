import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { Badge } from "@medusajs/ui";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { shortDate } from "../lib/dates";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";

/**
 * For our support only, on every page (issue 291): until when their access runs, and that what
 * they do is recorded. A notice, not the lock: the server refuses every request from the end time.
 * The top bar has no room for it on a phone or tablet: there it is a line of its own below the
 * page, which gets shorter, so it covers nothing.
 */
const SupportAccessBanner = () => {
  const { me } = usePermissions();
  const { lang, t } = useLang();
  const [below, setBelow] = useState<Element | null>(null);
  useEffect(() => setBelow(document.querySelector("main")?.parentElement ?? null), []);
  if (!me?.support_ends_at) return null;
  const until = shortDate(me.support_ends_at, lang);
  const text = t({
    en: `Support access until ${until}. Your changes are recorded.`,
    bn: `সাপোর্ট অ্যাক্সেস ${until} পর্যন্ত। আপনার পরিবর্তন লগে থাকছে।`,
  });
  return (
    <>
      <div role="status" lang={lang} className="max-lg:hidden">
        <Badge color="orange" size="small">
          {text}
        </Badge>
      </div>
      {below &&
        createPortal(
          <div role="status" lang={lang} className="shrink-0 p-2 lg:hidden">
            <Badge color="orange" size="small" className="h-auto w-full whitespace-normal">
              {text}
            </Badge>
          </div>,
          below,
        )}
    </>
  );
};

export const config = defineWidgetConfig({ zone: "topbar" });

export default SupportAccessBanner;
