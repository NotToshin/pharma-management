import {
  SystemUser,
  SystemRole,
  RolePermission,
  Session,
  Territory,
} from "@prisma/client";

export type AuthenticatedUser = SystemUser & {
  role: SystemRole & {
    permissions?: RolePermission[];
  };
  territoryRef?: Territory | null;
};

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      /** Server-side session that authorized this request, when authenticated. */
      session?: Session;
    }
  }
}
