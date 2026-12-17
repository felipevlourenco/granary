import { sql } from "drizzle-orm";
import { CURRENCIES } from "../currency";
import { boolean, check, foreignKey, index, integer, numeric, pgTable, pgView, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// Phase 2 schema (T21, spec doc "Schema do banco"), on Postgres since T29 (ADR-013).
// Money = integer cents, dates = ISO "YYYY-MM-DD" text. Balances are derived,
// never stored (ADR-012). Ids the app inserts are identities; accounts are seeded.

/** Set when an item is archived: out of the pickers and the dashboard, history untouched (Cadastros, T55). */
const archivedAt = () => timestamp("archived_at", { withTimezone: true });

/**
 * Whose a row is (multi-user, ADR-019). NOT NULL since 0011 (T76), and the foreign keys between
 * personal tables carry it, so a row can only point at the same user's rows.
 */
const userId = () =>
  text("user_id")
    .notNull()
    .references(() => authUsers.id);

export const accounts = pgTable(
  "accounts",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    userId: userId(),
    slug: text("slug"), // contaCorrente, contaConjunta, cartaoCredito, investimento: the importer's key; accounts made in the app have none
    name: text("name").notNull(),
    type: text("type", { enum: ["account", "cash", "investment", "card"] }).notNull().default("account"), // card = the app's own, made with a card
    sortOrder: integer("sort_order").notNull().default(0), // the dashboard's order
    currency: text("currency", { enum: CURRENCIES }).notNull().default("EUR"), // T97: its transactions and balance are in it; a card's is its paying account's
    trackingOnly: boolean("tracking_only").notNull().default(false), // T98: outside the Orçamento, Análise and the totals; its cards too
    openingBalanceCents: integer("opening_balance_cents").notNull().default(0),
    openingDate: text("opening_date").notNull(), // balance = opening + movements from this date on
    bankSite: text("bank_site"), // the bank's website (its host), optional
    bankIcon: text("bank_icon"), // that website's icon as a data: URL, fetched once when the website is saved
    expectedRate: numeric("expected_rate", { precision: 5, scale: 2 }), // T131: the yearly return expected of an investment account, in %
    glyph: text("glyph"), // T128: a symbol from lib/glyphs.ts, shown when there is no bank icon
    archivedAt: archivedAt(),
  },
  (t) => [
    check("accounts_type", sql`${t.type} IN ('account', 'cash', 'investment', 'card')`),
    check("accounts_expected_rate", sql`${t.expectedRate} IS NULL OR ${t.expectedRate} BETWEEN 0 AND 100`),
    check("accounts_currency", sql`${t.currency} IN ('EUR', 'BRL', 'USD')`),
    unique("accounts_user_id_id").on(t.userId, t.id), // the target of the composite foreign keys
    unique("accounts_user_slug").on(t.userId, t.slug),
    uniqueIndex("accounts_user_name_lower").on(t.userId, sql`lower(${t.name})`),
  ],
);

/** Which balance each payment method moves, from the monthly sheets' formulas. */
export const paymentMethods = pgTable(
  "payment_methods",
  {
    code: text("code").notNull(), // DP, DB, CH, IV, SQ, RD, DI, CC, PC: unique per user
    userId: userId(),
    name: text("name").notNull(),
    fromAccountId: integer("from_account_id"),
    toAccountId: integer("to_account_id"),
    kind: text("kind", { enum: ["spend", "income", "transfer", "card"] }).notNull().default("spend"), // what it does to the accounts
    archivedAt: archivedAt(), // PC is archived: parcelas are a field of CC now (ADR-018)
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.code] }),
    foreignKey({ columns: [t.userId, t.fromAccountId], foreignColumns: [accounts.userId, accounts.id] }),
    foreignKey({ columns: [t.userId, t.toAccountId], foreignColumns: [accounts.userId, accounts.id] }),
    // TR (T65, the Transferência launch) has no legs: each launch names its two accounts.
    check("moves_an_account", sql`${t.fromAccountId} IS NOT NULL OR ${t.toAccountId} IS NOT NULL OR ${t.code} = 'TR'`),
    check("payment_methods_kind", sql`${t.kind} IN ('spend', 'income', 'transfer', 'card')`),
  ],
);

