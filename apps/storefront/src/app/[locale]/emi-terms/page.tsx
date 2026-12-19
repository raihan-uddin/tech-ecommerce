import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /emi-terms and /bn/emi-terms (issue 530).
export const revalidate = 600;

const { generateMetadata, ContentRoutePage } = contentRoute("emi-terms");

export { generateMetadata };
export default ContentRoutePage;
