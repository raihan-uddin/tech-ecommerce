// Payload's admin shell (from Payload's blank template, issue 1303). It renders its own <html>,
// like [locale]/layout.tsx: the root layout is a pass-through. Unless this process serves the CMS
// and the request came to the CMS host (payload/enabled.ts), it answers the storefront's 404
// before Payload loads. Its server function checks the same, and refuses forwarded actions.
import config from "@payload-config";
import "@payloadcms/next/css";
// Self-hosted Inter + Hind Siliguri (Bangla and ৳) for the token font stack (issue 589).
import "@technova/tokens/fonts.css";
import { handleServerFunctions, RootLayout } from "@payloadcms/next/layouts";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { ServerFunctionClient } from "payload";
import type { ReactNode } from "react";
import { cmsAdminTheme } from "../../payload/admin-theme.ts";
import { cmsAdminRequest } from "../../payload/enabled.ts";
import { schedulePublish } from "../../payload/schedule-publish.ts";
import { importMap } from "./cms/importMap.ts";

export const dynamic = "force-dynamic";

const serverFunction: ServerFunctionClient = async function (args) {
  "use server";
  if (!cmsAdminRequest(await headers())) notFound();
  return handleServerFunctions({
    ...args,
    config,
    importMap,
    serverFunctions: { "schedule-publish": schedulePublish },
  });
};

export default async function Layout({ children }: { children: ReactNode }) {
  if (!cmsAdminRequest(await headers())) notFound();
  const theme = cmsAdminTheme();
  return (
    <RootLayout config={config} importMap={importMap} serverFunction={serverFunction}>
      {/* The client's palette for Payload (issue 589), hoisted into <head> by React. */}
      {theme ? (
        <style href="tn-cms-admin" precedence="high">
          {theme.css}
        </style>
      ) : null}
      {children}
    </RootLayout>
  );
}
