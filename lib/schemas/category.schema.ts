import { z } from "zod";

/** The group that holds the income categories, and only those: the totals tell income apart by this name. */
export const INCOME_GROUP_NAME = "Receita";

// A message is a key of "setupErrors" (messages/*.json).
const name = (required: string) => z.string().trim().min(1, required).max(60, "max60");

/**
 * A category from the form: a name, its type, and the group it goes in, picked (`groupId`) or typed
 * (`newGroup`). Income always goes to the Receita group, so the form sends no group for it.
 */
export const categorySchema = z
  .object({
    name: name("categoryNameRequired"),
    kind: z.enum(["income", "expense"], "kindRequired"),
    groupId: z.coerce.number().int().positive().optional().catch(undefined),
    newGroup: z.string().trim().max(60, "max60").optional(),
    paidOnce: z.stringbool().optional(), // expenses only
  })
  .superRefine((v, ctx) => {
    if (v.kind === "expense" && !v.groupId && !v.newGroup) ctx.addIssue({ code: "custom", path: ["groupId"], message: "groupRequired" });
  });

export type CategoryInput = z.output<typeof categorySchema>;

export const groupNameSchema = name("groupNameRequired");
export const categoryNameSchema = name("categoryNameRequired");
