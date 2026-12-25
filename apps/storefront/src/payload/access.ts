import { DEFAULT_ROLES, type PermissionKey, type RoleKey } from "@technova/permissions";
import {
  type Access,
  type CollectionBeforeOperationHook,
  type FieldAccess,
  Forbidden,
} from "payload";

// CMS access from the one role matrix (packages/permissions, ADR 0003 decision 7): a CMS user
// carries a role key, and what it may do is that role's content.* (and staff.manage) keys.
// The admin UI asks the same functions: Payload checks `update` with `_status: "published"` to
// decide whether to show Publish (and Unpublish), so a writer never sees them.

/** Roles a CMS account may have: every default role that can see content, except the support
 * account that stays off until the owner switches it on (developer). */
export const CMS_ROLES = (Object.keys(DEFAULT_ROLES) as RoleKey[]).filter(
  (role) =>
    DEFAULT_ROLES[role].permissions.includes("content.view") &&
    !DEFAULT_ROLES[role].disabled_by_default,
);

type CmsUser = { role?: string | null; disabled?: boolean | null } | null | undefined;

/** A switched-off account (issue 580) has no rights at all, whatever its role. */
export function can(user: CmsUser, key: PermissionKey): boolean {
  const role = user?.role;
  if (!role || user.disabled || !Object.hasOwn(DEFAULT_ROLES, role)) return false;
  return DEFAULT_ROLES[role as RoleKey].permissions.includes(key);
}

/** Staff with content.view see drafts; everyone else only published documents. */
export const readPublished: Access = ({ req }) =>
  can(req.user, "content.view") || { _status: { equals: "published" } };

/** Staff see everything; anyone may read (media, authors: public on the site). */
export const anyone: Access = () => true;

export const contentView: Access = ({ req }) => can(req.user, "content.view");

/** Write drafts with content.edit; saving as published also needs content.publish. */
export const contentWrite: Access = ({ req, data }) =>
  can(req.user, "content.edit") &&
  (data?._status !== "published" || can(req.user, "content.publish"));

/** Changing or deleting what is already on the site (published articles, authors, images) is a
 * publishing right. */
export const contentPublish: Access = ({ req }) => can(req.user, "content.publish");

/**
 * Posts `beforeOperation`: without content.publish, an update or a version restore must be a
 * draft save (`draft: true`), so it never changes the live article (a PATCH without `_status`
 * would otherwise rewrite a published post in place, and `_status: "draft"` would unpublish it).
 * Internal calls without a user (overrideAccess) are not affected.
 */
export const draftsOnlyWithoutPublish: CollectionBeforeOperationHook = ({
  args,
  operation,
  req,
}) => {
  if (operation !== "update" && operation !== "restoreVersion") return;
  if (!req.user || can(req.user, "content.publish")) return;
  if ((args as { draft?: boolean }).draft !== true) throw new Forbidden(req.t);
};

export const manageStaff: Access = ({ req }) => can(req.user, "staff.manage");

/** A CMS user sees and edits their own account; staff.manage sees and edits everyone's. */
export const selfOrManager: Access = ({ req }) => {
  if (can(req.user, "staff.manage")) return true;
  return req.user && !req.user.disabled ? { id: { equals: req.user.id } } : false;
};

/** Only staff.manage changes a role (nobody promotes themselves). */
export const roleFieldUpdate: FieldAccess = ({ req }) => can(req.user, "staff.manage");
