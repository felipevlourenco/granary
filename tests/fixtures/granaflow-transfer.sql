-- Synthetic source rows for the Granaflow web schema through migration 0031.
INSERT INTO auth_users (id, name, email, language, time_zone) VALUES
  ('synthetic-amber', 'Fixture Amber', 'amber@example.invalid', 'en', 'Europe/Amsterdam'),
  ('synthetic-blue', 'Fixture Blue', 'blue@example.invalid', 'pt-BR', 'UTC');
INSERT INTO auth_sessions (id, expires_at, token, user_id)
  VALUES ('fixture-session', '2030-01-01', 'fixture-session-excluded', 'synthetic-amber');

INSERT INTO accounts (id, user_id, name, type, currency, opening_balance_cents, opening_date, archived_at)
VALUES
  (101, 'synthetic-amber', 'Amber bank', 'account', 'EUR', 100000, '2026-01-01', NULL),
  (102, 'synthetic-amber', 'Amber foreign', 'account', 'BRL', 0, '2026-01-01', '2026-04-01'),
  (103, 'synthetic-amber', 'Amber card', 'card', 'EUR', 0, '2026-01-01', NULL),
  (104, 'synthetic-amber', 'Amber investment', 'investment', 'USD', 0, '2026-01-01', NULL),
  (105, 'synthetic-amber', 'Amber empty', 'cash', 'EUR', 0, '2026-01-01', NULL),
  (201, 'synthetic-blue', 'Blue bank', 'account', 'EUR', 45000, '2026-01-01', NULL);
INSERT INTO category_groups (id, user_id, name, sort_order) VALUES
  (11, 'synthetic-amber', 'Amber categories', 1), (21, 'synthetic-blue', 'Blue categories', 1);
INSERT INTO categories (id, user_id, group_id, code, name, kind, sort_order, role) VALUES
  (11, 'synthetic-amber', 11, 'EXP', 'Fixture spending', 'expense', 1, NULL),
  (12, 'synthetic-amber', 11, 'MOVE', 'Foreign exchange', 'transfer', 2, NULL),
  (13, 'synthetic-amber', 11, 'F10', 'Card settlement', 'expense', 3, 'card_bill_payment'),
  (21, 'synthetic-blue', 21, 'EXP', 'Blue spending', 'expense', 1, NULL);
INSERT INTO payment_methods (code, user_id, name, kind, from_account_id) VALUES
  ('DB', 'synthetic-amber', 'Debit', 'spend', 101), ('TR', 'synthetic-amber', 'Transfer', 'transfer', NULL),
  ('CC', 'synthetic-amber', 'Credit', 'card', 103), ('DB', 'synthetic-blue', 'Blue debit', 'spend', 201);
INSERT INTO transactions (id, user_id, date, description, amount_cents, category_id, payment_method_code, installments, from_account_id, to_account_id, to_amount_cents)
VALUES
  (11, 'synthetic-amber', '2026-01-05', 'Debit invoice payment', 1200, 11, 'DB', 1, NULL, NULL, NULL),
  (12, 'synthetic-amber', '2026-01-05', 'Foreign exchange', 15000, 12, 'TR', 1, 101, 102, 92400),
  (13, 'synthetic-amber', '2026-01-17', 'Card instalments', 4000, 11, 'CC', 2, NULL, NULL, NULL),
  (14, 'synthetic-amber', '2026-02-05', 'Card bill paid', 2000, 13, 'DB', 1, NULL, NULL, NULL),
  (21, 'synthetic-blue', '2026-01-05', 'Blue private transaction', 1000, 21, 'DB', 1, NULL, NULL, NULL);
INSERT INTO cards (id, user_id, name, payment_method_code, starts_on, account_id, pays_with)
VALUES (31, 'synthetic-amber', 'Fixture card', 'CC', '2026-01-01', 103, 'DB');
INSERT INTO card_bills (id, card_id, month, paid_by)
VALUES (41, 31, '2026-02', 14), (42, 31, '2026-03', NULL);
INSERT INTO bill_items (transaction_id, installment, bill_id, amount_cents)
VALUES (13, 1, 41, 2000), (13, 2, 42, 2000);
INSERT INTO budget_entries (user_id, category_id, year, month, amount_cents, note)
VALUES ('synthetic-amber', 11, 2026, 1, 5600, 'Fixture budget note');
INSERT INTO investment_values (account_id, year, month, balance_cents)
VALUES (104, 2026, 1, 22000), (104, 2026, 3, 24500);
INSERT INTO exchange_rates (user_id, currency, rate)
VALUES ('synthetic-amber', 'BRL', 6.1600);
INSERT INTO closed_months (user_id, year, month) VALUES ('synthetic-amber', 2026, 1);
INSERT INTO savings_goals (user_id, year, cents) VALUES ('synthetic-amber', 2026, 10000);
INSERT INTO invoices (id, user_id, kind, title, due_date, expected_cents, reminder_offsets)
VALUES (51, 'synthetic-amber', 'invoice', 'Synthetic merchant invoice', '2026-02-08', 3200, ARRAY[0]);
INSERT INTO invoice_transactions (user_id, invoice_id, transaction_id, allocated_cents)
VALUES ('synthetic-amber', 51, 11, 1200);
INSERT INTO invoice_reminder_reads (user_id, invoice_id, occurrence_date)
VALUES ('synthetic-amber', 51, '2026-02-08');
