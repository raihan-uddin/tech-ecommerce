import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /contact and /bn/contact: the client's Markdown page (#757).
const { generateMetadata, ContentRoutePage } = contentRoute("contact");

export { generateMetadata };
export default ContentRoutePage;
