import { createNavigation } from "next-intl/navigation";
import { routing } from "./routing.ts";

// Locale-aware Link / redirect / usePathname: links stay in the current locale, and a switcher
// keeps the same page with <Link href={usePathname()} locale="bn">.
export const { Link, redirect, usePathname, useRouter, getPathname } = createNavigation(routing);