export const categoryGroups = pgTable(
  "category_groups",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    userId: userId(),
    name: text("name").notNull(), // Receita, Alimentação, Moradia…: unique per user
    sortOrder: integer("sort_order").notNull(),
    archivedAt: archivedAt(),
  },
  (t) => [unique("category_groups_user_name").on(t.userId, t.name), unique("category_groups_user_id_id").on(t.userId, t.id)],
);

export const categories = pgTable(
  "categories",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    userId: userId(),
    groupId: integer("group_id").notNull(),
    code: text("code").notNull(), // R1, A1, M12, F9…: unique per user
    name: text("name").notNull(),
    kind: text("kind", { enum: ["income", "expense", "transfer"] }).notNull(), // transfer = Saque (ADR-011)
    sortOrder: integer("sort_order").notNull(),
    role: text("role", { enum: ["card_bill_payment"] }), // an item the app writes itself: found by role, not by code
    archivedAt: archivedAt(),
  },
  (t) => [
    unique("categories_group_name").on(t.groupId, t.name),
    unique("categories_user_code").on(t.userId, t.code),
    unique("categories_user_id_id").on(t.userId, t.id),
    foreignKey({ columns: [t.userId, t.groupId], foreignColumns: [categoryGroups.userId, categoryGroups.id] }),
    uniqueIndex("categories_user_role").on(t.userId, t.role).where(sql`${t.role} IS NOT NULL`), // one bill-payment category per user
    check("categories_kind", sql`${t.kind} IN ('income', 'expense', 'transfer')`),
    check("categories_role", sql`${t.role} IS NULL OR ${t.role} IN ('card_bill_payment')`),
  ],
);

export const transactions = pgTable(
  "transactions",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(), // also the order within a day
    userId: userId(),
    date: text("date").notNull(),
    description: text("description").notNull(),
    amountCents: integer("amount_cents").notNull(), // direction comes from the payment method
    categoryId: integer("category_id").notNull(),
    paymentMethodCode: text("payment_method_code").notNull(),
    installments: integer("installments").notNull().default(1), // parcelas of a card purchase (ADR-018)
    // A Transferência launch (method TR, T65) names the two accounts itself; every other launch has neither.
    fromAccountId: integer("from_account_id"),
    toAccountId: integer("to_account_id"),
    // T129: what arrives, when the transfer's two accounts have different currencies (amount_cents is what left); else null.
    toAmountCents: integer("to_amount_cents"),
  },
  (t) => [
    unique("transactions_user_id_id").on(t.userId, t.id), // the target of invoice_transactions' composite foreign key (T187)
    foreignKey({ columns: [t.userId, t.categoryId], foreignColumns: [categories.userId, categories.id] }),
    foreignKey({ columns: [t.userId, t.paymentMethodCode], foreignColumns: [paymentMethods.userId, paymentMethods.code] }),
    foreignKey({ columns: [t.userId, t.fromAccountId], foreignColumns: [accounts.userId, accounts.id] }),
    foreignKey({ columns: [t.userId, t.toAccountId], foreignColumns: [accounts.userId, accounts.id] }),
    check(
      "transactions_transfer",
      sql`(${t.fromAccountId} IS NULL) = (${t.toAccountId} IS NULL) AND (${t.paymentMethodCode} = 'TR') = (${t.fromAccountId} IS NOT NULL) AND (${t.fromAccountId} IS NULL OR ${t.fromAccountId} <> ${t.toAccountId})`,
    ),
    // Only a card takes a negative amount: a refund (estorno), paid at once.
    // is_card_method(user, code): the user's method has kind "card" (0008; per user since 0011)
    check("transactions_to_amount", sql`${t.toAmountCents} IS NULL OR ${t.toAmountCents} > 0`),
    check("transactions_amount_sign", sql`${t.amountCents} > 0 OR (${t.amountCents} < 0 AND is_card_method(${t.userId}, ${t.paymentMethodCode}) AND ${t.installments} = 1)`),
    check("transactions_installments", sql`${t.installments} BETWEEN 1 AND 48 AND (${t.installments} = 1 OR is_card_method(${t.userId}, ${t.paymentMethodCode}))`),
    index("transactions_date").on(t.date),
    index("transactions_user_date").on(t.userId, t.date),
    index("transactions_category_date").on(t.categoryId, t.date),
  ],
);

