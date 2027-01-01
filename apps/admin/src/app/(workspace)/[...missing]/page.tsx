import { notFound } from "next/navigation";

/** Any address no page matches: the not-found page inside the admin's shell (issue 384). */
export default function Missing() {
  notFound();
}
