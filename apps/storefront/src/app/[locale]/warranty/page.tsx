import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /warranty and /bn/warranty: the client's Markdown page (#757).
const { generateMetadata, ContentRoutePage } = contentRoute("warranty");

export { generateMetadata };
export default ContentRoutePage;
