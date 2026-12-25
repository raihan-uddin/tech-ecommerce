import type { Context } from "@medusajs/framework/types";
import { InjectTransactionManager, MedusaContext, MedusaService } from "@medusajs/framework/utils";
import { MediaItem } from "./models/media-item";

class MediaModuleService extends MedusaService({ MediaItem }) {
  /**
   * Changes a file's alt text and tags. Medusa merges a JSON column on update, so the alt text is
   * emptied first, in the same transaction: a language left out must go.
   */
  @InjectTransactionManager()
  async editMediaItem(
    {
      id,
      ...patch
    }: { id: string } & Partial<Record<"alt" | "tags", Record<string, unknown> | null>>,
    @MedusaContext() sharedContext: Context = {},
  ) {
    if (patch.alt) await this.updateMediaItems({ id, alt: null }, sharedContext);
    return await this.updateMediaItems({ id, ...patch }, sharedContext);
  }
}

export default MediaModuleService;
