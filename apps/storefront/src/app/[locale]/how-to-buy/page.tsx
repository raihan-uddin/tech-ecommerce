import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /how-to-buy and /bn/how-to-buy: the client's Markdown page (#757).
const { generateMetadata, ContentRoutePage } = contentRoute("how-to-buy");

export { generateMetadata };
export default ContentRoutePage;
