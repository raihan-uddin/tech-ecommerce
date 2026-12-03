import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /about and /bn/about: the client's Markdown page (#757).
const { generateMetadata, ContentRoutePage } = contentRoute("about");

export { generateMetadata };
export default ContentRoutePage;
