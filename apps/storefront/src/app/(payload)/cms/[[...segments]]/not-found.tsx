// Payload's admin 404 (blank template, issue 1303). Gated like (payload)/layout.tsx: Next
// resolves metadata and renders this element up front, even when it is not shown.
import config from "@payload-config";
import { generatePageMetadata, NotFoundPage } from "@payloadcms/next/views";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { cmsAdminRequest } from "../../../../payload/enabled.ts";
import { importMap } from "../importMap.ts";

type Args = {
  params: Promise<{ segments: string[] }>;
  searchParams: Promise<{ [key: string]: string | string[] }>;
};

export const generateMetadata = async ({ params, searchParams }: Args): Promise<Metadata> =>
  cmsAdminRequest(await headers()) ? generatePageMetadata({ config, params, searchParams }) : {};

const NotFound = async ({ params, searchParams }: Args) =>
  cmsAdminRequest(await headers())
    ? NotFoundPage({ config, params, searchParams, importMap })
    : null;

export default NotFound;
