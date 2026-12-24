import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { Badge } from "@medusajs/ui";
import { shortDate } from "../lib/dates";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";

/**
 * For our support only, on every page (issue 291): until when their access runs, and that what
 * they do is recorded. A notice, not the lock: the server refuses every request from the end time.
 */
const SupportAccessBanner = () => {
  const { me } = usePermissions();
  const { lang, t } = useLang();
  if (!me?.support_ends_at) return null;
  const until = shortDate(me.support_ends_at, lang);
  return (
    <div role="status" lang={lang}>
      <Badge color="orange" size="small">
        {t({
          en: `Support access until ${until}. Your changes are recorded.`,
          bn: `সাপোর্ট অ্যাক্সেস ${until} পর্যন্ত। আপনার পরিবর্তন লগে থাকছে।`,
        })}
      </Badge>
    </div>
  );
};

export const config = defineWidgetConfig({ zone: "topbar" });

export default SupportAccessBanner;
