import { notFound } from "next/navigation";
import { NOT_FOUND } from "../../../lib/messages.ts";

// The not-found page takes no metadata of its own: the title comes from here.
export const metadata = { title: NOT_FOUND.title };

/** Any address no page matches: the not-found page inside the admin's shell (issue 384). */
export default function Missing() {
  notFound();
}
