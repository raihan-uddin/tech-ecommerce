import { MedusaService } from "@medusajs/framework/utils";
import { MediaItem } from "./models/media-item";

class MediaModuleService extends MedusaService({ MediaItem }) {}

export default MediaModuleService;
