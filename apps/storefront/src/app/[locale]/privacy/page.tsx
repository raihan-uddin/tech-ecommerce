import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /privacy and /bn/privacy: the client's Markdown page (#757), or the published CMS page (#530).
export const revalidate = 600;

const { generateMetadata, ContentRoutePage } = contentRoute("privacy");

export { generateMetadata };
export default ContentRoutePage;