// Cards (T36, ADR-018). A purchase on a card's method dated from startsOn on gets
// one bill item per parcela; earlier ones were paid as F7 and stay as they are.
export const cards = pgTable(
  "cards",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    userId: userId(),
    name: text("name").notNull(),
    paymentMethodCode: text("payment_method_code").notNull(),
    startsOn: text("starts_on").notNull(),
    accountId: integer("account_id").notNull().unique(), // the card's own account (type card): what the bills owe
    paysWith: text("pays_with").notNull(), // the spending method a bill is paid with
  },
  (t) => [
    unique("cards_user_name").on(t.userId, t.name),
    unique("cards_user_method").on(t.userId, t.paymentMethodCode),
    foreignKey({ columns: [t.userId, t.paymentMethodCode], foreignColumns: [paymentMethods.userId, paymentMethods.code] }),
    foreignKey({ columns: [t.userId, t.paysWith], foreignColumns: [paymentMethods.userId, paymentMethods.code] }),
    foreignKey({ columns: [t.userId, t.accountId], foreignColumns: [accounts.userId, accounts.id] }),
  ],
);

/** A card's bill: the purchases of one month, due the month after. */
export const cardBills = pgTable(
  "card_bills",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    cardId: integer("card_id")
      .notNull()
      .references(() => cards.id),
    month: text("month").notNull(), // "YYYY-MM"
    paidBy: integer("paid_by")
      .unique()
      .references(() => transactions.id, { onDelete: "set null" }), // the DB + F10 payment; deleting it reopens the bill
  },
  (t) => [unique("card_bills_card_month").on(t.cardId, t.month), check("card_bills_month", sql`${t.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`)],
);

/** One parcela of a card purchase, on its bill. */
export const billItems = pgTable(
  "bill_items",
  {
    transactionId: integer("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    installment: integer("installment").notNull(), // k of transactions.installments
    billId: integer("bill_id")
      .notNull()
      .references(() => cardBills.id),
    amountCents: integer("amount_cents").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.transactionId, t.installment] }),
    index("bill_items_bill").on(t.billId),
    check("bill_items_installment", sql`${t.installment} >= 1`),
  ],
);

/**
 * Every transaction as the months count it (ADR-008, ADR-018): on its date, except card purchases with bill
 * items, which count one parcela a month. `accountId` is the account it belongs to: its own (a Transferência),
 * else its method's. Created in 0014_tracking_only.sql.
 */
export const ledgerEntries = pgView("ledger_entries", {
  transactionId: integer("transaction_id").notNull(),
  date: text("date").notNull(),
  categoryId: integer("category_id").notNull(),
  amountCents: integer("amount_cents").notNull(),
  userId: text("user_id").notNull(),
  accountId: integer("account_id").notNull(),
  toAccountId: integer("to_account_id"),
  installment: integer("installment").notNull(),
}).existing();

/**
 * The one rule for what the budget sees (T97, T98): `tracked` when the account, or the account that pays its
 * card, is only tracked; `inBudget` when it is also in EUR, the budget's currency. Created in 0014_tracking_only.sql.
 */
export const accountScope = pgView("account_scope", {
  accountId: integer("account_id").notNull(),
  userId: text("user_id").notNull(),
  tracked: boolean("tracked").notNull(),
  inBudget: boolean("in_budget").notNull(),
}).existing();

/** What Real sums: the ledger's entries of the accounts in the budget (account_scope). */
export const realEntries = pgView("real_entries", {
  transactionId: integer("transaction_id").notNull(),
  date: text("date").notNull(),
  categoryId: integer("category_id").notNull(),
  amountCents: integer("amount_cents").notNull(),
  userId: text("user_id").notNull(),
}).existing();

