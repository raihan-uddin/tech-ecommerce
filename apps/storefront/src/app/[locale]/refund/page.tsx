import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /refund and /bn/refund (issue 530).
export const revalidate = 600;

const { generateMetadata, ContentRoutePage } = contentRoute("refund");

export { generateMetadata };
export default ContentRoutePage;
