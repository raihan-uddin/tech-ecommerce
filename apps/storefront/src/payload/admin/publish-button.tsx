"use client";
// Payload's own Publish button and "Schedule publish" drawer. The drawer sends only the document's
// id, so this adds which version is on the screen; the server refuses to schedule when a newer one
// was saved meanwhile (issue 1741, ../schedule-publish.ts). Under it: when the shop shows a publish
// (its pages are kept for 10 minutes; issue 1804).
import "./publish-button.css";
import {
  PublishButton,
  ServerFunctionsProvider,
  useDocumentInfo,
  useServerFunctions,
  useTranslation,
} from "@payloadcms/ui";
import type { ServerFunctionClient } from "payload";
import { useCallback } from "react";
import { bilingual, say } from "../../lib/cms/admin-text.ts";

const ON_THE_SHOP = bilingual(
  "Shows on the shop within about 10 minutes.",
  "প্রায় 10 মিনিটের মধ্যে দোকানের ওয়েবসাইটে দেখা যাবে।",
);

export function PublishFromOpenVersion() {
  const { i18n } = useTranslation();
  const { serverFunction } = useServerFunctions();
  const openedAt: unknown = useDocumentInfo().savedDocumentData?.updatedAt;
  const withVersion = useCallback<ServerFunctionClient>(
    (call) =>
      serverFunction(
        call.name === "schedule-publish" ? { ...call, args: { ...call.args, openedAt } } : call,
      ),
    [serverFunction, openedAt],
  );
  return (
    <ServerFunctionsProvider serverFunction={withVersion}>
      <div className="tn-cms-publish">
        <PublishButton />
        <p>{say({ i18n }, ON_THE_SHOP)}</p>
      </div>
    </ServerFunctionsProvider>
  );
}
