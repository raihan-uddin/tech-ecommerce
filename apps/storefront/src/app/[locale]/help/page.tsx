import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /help and /bn/help: the client's Markdown page (#757).
const { generateMetadata, ContentRoutePage } = contentRoute("help");

export { generateMetadata };
export default ContentRoutePage;
