import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /privacy and /bn/privacy: the client's Markdown page (#757).
const { generateMetadata, ContentRoutePage } = contentRoute("privacy");

export { generateMetadata };
export default ContentRoutePage;
