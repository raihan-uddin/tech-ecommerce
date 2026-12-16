// Payload's admin views (blank template, issue 1303). Gated like (payload)/layout.tsx: Next
// resolves metadata and renders the page alongside the layout, so each checks the gate.
import config from "@payload-config";
import { generatePageMetadata, RootPage } from "@payloadcms/next/views";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cmsAdminRequest } from "../../../../payload/enabled.ts";
import { importMap } from "../importMap.ts";

type Args = {
  params: Promise<{ segments: string[] }>;
  searchParams: Promise<{ [key: string]: string | string[] }>;
};

export const generateMetadata = async ({ params, searchParams }: Args): Promise<Metadata> => {
  if (!cmsAdminRequest(await headers())) notFound();
  return generatePageMetadata({ config, params, searchParams });
};

const Page = async ({ params, searchParams }: Args) => {
  if (!cmsAdminRequest(await headers())) notFound();
  return RootPage({ config, params, searchParams, importMap });
};

export default Page;
