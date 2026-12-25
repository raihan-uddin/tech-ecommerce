/**
 * Not "rbac": Medusa core reserves that key for its Enterprise RBAC module (Modules.RBAC). In a
 * file of its own for the code the module's service imports (the sign-in log): importing the
 * module from there would be a circle.
 */
export const STAFF_RBAC_MODULE = "staff_rbac";
