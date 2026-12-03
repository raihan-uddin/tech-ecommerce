import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /terms and /bn/terms: the client's Markdown page (#757).
const { generateMetadata, ContentRoutePage } = contentRoute("terms");

export { generateMetadata };
export default ContentRoutePage;
