import { contentRoute } from "../../../components/content/ContentPage.tsx";

// /reward-points and /bn/reward-points (issue 530).
export const revalidate = 600;

const { generateMetadata, ContentRoutePage } = contentRoute("reward-points");

export { generateMetadata };
export default ContentRoutePage;
