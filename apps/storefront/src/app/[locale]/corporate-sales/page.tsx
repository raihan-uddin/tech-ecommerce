import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /corporate-sales and /bn/corporate-sales (issue 530).
export const revalidate = 600;

const { generateMetadata, ContentRoutePage } = contentRoute("corporate-sales");

export { generateMetadata };
export default ContentRoutePage;
