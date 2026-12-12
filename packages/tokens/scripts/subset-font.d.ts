declare module "subset-font" {
  export default function subsetFont(
    font: Buffer,
    text: string | null,
    options?: {
      targetFormat?: "woff2" | "woff" | "sfnt" | "truetype";
      keepAllGlyphs?: boolean;
      noHinting?: boolean;
    },
  ): Promise<Buffer>;
}
