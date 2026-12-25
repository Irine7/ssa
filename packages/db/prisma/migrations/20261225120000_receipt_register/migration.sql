CREATE TABLE receipt_registers (
  account TEXT PRIMARY KEY,
  entries JSONB NOT NULL DEFAULT '[]',
  holds JSONB NOT NULL DEFAULT '[]'
);
