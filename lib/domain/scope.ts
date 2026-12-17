import { type AnyColumn, eq } from "drizzle-orm";
import type { UserId } from "../auth";

/**
 * The rows of one user (ADR-019): `where(ownedBy(table.userId, userId))`, or the same on a joined table.
 * Every personal table's user_id is NOT NULL since 0011 (T76), so this is a plain `eq`.
 */
export const ownedBy = (column: AnyColumn, userId: UserId) => eq(column, userId);
