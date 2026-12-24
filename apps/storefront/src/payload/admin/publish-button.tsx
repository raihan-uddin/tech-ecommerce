"use client";
// Payload's own Publish button and "Schedule publish" drawer. The drawer sends only the document's
// id, so this adds which version is on the screen; the server refuses to schedule when a newer one
// was saved meanwhile (issue 1741, ../schedule-publish.ts).
import {
  PublishButton,
  ServerFunctionsProvider,
  useDocumentInfo,
  useServerFunctions,
} from "@payloadcms/ui";
import type { ServerFunctionClient } from "payload";
import { useCallback } from "react";

export function PublishFromOpenVersion() {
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
      <PublishButton />
    </ServerFunctionsProvider>
  );
}
