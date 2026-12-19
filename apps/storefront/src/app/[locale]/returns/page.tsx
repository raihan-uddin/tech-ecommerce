import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /returns and /bn/returns (issue 530). Drafts stay off the site; no CMS page uses the Markdown file.
export const revalidate = 600;

const { generateMetadata, ContentRoutePage } = contentRoute("returns");

export { generateMetadata };
export default ContentRoutePage;
