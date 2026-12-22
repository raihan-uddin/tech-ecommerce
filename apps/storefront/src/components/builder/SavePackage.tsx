"use client";

import { cx } from "@technova/ui";
import { useLocale, useTranslations } from "next-intl";
import { useActionState, useId } from "react";
import { localePath } from "../../i18n/alternates.ts";
import { saveBuilderPackage, type SaveState } from "../../lib/actions/builder-account.ts";
import { cameraCount, defaultPackageName } from "../../lib/builder/account-view.ts";
import { encodeState, type BuilderState } from "../../lib/builder/state.ts";
import { routes } from "../../lib/routes.ts";
import { PendingSubmit } from "../account/PendingSubmit.tsx";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * "Save to my account" on the Review step (issue 925): the package under a name the customer can
 * change (the place and camera count by default). Signed out, the action sends them to sign in
 * and back to this same builder link. A double click saves once (PendingSubmit).
 */
export function SavePackage({ state }: { state: BuilderState }) {
  const t = useTranslations("builder");
  const locale = useLocale() as "en" | "bn";
  const [saved, action] = useActionState<SaveState, FormData>(saveBuilderPackage, {
    status: "idle",
  });
  const id = useId();
  const n = cameraCount(state.answers);
  const suggested = defaultPackageName(
    state.answers.place ? t(`place_${state.answers.place}`) : null,
    n ? t("camerasCount", { count: n, n: String(n) }) : null,
    t("packageDefaultName"),
  );
  const p = encodeState(state);
  const account = localePath(routes.accountPackages, locale);
  const link = cx("font-semibold text-brand-primary-text underline", focus);
  return (
    <form
      action={action}
      data-testid="save-package"
      className="mt-2 flex w-full flex-col gap-2 border-t border-line-default pt-3"
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="p" value={p} />
      <input
        type="hidden"
        name="next"
        value={`${localePath(`${routes.builder}/cctv`, locale)}?p=${p}`}
      />
      <label htmlFor={id} className="text-caption font-medium text-fg-secondary">
        {t("savePackageName")}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={id}
          name="name"
          required
          maxLength={80}
          // A new suggestion when the place or camera count changes.
          key={suggested}
          defaultValue={suggested}
          className={cx(
            "min-h-11 min-w-0 flex-1 rounded-input max-md:basis-full border border-line-strong bg-surface-card px-3 text-body text-fg-primary md:min-h-10",
            focus,
          )}
        />
        <PendingSubmit variant="secondary" className="max-md:w-full">
          {t("savePackage")}
        </PendingSubmit>
      </div>
      <p
        role="status"
        data-testid="save-package-status"
        className={cx(
          "text-caption empty:hidden",
          saved.status === "saved" ? "text-fg-primary" : "text-status-danger-text",
        )}
      >
        {saved.status === "saved" ? (
          <>
            {t("savePackageSaved", { name: saved.name })}{" "}
            <a href={account} className={link}>
              {t("savePackageView")}
            </a>
          </>
        ) : saved.status === "limit" ? (
          <>
            {t("savePackageLimit")}{" "}
            <a href={account} className={link}>
              {t("savePackageLimitLink")}
            </a>
          </>
        ) : saved.status === "name" ? (
          t("savePackageNameError")
        ) : saved.status === "error" ? (
          t("savePackageError")
        ) : null}
      </p>
    </form>
  );
}
