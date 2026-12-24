"use client";

import { cx, Radio } from "@technova/ui";
import { IconCard, IconHome, IconMapPin, IconTruck } from "@technova/ui/icons";
import { useId, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  DEFAULT_ZONE,
  DELIVERY_ZONE_KEY,
  parseZone,
  ZONES,
  type DeliveryZone,
} from "../../lib/delivery-zone.ts";
import { useEarlyTap } from "../useEarlyTap.ts";

// The zone lives in localStorage and is shared by every card on the page (the phone and the
// desktop copy), so switching one switches both. The server renders the default zone; the
// saved one replaces it right after hydration.
const listeners = new Set<() => void>();
/** Used when the browser refuses localStorage (private mode): the choice lasts for this page. */
let unsaved: DeliveryZone | null = null;

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const onStorage = (e: StorageEvent) => {
    if (e.key === DELIVERY_ZONE_KEY) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

function readZone(): DeliveryZone {
  if (unsaved) return unsaved;
  try {
    return parseZone(localStorage.getItem(DELIVERY_ZONE_KEY));
  } catch {
    return DEFAULT_ZONE;
  }
}

function saveZone(zone: DeliveryZone) {
  try {
    localStorage.setItem(DELIVERY_ZONE_KEY, zone);
    unsaved = null;
  } catch {
    unsaved = zone;
  }
  listeners.forEach((l) => l());
}

export interface ZoneView {
  /** "Inside Dhaka" */
  name: string;
  /** That zone's fee, formatted ("৳60" or "Free"). */
  fee: string;
}

export interface DeliveryCardProps {
  /** Both zones with a fee: the picker shows. Missing = one or both fees unknown (no picker). */
  zones?: Record<DeliveryZone, ZoneView>;
  /** Rows shown instead of the picker's row when the zones cannot be picked. */
  fallbackRows?: { title: string; text: string }[];
  /** "Free home delivery on orders over ৳5,000"; absent when the shop has no free delivery. */
  freeLine?: string;
  /** Absent while store pickup is switched off (Theme & layout, issue 1434). */
  pickup?: { title: string; text: string; link?: { href: string; label: string } } | undefined;
  cod: { title: string; text: string };
  labels: {
    title: string;
    homeDelivery: string;
    deliverTo: string;
    change: string;
    area: string;
  };
  className?: string;
}

function Line({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-2.5">
      <span aria-hidden className="mt-0.5 shrink-0 text-brand-primary-text">
        {icon}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-body font-medium text-fg-primary">{title}</span>
        {children}
      </span>
    </li>
  );
}

const caption = "text-caption text-fg-secondary";

/**
 * Delivery Options (T-03 198:3769): the zone picker "Dhaka · Change" (198:3771) as a disclosure
 * with two radios, then home delivery for the chosen zone, store pickup and cash on delivery.
 * Express delivery and delivery dates are left out: nothing in the shop backs them (issue 906).
 */
export function DeliveryCard({
  zones,
  fallbackRows,
  freeLine,
  pickup,
  cod,
  labels,
  className,
}: DeliveryCardProps) {
  const id = useId();
  const zone = useSyncExternalStore(subscribe, readZone, () => DEFAULT_ZONE);
  const [open, setOpen] = useState(false);
  const chosen = zones?.[zone];
  const change = useEarlyTap(() => setOpen((o) => !o));

  return (
    <section
      aria-labelledby={`${id}-title`}
      data-testid="delivery-card"
      data-zone={zones ? zone : undefined}
      className={cx(
        "flex flex-col gap-3 rounded-card-phone border border-line-default bg-surface-card p-4 md:rounded-card",
        className,
      )}
    >
      <h2 id={`${id}-title`} className="text-body font-semibold text-fg-primary">
        {labels.title}
      </h2>

      {zones && chosen ? (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`${id}-zones`}
            {...change}
            className="tap-target flex w-full items-center gap-2 rounded-md border border-line-default bg-surface-card px-2.5 py-2 text-left hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            <IconMapPin size={16} aria-hidden className="shrink-0 text-brand-primary-text" />
            <span className="min-w-0 flex-1 text-body font-medium text-fg-primary">
              <span className="sr-only">{labels.deliverTo} </span>
              {chosen.name}
            </span>
            <span className="shrink-0 text-caption font-semibold text-brand-primary-text">
              {labels.change}
            </span>
          </button>
          <fieldset id={`${id}-zones`} hidden={!open} className="flex flex-col gap-1 px-2.5">
            <legend className="sr-only">{labels.area}</legend>
            {ZONES.map((z) => (
              // A real 44 px row (no tap-target overlay: two stacked overlays would overlap).
              <div key={z} className="flex min-h-11">
                <Radio
                  name={`${id}-zone`}
                  value={z}
                  checked={zone === z}
                  onChange={() => saveZone(z)}
                  label={zones[z].name}
                  meta={zones[z].fee}
                  className="w-full"
                />
              </div>
            ))}
          </fieldset>
        </div>
      ) : null}

      <ul className="flex flex-col gap-3">
        {zones && chosen ? (
          <Line icon={<IconTruck size={18} />} title={labels.homeDelivery}>
            <span className={caption} data-testid="zone-fee">
              {chosen.name} · {chosen.fee}
            </span>
            {freeLine ? (
              <span className="text-caption text-status-success-text" data-testid="free-over">
                {freeLine}
              </span>
            ) : null}
          </Line>
        ) : (
          <>
            {fallbackRows?.map((r) => (
              <Line key={r.title} icon={<IconTruck size={18} />} title={r.title}>
                <span className={caption}>{r.text}</span>
              </Line>
            ))}
            {freeLine ? (
              <li className="text-caption text-status-success-text" data-testid="free-over">
                {freeLine}
              </li>
            ) : null}
          </>
        )}
        {pickup ? (
          <Line icon={<IconHome size={18} />} title={pickup.title}>
            <span className={caption} data-testid="pickup-text">
              {pickup.text}
              {pickup.link ? (
                <>
                  {" · "}
                  <a
                    href={pickup.link.href}
                    className="tap-target rounded-xs font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                  >
                    {pickup.link.label}
                  </a>
                </>
              ) : null}
            </span>
          </Line>
        ) : null}
        <Line icon={<IconCard size={18} />} title={cod.title}>
          <span className={caption}>{cod.text}</span>
        </Line>
      </ul>
    </section>
  );
}
