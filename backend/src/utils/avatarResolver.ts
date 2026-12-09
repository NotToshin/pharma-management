import prisma from "./prisma";

const normalizeName = (name?: string | null) =>
  (name || "").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Staff records have no image column. The operator profile picture is the
 * single source of truth, so HR and payroll views borrow it from the matching
 * SystemUser. Email is the stable link created by RBAC provisioning; a unique
 * normalized full name is the fallback for older records whose staff email
 * differs from the login email.
 */
export async function attachOperatorAvatars<
  T extends {
    email?: string | null;
    fullName?: string | null;
    avatar?: string | null;
  },
>(rows: T[]): Promise<Array<T & { avatar: string }>> {
  if (rows.length === 0) return [];

  const hasLinkableValue = rows.some(
    (row) => Boolean(row.email?.trim()) || Boolean(normalizeName(row.fullName))
  );
  if (!hasLinkableValue) {
    return rows.map((row) => ({ ...row, avatar: "" }));
  }

  const operators = await prisma.systemUser
    .findMany({
      select: { name: true, email: true, avatar: true },
    })
    .catch((error) => {
      console.warn("Could not resolve operator avatars for staff:", error);
      return [];
    });

  const avatarByEmail = new Map<string, string>();
  const nameCounts = new Map<string, number>();
  const avatarByName = new Map<string, string>();

  for (const operator of operators) {
    const email = operator.email?.trim().toLowerCase();
    const name = normalizeName(operator.name);

    if (email && operator.avatar) avatarByEmail.set(email, operator.avatar);
    if (name) {
      nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
      if (operator.avatar) avatarByName.set(name, operator.avatar);
    }
  }

  // A duplicate display name is ambiguous, so only use the name fallback when
  // exactly one operator owns it.
  for (const [name, count] of nameCounts) {
    if (count > 1) avatarByName.delete(name);
  }

  return rows.map((row) => {
    const email = row.email?.trim().toLowerCase();
    const name = normalizeName(row.fullName);
    const linkedAvatar =
      (email ? avatarByEmail.get(email) : undefined) ??
      (name ? avatarByName.get(name) : undefined) ??
      "";
    return {
      ...row,
      avatar: row.avatar || linkedAvatar,
    };
  });
}

/**
 * Audit rows store the operator id and email as strings. Resolve the current
 * profile picture for the actor shown in the log entry.
 */
export async function attachActorAvatars<
  T extends { actorId?: string | null; actorEmail?: string | null },
>(rows: T[]): Promise<Array<T & { actorAvatar: string }>> {
  if (rows.length === 0) return [];

  const ids = Array.from(
    new Set(
      rows
        .map((row) => row.actorId)
        .filter((id): id is string => Boolean(id))
    )
  );
  const emails = Array.from(
    new Set(
      rows
        .map((row) => row.actorEmail?.trim().toLowerCase())
        .filter((email): email is string => Boolean(email))
    )
  );

  if (ids.length === 0 && emails.length === 0) {
    return rows.map((row) => ({ ...row, actorAvatar: "" }));
  }

  const operators = await prisma.systemUser
    .findMany({
      where: {
        OR: [
          ...(ids.length > 0 ? [{ id: { in: ids } }] : []),
          ...(emails.length > 0 ? [{ email: { in: emails } }] : []),
        ],
        avatar: { not: null },
      },
      select: { id: true, email: true, avatar: true },
    })
    .catch((error) => {
      console.warn("Could not resolve operator avatars for audit actors:", error);
      return [];
    });

  const avatarById = new Map<string, string>();
  const avatarByEmail = new Map<string, string>();
  for (const operator of operators) {
    if (!operator.avatar) continue;
    avatarById.set(operator.id, operator.avatar);
    avatarByEmail.set(operator.email.trim().toLowerCase(), operator.avatar);
  }

  return rows.map((row) => {
    const email = row.actorEmail?.trim().toLowerCase();
    return {
      ...row,
      actorAvatar:
        (row.actorId ? avatarById.get(row.actorId) : undefined) ??
        (email ? avatarByEmail.get(email) : undefined) ??
        "",
    };
  });
}