/**
 * What each transaction moves, and between which accounts: its method's legs, or its own for a
 * Transferência launch (T65). Balances read this. Created in 0009_transfer_launch.sql.
 */
export const accountMoves = pgView("account_moves", {
  transactionId: integer("transaction_id").notNull(),
  date: text("date").notNull(),
  amountCents: integer("amount_cents").notNull(),
  fromAccountId: integer("from_account_id"),
  toAccountId: integer("to_account_id"),
  userId: text("user_id").notNull(),
  toAmountCents: integer("to_amount_cents").notNull(), // what reaches the to account: the transaction's own second amount, else amountCents (T129)
}).existing();

/** Previsto per subgroup and month; no row = nothing planned. */
export const budgetEntries = pgTable(
  "budget_entries",
  {
    userId: userId(),
    categoryId: integer("category_id").notNull(),
    year: integer("year").notNull(),
    month: integer("month").notNull(),
    amountCents: integer("amount_cents").notNull(), // may be negative
    note: text("note"), // the person's note on this cell; a row worth 0 may exist only to hold it
  },
  (t) => [
    primaryKey({ columns: [t.categoryId, t.year, t.month] }),
    foreignKey({ columns: [t.userId, t.categoryId], foreignColumns: [categories.userId, categories.id] }),
    check("budget_entries_month", sql`${t.month} BETWEEN 1 AND 12`),
  ],
);

/** The monthly savings goal of a year (Análise), in cents. No row = no goal. */
export const savingsGoals = pgTable(
  "savings_goals",
  {
    userId: userId(),
    year: integer("year").notNull(),
    cents: integer("cents").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.year] }), check("savings_goals_cents", sql`${t.cents} >= 0`)],
);

/** T128: the value of an investment account at the end of each month, typed by the person. A month without a row carries the one before it. */
export const investmentValues = pgTable(
  "investment_values",
  {
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id),
    year: integer("year").notNull(),
    month: integer("month").notNull(),
    balanceCents: integer("balance_cents").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.year, t.month] }),
    check("investment_values_month", sql`${t.month} BETWEEN 1 AND 12`),
  ],
);

/** T137: the screens whose tour this person has finished or skipped, one row each. No row = the tour shows the first time. */
export const tourSeen = pgTable(
  "tour_seen",
  {
    userId: userId(),
    screen: text("screen").notNull(),
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.screen] })],
);

// Better Auth's four tables (T30, ADR-015), named auth_* to stay apart from the
// bank `accounts`. Object keys are Better Auth's field names; ids are its strings.
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const authUsers = pgTable("auth_users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  language: text("language"), // the person's choice (T96), 'pt-BR' or 'en'; null = follow the browser
  timeZone: text("time_zone"), // IANA name, kept in step with the browser's (T191): the calendar a due date is read in, also outside a request
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [check("auth_users_language", sql`${t.language} IS NULL OR ${t.language} IN ('pt-BR', 'en')`)]);

/** Who may sign in (T70): by GitHub account id, by email, or both. Replaces the one id in GITHUB_ALLOWED_ID. */
export const invites = pgTable(
  "invites",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    githubId: text("github_id").unique(),
    email: text("email").unique(),
    createdAt: createdAt(),
  },
  (t) => [check("invites_who", sql`${t.githubId} IS NOT NULL OR ${t.email} IS NOT NULL`)],
);

export const authSessions = pgTable(
  "auth_sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("auth_sessions_user_id_idx").on(t.userId)],
);

export const authAccounts = pgTable(
  "auth_accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(), // the provider's id for the person: GitHub's account id, Google's `sub`
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("auth_accounts_user_id_idx").on(t.userId)],
);

export const authVerifications = pgTable(
  "auth_verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("auth_verifications_identifier_idx").on(t.identifier)],
);

