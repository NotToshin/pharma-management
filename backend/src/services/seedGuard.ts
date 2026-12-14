import { PASSWORD_MIN_LENGTH } from "../constants/security";

export interface SeedEnvironment {
  NODE_ENV?: string;
  SUPERADMIN_PASSWORD?: string;
}

/**
 * Validates the seed environment **before any database client is created or any
 * write happens**. A mistaken `npm run seed` on a production box, or with a
 * missing/short password, must fail without touching data.
 */
export const assertSeedEnvironment = (env: SeedEnvironment): string => {
  if ((env.NODE_ENV || "").trim().toLowerCase() === "production") {
    throw new Error(
      "Refusing to run seed with NODE_ENV=production. Create operators through the RBAC screen instead."
    );
  }

  const password = env.SUPERADMIN_PASSWORD;
  if (!password) {
    throw new Error(
      `SUPERADMIN_PASSWORD is not set. Set it in backend/.env (minimum ${PASSWORD_MIN_LENGTH} characters) before running npm run seed.`
    );
  }

  if (password.length < PASSWORD_MIN_LENGTH) {
    throw new Error(
      `SUPERADMIN_PASSWORD must be at least ${PASSWORD_MIN_LENGTH} characters (it is ${password.length}).`
    );
  }

  return password;
};
