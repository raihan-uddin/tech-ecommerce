import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /delivery and /bn/delivery: the client's Markdown page (#757), or the published CMS page (#530).
export const revalidate = 600;

const { generateMetadata, ContentRoutePage } = contentRoute("delivery");

export { generateMetadata };
export default ContentRoutePage;
