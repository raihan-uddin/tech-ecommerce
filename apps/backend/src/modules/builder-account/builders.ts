/** The package builders whose packages are saved, shared and quoted (issues 600, 607, 609). */
export const BUILDERS = ["cctv", "security"] as const;
export type BuilderKind = (typeof BUILDERS)[number];