/** T132, T170: how many reais or dollars one euro is, fetched once a day from the exchange-rate API into every person's rows. Used only to add up Investimentos; empty means no rate. */
export const exchangeRates = pgTable(
  "exchange_rates",
  {
    userId: userId(),
    currency: text("currency").notNull(),
    rate: numeric("rate", { precision: 12, scale: 4 }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(), // T170: when the daily job last fetched it
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.currency] }),
    check("exchange_rates_currency", sql`${t.currency} IN ('BRL', 'USD')`),
    check("exchange_rates_rate", sql`${t.rate} > 0`),
  ],
);

export const closedMonths = pgTable(
  "closed_months",
  {
    userId: text("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
    year: integer("year").notNull(),
    month: integer("month").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.year, t.month] }),
    check("closed_months_month", sql`${t.month} BETWEEN 1 AND 12`),
  ],
);

/** T186: where a document is in its upload. `scanning` is reserved for a malware scanner: v1 goes `validating` to `ready`. */
export const DOCUMENT_STATES = ["pending", "validating", "scanning", "ready", "rejected", "deleting"] as const;

/**
 * T186: a PDF the person uploaded (an invoice or a receipt, T187). The bytes live in object storage under an opaque key,
 * never here, and never under the filename. Only `ready` ones are ever served.
 */
export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userId(),
    storageKey: text("storage_key").notNull().unique(), // opaque: the object is pending/<key> until validated, then ready/<key>
    clientRef: text("client_ref"), // the browser's retry key: the same ref gives back the same document
    filename: text("filename").notNull(), // for display and download only
    mime: text("mime").notNull().default("application/pdf"),
    byteSize: integer("byte_size").notNull(), // declared at init, checked against the object at completion
    sha256: text("sha256").notNull(), // hex, declared at init, checked against the bytes at completion
    state: text("state", { enum: DOCUMENT_STATES }).notNull().default("pending"),
    rejectReason: text("reject_reason"),
    invoiceId: integer("invoice_id"), // T187: the invoice or receipt it belongs to; null until attached, and again once removed from it
    expiresAt: timestamp("expires_at", { withTimezone: true }), // a pending or validating upload not ready by then is abandoned
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("documents_user_id_id").on(t.userId, t.id), // the target of the composite foreign keys (T187)
    foreignKey({ columns: [t.userId, t.invoiceId], foreignColumns: [invoices.userId, invoices.id] }), // no cascade: an invoice's documents are detached or deleted on purpose
    index("documents_invoice").on(t.invoiceId),
    uniqueIndex("documents_user_client_ref").on(t.userId, t.clientRef).where(sql`${t.clientRef} IS NOT NULL`),
    index("documents_user_state").on(t.userId, t.state),
    index("documents_state_expires").on(t.state, t.expiresAt),
    check("documents_state", sql`${t.state} IN ('pending', 'validating', 'scanning', 'ready', 'rejected', 'deleting')`),
    check("documents_mime", sql`${t.mime} = 'application/pdf'`),
    check("documents_size", sql`${t.byteSize} > 0`),
    check("documents_sha256", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
  ],
);

/**
 * T187: something owed or paid that a PDF documents: an invoice (an obligation with an expected amount, maybe a due date) or a
 * receipt (proof of something already paid: no amount owed). It is not a transaction: it never changes a balance, a budget or an
 * actual. The planned association (category, year, month) is a cell of the budget, kept even when that cell is empty or zero.
 */
