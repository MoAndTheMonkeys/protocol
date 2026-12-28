import { createAccessControl } from "better-auth/plugins/access";
import { adminAc, defaultStatements } from "better-auth/plugins/organization/access";

export const ac = createAccessControl({ ...defaultStatements });

export const roles = {
  admin: ac.newRole({ ...adminAc.statements }),
  manager: ac.newRole({}),
  coordinator: ac.newRole({}),
  door: ac.newRole({}),
  client: ac.newRole({}),
};
