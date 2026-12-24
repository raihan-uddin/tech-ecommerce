declare module "subset-font" {
  export default function subsetFont(
    font: Buffer,
    text: string | null,
    options?: {
      targetFormat?: "woff2" | "woff" | "sfnt" | "truetype";
      keepAllGlyphs?: boolean;
      noHinting?: boolean;
      /** OpenType feature tags to keep; every other feature is dropped. */
      keepFeatures?: string[];
      /** Pin an axis to a value or cut it to a range. */
      variationAxes?: Record<string, number | { min?: number; max?: number; default?: number }>;
    },
  ): Promise<Buffer>;
}
