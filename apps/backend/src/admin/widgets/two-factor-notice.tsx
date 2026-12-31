import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { Alert, Button } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { useLang } from "../lib/i18n";
import { myPermissions } from "../lib/permissions";
import { sdk } from "../lib/sdk";

async function signInAgain() {
  await sdk.auth.logout();
  window.location.assign("/app/login");
}

/**
 * On the profile, for someone whose role requires two-factor authentication and who still has to
 * set it up, or to sign in with a code (issue 289). The server lets them do nothing else.
 */
const TwoFactorNotice = () => {
  const { t } = useLang();
  // Asked again while something is left to do: Medusa's own set-up is on this same page.
  const { data: me } = useQuery({
    ...myPermissions,
    refetchInterval: ({ state }) => (state.data?.two_factor ? 3000 : false),
  });
  if (!me?.two_factor) return null;
  return (
    <Alert variant="warning" className="mb-3">
      {me.two_factor === "setup" ? (
        t({
          en: 'Your role requires two-factor authentication. Below, under "Two-factor authentication", press "Enable" and follow the steps with an authenticator app on your phone. Keep the recovery codes in a safe place, not on the same phone. Until then you cannot open other pages.',
          bn: 'আপনার রোলে টু-ফ্যাক্টর বাধ্যতামূলক। নিচে "Two-factor authentication" অংশে "Enable" চাপুন এবং ফোনের একটি অথেনটিকেটর অ্যাপ দিয়ে ধাপগুলো শেষ করুন। রিকভারি কোডগুলো নিরাপদ জায়গায় রাখুন, একই ফোনে নয়। তার আগে অন্য কোনো পেজ খোলা যাবে না।',
        })
      ) : (
        <div className="flex flex-col items-start gap-y-2">
          {t({
            en: "Two-factor authentication is set up. Sign in once more with a code to go on.",
            bn: "টু-ফ্যাক্টর সেটআপ হয়েছে। কাজ চালিয়ে যেতে কোড দিয়ে আরেকবার লগইন করুন।",
          })}
          <Button size="small" variant="secondary" onClick={() => void signInAgain()}>
            {t({ en: "Sign in again", bn: "আবার লগইন করুন" })}
          </Button>
        </div>
      )}
    </Alert>
  );
};

export const config = defineWidgetConfig({ zone: "profile.details.before" });

export default TwoFactorNotice;
