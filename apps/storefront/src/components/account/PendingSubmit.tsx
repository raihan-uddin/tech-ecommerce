"use client";

import { Button, type ButtonProps } from "@technova/ui";
import { useFormStatus } from "react-dom";

/**
 * A form's submit button that shows the spinner and blocks clicks while its server action runs
 * (issue 925): a double click on Add to Cart or Accept never sends the form twice.
 */
export function PendingSubmit(props: Omit<ButtonProps, "type" | "loading">) {
  const { pending } = useFormStatus();
  return <Button {...props} type="submit" loading={pending} />;
}
