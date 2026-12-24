import type { IEventBusModuleService, Logger } from "@medusajs/framework/types";
import RedisEventBusModule from "@medusajs/medusa/event-bus-redis";
import { failedEventLine } from "../../lib/job-alerts";
import { afterRedisIfLost } from "../../lib/redis-outage";

/** The part of a BullMQ job this file reads. */
type FailedJob = {
  name: string;
  attemptsMade: number;
  /** Set only when the job has failed for good (no retry left). */
  finishedOn?: number;
  data: { data?: unknown; completedSubscriberIds?: string[] };
};

type RedisEventBus = new (
  ...args: ConstructorParameters<typeof RedisEventBusModule.service>
) => IEventBusModuleService & {
  logger_: Logger;
  eventToSubscribersMap: Map<string | symbol, { id: string }[]>;
  bullWorker_?: { on(event: "failed", listener: (job?: FailedJob) => void): unknown };
};

/**
 * Medusa's Redis event bus, plus one thing it does not do (issue 25): when an event's subscribers
 * still fail after the last retry, say so once at error level. Medusa itself only logs each
 * failed attempt as a warning, which reaches neither the error tracker nor the alert email.
 * Retries, backoff and retention are the module's `jobOptions` (medusa-config.ts).
 *
 * The class keeps Medusa's name on purpose: Medusa uses the class name as the prefix of the
 * queue's Redis keys (`RedisEventBusService:events-queue:…`). Another name would start a new,
 * empty queue and leave the events waiting in the old one unprocessed.
 */
export default class RedisEventBusService extends (RedisEventBusModule.service as RedisEventBus) {
  constructor(...args: ConstructorParameters<RedisEventBus>) {
    super(...args);
    // The worker exists in worker and shared mode only. BullMQ emits "failed" after every failed
    // attempt; `finishedOn` is set on the last one.
    this.bullWorker_?.on("failed", (job) => {
      if (!job?.finishedOn) return;
      const done = job.data.completedSubscriberIds ?? [];
      const subscribers = [
        ...(this.eventToSubscribersMap.get(job.name) ?? []),
        ...(this.eventToSubscribersMap.get("*") ?? []),
      ]
        .map((s) => s.id)
        .filter((id) => !done.includes(id));
      this.logger_.error(
        failedEventLine({
          event: job.name,
          subscribers,
          attempts: job.attemptsMade,
          data: job.data.data,
        }),
      );
    });
  }

  // Redis lost while a shopper's order is being made (issue 1797): the shopper does not wait for
  // the events; they are sent, in order, once Redis is back. Everything else waits as before.
  override emit(...args: Parameters<IEventBusModuleService["emit"]>) {
    return afterRedisIfLost(() => super.emit(...args));
  }
  override releaseGroupedEvents(
    ...args: Parameters<IEventBusModuleService["releaseGroupedEvents"]>
  ) {
    return afterRedisIfLost(() => super.releaseGroupedEvents(...args));
  }
  override clearGroupedEvents(...args: Parameters<IEventBusModuleService["clearGroupedEvents"]>) {
    return afterRedisIfLost(() => super.clearGroupedEvents(...args));
  }
}
