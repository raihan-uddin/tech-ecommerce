import { notFound } from "next/navigation";

// Unknown paths inside a locale render the localised not-found page (with <html lang>).
export default function CatchAll() {
  notFound();
}
