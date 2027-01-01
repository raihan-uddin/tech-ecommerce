import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { useEffect } from "react";
import { repeats } from "../lib/one-click";

const repeated = repeats();

/** One function for the whole admin: the document keeps it once, however often it is added. */
const onClick = (e: MouseEvent) => {
  // Every click is counted, also the one that opens the question.
  if (!repeated(e) || !(e.target as Element | null)?.closest?.('[role="alertdialog"]')) return;
  e.preventDefault();
  e.stopPropagation();
};

/**
 * A confirm box opens under the pointer: on a phone its answer lies where a row's button was, and
 * the second tap of a double tap answered a question nobody had read (issue 2499). That second
 * click does nothing in any confirm box, Medusa's own included; a new click and the keyboard work
 * as always. Drawn (as nothing) in the top bar, which is on every page (see menu-guard).
 */
const ConfirmGuard = () => {
  useEffect(() => {
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  return null;
};

export const config = defineWidgetConfig({ zone: "topbar" });

export default ConfirmGuard;
