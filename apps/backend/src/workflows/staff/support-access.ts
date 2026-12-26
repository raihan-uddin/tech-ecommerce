import { MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, recordAuditWithRetry, type AuditActor } from "../../lib/audit/record";
import { DEVELOPER_ROLE } from "../../lib/rbac/matrix";
import { withOwnerLock } from "../../lib/rbac/owners";
import { staffClock } from "../../lib/staff/login-settings";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";
import { runningSupport, storedSupport } from "../../modules/staff-rbac/service";

// Support access (issue 291): a Developer account is on only while the Owner gives it access, for
// a fixed time. Start and end run under the Owner lock, so they never cross a role change.

/** How long support access may be given for, in hours. */
export const SUPPORT_HOURS = { "1h": 1, "24h": 24, "72h": 72 } as const;
export type SupportDuration = keyof typeof SUPPORT_HOURS;

type StartInput = {
  user_id: string;
  duration: SupportDuration;
  reason: string;
  extras: string[];
  actor: AuditActor;
};

const startStep = createStep(
  "start-support-access",
  async ({ user_id, duration, reason, extras, actor }: StartInput, { container }) => {
    await container.resolve(Modules.USER).retrieveUser(user_id); // 404 for an unknown user
    const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
    const now = staffClock.now();
    const started_at = new Date(now);
    const ends_at = new Date(now + SUPPORT_HOURS[duration] * 3600_000);
    await withOwnerLock(container, async () => {
      if ((await rbac.getAccess(user_id)).role !== DEVELOPER_ROLE) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Support access is for accounts with the Developer role only.",
        );
      }
      const [security] = await rbac.listStaffSecurities({ user_id });
      if (storedSupport(security)) {
        throw new MedusaError(
          MedusaError.Types.NOT_ALLOWED,
          "This account already has support access: end it first to give a new one.",
        );
      }
      await rbac.startSupport(user_id, {
        started_at,
        ends_at,
        reason,
        granted_by: actor.user_id!,
        extras,
      });
    });
    return new StepResponse(
      { user_id, started_at: started_at.toISOString(), ends_at: ends_at.toISOString(), extras },
      user_id,
    );
  },
  async (user_id, { container }) => {
    if (!user_id) return;
    const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
    await withOwnerLock(container, () => rbac.setUserDisabled(user_id, true));
  },
);

/** Gives support access, audited as `breakglass.start`; undone if it cannot be recorded. */
export const startSupportAccessWorkflow = createWorkflow(
  "start-support-access",
  (input: StartInput) => {
    const result = startStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "breakglass.start",
        entity_type: "user",
        entity_id: result.user_id,
        after: {
          reason: input.reason,
          duration: input.duration,
          ends_at: result.ends_at,
          extras: result.extras,
        },
      })),
    );
    return new WorkflowResponse(result);
  },
);

/** `owner`: ended by hand. `time`: only when nothing is running any more (the minute job). */
type EndInput = { user_id: string; by: "owner" | "time"; actor: AuditActor };

/**
 * Switches the account off and ends its sessions. Unlike switching off someone who leaves, it
 * keeps their two-factor setup. Not undone when a later step fails: off is the safe side.
 */
const endStep = createStep(
  "end-support-access",
  async ({ user_id, by }: EndInput, { container }) => {
    const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
    const ended = await withOwnerLock(container, async () => {
      const [security] = await rbac.listStaffSecurities({ user_id });
      const support = storedSupport(security);
      if (by === "owner" && !support) {
        throw new MedusaError(
          MedusaError.Types.NOT_ALLOWED,
          "This account has no support access to end.",
        );
      }
      // Changed since the job looked. Due: an access that has run out, whoever has the row, or a
      // Developer account that is switched on. During support access the switch is off, so
      // `disabled` alone says nothing.
      if (by === "time") {
        const switchedOn =
          !security?.disabled && (await rbac.getAccess(user_id)).role === DEVELOPER_ROLE;
        if (runningSupport(security) || !(support || switchedOn)) return null;
      }
      await rbac.setUserDisabled(user_id, true);
      return {
        ends_at: support?.ends_at.toISOString() ?? null,
        // On without support access: an account from before this rule.
        ended: support ? by : "not_given",
      };
    });
    return new StepResponse(ended);
  },
);

const recordEndStep = createStep(
  "record-support-access-end",
  async (
    input: EndInput & { ended: { ends_at: string | null; ended: string } | null },
    { container },
  ) => {
    if (!input.ended) return;
    await recordAuditWithRetry(container, {
      actor: input.actor,
      action: "breakglass.end",
      entity_type: "user",
      entity_id: input.user_id,
      before: { ends_at: input.ended.ends_at },
      after: { ended: input.ended.ended },
      source: input.by === "time" ? "system" : "medusa",
    });
  },
);

/** Ends support access, audited as `breakglass.end`. The result is false when nothing was due. */
export const endSupportAccessWorkflow = createWorkflow("end-support-access", (input: EndInput) => {
  const ended = endStep(input);
  recordEndStep(transform({ input, ended }, ({ input, ended }) => ({ ...input, ended })));
  return new WorkflowResponse(transform({ ended }, ({ ended }) => !!ended));
});
