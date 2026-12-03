import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /faq and /bn/faq: the client's Markdown page (#757).
const { generateMetadata, ContentRoutePage } = contentRoute("faq");

export { generateMetadata };
export default ContentRoutePage;
