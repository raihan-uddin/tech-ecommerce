import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /payment-terms and /bn/payment-terms (issue 530).
export const revalidate = 600;

const { generateMetadata, ContentRoutePage } = contentRoute("payment-terms");

export { generateMetadata };
export default ContentRoutePage;
