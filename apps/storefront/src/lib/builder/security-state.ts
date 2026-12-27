import {
  DOOR_TYPES,
  MAX_DOORS,
  type DoorType,
  type SecurityAnswers,
  type SecurityEvaluateRequest,
  type SecurityPurpose,
} from "@technova/clients/builder-security";
import type { Place } from "@technova/clients/builder";
import { decodeLink, encodeLink, PACKAGE_ID, PLACE_SET, SAFE_ID } from "./state.ts";

// The Security Package Builder's answers in the browser (issue 609), kept in the URL (`?p=`) like
// the CCTV builder's (state.ts). The answer to the fire and escape door question is never part of
// it: a saved or shared link asks again, and nothing is priced for a door before it is answered.

type WithoutDoorAnswer<A> = A extends unknown ? Omit<A, "escape_door"> : never;
/** The answers without the fire and escape door question. */
export type SecurityDraft = WithoutDoorAnswer<SecurityAnswers>;

export interface SecurityState {
  answers: SecurityDraft;
  picks: { terminal?: { variant_id: string } };
  step: number;
  /** The cart package this state edits (as in `BuilderState`). */
  replace?: string;
}

export const SECURITY_STEPS = ["doors", "device", "hardware", "attendance", "review"] as const;
export type SecurityStep = (typeof SECURITY_STEPS)[number];

export const PURPOSES: readonly SecurityPurpose[] = ["access_attendance", "access", "attendance"];

export const DEFAULT_SECURITY: SecurityState = {
  answers: { purpose: "access_attendance", place: "office", doors: [] },
  picks: {},
  step: 1,
};

/** Whether the package has doors, so the fire and escape door question exists for it. */
export const hasDoors = (
  answers: SecurityDraft,
): answers is Extract<SecurityDraft, { doors: unknown }> => answers.purpose !== "attendance";

export const doorCount = (answers: SecurityDraft) =>
  hasDoors(answers) ? answers.doors.reduce((n, d) => n + d.count, 0) : 0;

/**
 * The request to price, or null while something the customer must say is missing: a door, or the
 * answer to the fire and escape door question (`undefined`: not answered, never read as "no").
 */
export function securityRequest(
  state: Pick<SecurityState, "answers" | "picks">,
  escapeDoor: boolean | undefined,
): SecurityEvaluateRequest | null {
  const { answers, picks } = state;
  const chosen = picks.terminal ? { picks } : {};
  if (!hasDoors(answers)) return { answers, ...chosen };
  if (!answers.doors.length || escapeDoor === undefined) return null;
  return { answers: { ...answers, escape_door: escapeDoor }, ...chosen };
}

function doorsOf(raw: unknown): { type: DoorType; count: number }[] {
  if (!Array.isArray(raw)) return [];
  const counts = new Map<DoorType, number>();
  for (const d of raw as { type?: unknown; count?: unknown }[]) {
    const type = DOOR_TYPES.find((t) => t === d?.type);
    const count = d?.count;
    if (type && typeof count === "number" && Number.isInteger(count) && count > 0) {
      counts.set(type, count);
    }
  }
  const doors = [...counts].map(([type, count]) => ({ type, count }));
  return doors.reduce((n, d) => n + d.count, 0) <= MAX_DOORS ? doors : [];
}

/** A saved or shared state, checked field by field (as `parseState` in state.ts). */
export function parseSecurity(raw: unknown): SecurityState {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const a = (s.answers && typeof s.answers === "object" ? s.answers : {}) as Record<
    string,
    unknown
  >;
  const inst = (a.installation ?? {}) as Record<string, unknown>;
  const common = {
    place: typeof a.place === "string" && PLACE_SET.has(a.place) ? (a.place as Place) : "office",
    ...(a.backup_power === true ? { backup_power: true } : {}),
    ...(inst.choice === "install" || inst.choice === "self"
      ? {
          installation: {
            choice: inst.choice as "install" | "self",
            ...(inst.outside_dhaka === true ? { outside_dhaka: true } : {}),
          },
        }
      : {}),
  };
  const purpose = PURPOSES.find((p) => p === a.purpose) ?? "access_attendance";
  const terminal = (s.picks as { terminal?: { variant_id?: unknown } } | undefined)?.terminal;
  const id = terminal?.variant_id;
  const step = typeof s.step === "number" ? Math.floor(s.step) : 1;
  return {
    answers:
      purpose === "attendance"
        ? { purpose, ...common }
        : { purpose, ...common, doors: doorsOf(a.doors) },
    picks: typeof id === "string" && SAFE_ID.test(id) ? { terminal: { variant_id: id } } : {},
    step: step >= 1 && step <= SECURITY_STEPS.length ? step : 1,
    ...(typeof s.replace === "string" && PACKAGE_ID.test(s.replace) ? { replace: s.replace } : {}),
  };
}

/** The `?p=` value; it says which builder it is for, as the backend's own links do. */
export const encodeSecurity = (state: SecurityState) =>
  encodeLink({ builder: "security", ...state });

/** The state in a `?p=` value; null when it is missing or not this builder's. */
export function decodeSecurity(value: string | null | undefined): SecurityState | null {
  const raw = decodeLink(value) as { builder?: unknown } | null;
  return raw?.builder === "security" ? parseSecurity(raw) : null;
}