export const invoices = pgTable(
  "invoices",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    userId: userId(),
    kind: text("kind", { enum: ["invoice", "receipt"] }).notNull(),
    title: text("title").notNull(), // the payee or what it is for
    reference: text("reference"),
    issueDate: text("issue_date"), // "YYYY-MM-DD"
    dueDate: text("due_date"), // a calendar date, read in the person's time zone; a receipt may have none
    expectedCents: integer("expected_cents"), // EUR; required for an invoice, optional for a receipt
    notes: text("notes"),
    categoryId: integer("category_id"), // the planned cell: all three or none
    year: integer("year"),
    month: integer("month"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    settledAt: timestamp("settled_at", { withTimezone: true }), // settled on purpose: nothing more is owed, whatever was paid
    settledReason: text("settled_reason"),
    reminderOffsets: integer("reminder_offsets").array().notNull().default(sql`'{}'`), // T191: days before the due date to remind (7, 3, 1, 0 = the day itself, -1 = a day late); none = no reminder
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("invoices_user_id_id").on(t.userId, t.id),
    foreignKey({ columns: [t.userId, t.categoryId], foreignColumns: [categories.userId, categories.id] }),
    index("invoices_user_due").on(t.userId, t.dueDate),
    index("invoices_cell").on(t.userId, t.categoryId, t.year, t.month),
    check("invoices_kind", sql`${t.kind} IN ('invoice', 'receipt')`),
    check("invoices_expected", sql`(${t.kind} = 'invoice' AND ${t.expectedCents} IS NOT NULL AND ${t.expectedCents} > 0) OR (${t.kind} = 'receipt' AND (${t.expectedCents} IS NULL OR ${t.expectedCents} > 0))`),
    check("invoices_cell_all_or_none", sql`(${t.categoryId} IS NULL) = (${t.year} IS NULL) AND (${t.year} IS NULL) = (${t.month} IS NULL)`),
    check("invoices_cell_range", sql`${t.month} IS NULL OR (${t.month} BETWEEN 1 AND 12 AND ${t.year} BETWEEN 2000 AND 2100)`),
    check("invoices_dates", sql`(${t.issueDate} IS NULL OR ${t.issueDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') AND (${t.dueDate} IS NULL OR ${t.dueDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')`),
    check("invoices_reminder_offsets", sql`${t.reminderOffsets} <@ ARRAY[7, 3, 1, 0, -1]`),
    check("invoices_not_cancelled_and_settled", sql`${t.cancelledAt} IS NULL OR ${t.settledAt} IS NULL`),
  ],
);

/** T191: a reminder the person has read, by the day it came due: one row per (invoice, occurrence), so the count holds across devices. Gone with the invoice. */
export const invoiceReminderReads = pgTable(
  "invoice_reminder_reads",
  {
    userId: userId(),
    invoiceId: integer("invoice_id").notNull(),
    occurrenceDate: text("occurrence_date").notNull(), // "YYYY-MM-DD"
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.invoiceId, t.occurrenceDate] }),
    foreignKey({ columns: [t.userId, t.invoiceId], foreignColumns: [invoices.userId, invoices.id] }).onDelete("cascade"),
    check("invoice_reminder_reads_date", sql`${t.occurrenceDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`),
  ],
);

/** T194: a dashboard alert the person has read. The alert itself is derived; its key says which one and for which period. */
export const notificationReads = pgTable(
  "notification_reads",
  {
    userId: userId(),
    key: text("key").notNull(), // "category-12:over:2027-01", "bill-5", "account-3:2027-01"
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

/** T187: a transaction that pays (part of) an invoice, or is the proof a receipt documents (0 allocated). Gone with either one. */
export const invoiceTransactions = pgTable(
  "invoice_transactions",
  {
    userId: userId(),
    invoiceId: integer("invoice_id").notNull(),
    transactionId: integer("transaction_id").notNull(),
    allocatedCents: integer("allocated_cents").notNull(),
    requestId: uuid("request_id"), // T190: the form's key when a payment is created with its link; the same key never makes a second transaction
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.invoiceId, t.transactionId] }),
    uniqueIndex("invoice_transactions_user_request").on(t.userId, t.requestId).where(sql`${t.requestId} IS NOT NULL`),
    foreignKey({ columns: [t.userId, t.invoiceId], foreignColumns: [invoices.userId, invoices.id] }).onDelete("cascade"),
    foreignKey({ columns: [t.userId, t.transactionId], foreignColumns: [transactions.userId, transactions.id] }).onDelete("cascade"),
    index("invoice_transactions_transaction").on(t.transactionId),
    check("invoice_transactions_allocated", sql`${t.allocatedCents} >= 0`),
  ],
);
