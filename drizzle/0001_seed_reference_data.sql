-- Reference data (T21). Opening balances and date are set by the import (T23).
INSERT INTO "accounts" ("id", "slug", "name", "opening_balance_cents", "opening_date") VALUES
  (1, 'contaCorrente', 'Conta Corrente', 0, '2026-01-01'),
  (2, 'contaConjunta', 'Conta Conjunta', 0, '2026-01-01'),
  (3, 'cartaoCredito', 'Cartão de Crédito', 0, '2026-01-01'),
  (4, 'investimento', 'Investimento', 0, '2026-01-01');
--> statement-breakpoint
-- Which balance each payment method moves, from the monthly sheets' balance formulas.
INSERT INTO "payment_methods" ("code", "name", "from_account_id", "to_account_id") VALUES
  ('DP', 'Depósito', NULL, 1),
  ('DB', 'Débito', 1, NULL),
  ('CH', 'Cheque', 1, NULL),
  ('IV', 'Investimento', 1, 4),
  ('SQ', 'Saque', 1, 2),
  ('RD', 'Recibo em dinheiro', NULL, 2),
  ('DI', 'Dinheiro', 2, NULL),
  ('CC', 'Cartão de crédito', NULL, 3),
  ('PC', 'Parcelamento no cartão de crédito', NULL, 3);
