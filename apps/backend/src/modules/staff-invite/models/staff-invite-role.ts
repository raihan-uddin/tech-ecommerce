import { model } from "@medusajs/framework/utils";

/**
 * The role a staff invite grants (#286). Written only by POST /admin/staff/invites after the
 * inviter's rights were checked; read when the invite is accepted. Never taken from the invite's
 * metadata, which any caller of core POST /admin/invites can set.
 */
export const StaffInviteRole = model.define("staff_invite_role", {
  id: model.id({ prefix: "sinvrole" }).primaryKey(),
  invite_id: model.text().unique(),
  email: model.text(),
  role_key: model.text(),
  location_id: model.text().nullable(), // showroom / warehouse scope for location-scoped roles (#752)
  invited_by: model.text().nullable(), // user id
  invited_by_role: model.text().nullable(),
  accepted_user_id: model.text().nullable(), // set once the role is given
});
