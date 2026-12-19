import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /cookie-policy and /bn/cookie-policy (issue 530).
export const revalidate = 600;

const { generateMetadata, ContentRoutePage } = contentRoute("cookie-policy");

export { generateMetadata };
export default ContentRoutePage;
