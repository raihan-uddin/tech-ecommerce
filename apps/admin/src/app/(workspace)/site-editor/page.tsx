import { ModulePage } from "../../../components/module-page.tsx";
import { siteEditorHref } from "../../../lib/nav.ts";

export const metadata = { title: "Site editor" };

export default function SiteEditorPage() {
  return (
    <ModulePage id="site-editor" site={siteEditorHref(process.env.TN_ADMIN_STORE_HOST ?? "")} />
  );
}
