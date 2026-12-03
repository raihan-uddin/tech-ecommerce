import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /track-order and /bn/track-order: the client's Markdown page (#757).
const { generateMetadata, ContentRoutePage } = contentRoute("track-order");

export { generateMetadata };
export default ContentRoutePage;
