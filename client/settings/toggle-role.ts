import { type Category, hasRoles, type ProfileRole, type RoleTable } from "../../shared/policy.ts";

/** The last role cannot be taken away: a rule without any means "not set yet". */
export function toggleRole(roles: RoleTable, category: Category, role: ProfileRole): RoleTable {
  const cells = roles[category];
  const next = { ...roles, [category]: cells.includes(role) ? cells.filter((r) => r !== role) : [...cells, role] };
  return hasRoles(next) ? next : roles;
}
