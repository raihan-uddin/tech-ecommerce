import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { useEffect } from "react";
import { usePermissions } from "../lib/permissions";
import { menuBadgeCss, useUnansweredQuestions } from "../lib/reviews";

const STYLE_ID = "tn-reviews-badge";

/**
 * The number of questions waiting for an answer, on the "Reviews & questions" menu link (issue
 * 327). Drawn (as nothing) in the top bar, the one place an extension sits on every page; only for
 * roles that may moderate. Refreshed every minute and whenever the page answers a question.
 */
const ReviewsBadge = () => {
  const { can } = usePermissions();
  const css = menuBadgeCss(useUnansweredQuestions(can("reviews.moderate")));
  useEffect(() => {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      document.head.appendChild(style);
    }
    style.textContent = css;
  }, [css]);
  return null;
};

export const config = defineWidgetConfig({ zone: "topbar" });

export default ReviewsBadge;
