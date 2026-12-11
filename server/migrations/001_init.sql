-- Pasal: one shop. Money is bigint paisa everywhere. Stock changes only through stock_moves.

CREATE TABLE shop (
  id              smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  name            text NOT NULL,
  tagline         text NOT NULL DEFAULT '',
  address         text NOT NULL DEFAULT 'Kathmandu',
  pan             text NOT NULL DEFAULT '',
  opening_cash    bigint NOT NULL DEFAULT 500000 CHECK (opening_cash >= 0),
  return_days     integer NOT NULL DEFAULT 15 CHECK (return_days BETWEEN 0 AND 365),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE staff (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  phone           text,
  role            text NOT NULL CHECK (role IN ('admin', 'manager', 'cashier')),
  pin_hash        text NOT NULL,
  active          boolean NOT NULL DEFAULT true,
  failed_pins     integer NOT NULL DEFAULT 0,
  locked_until    timestamptz,
  last_active_at  timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash      text PRIMARY KEY,
  staff_id        uuid NOT NULL REFERENCES staff(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  last_seen_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_staff ON sessions(staff_id);

CREATE SEQUENCE product_shoes_seq;
CREATE SEQUENCE product_clothing_seq;

CREATE TABLE products (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code            text NOT NULL UNIQUE,
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind            text NOT NULL CHECK (kind IN ('shoes', 'clothing')),
  price           bigint NOT NULL CHECK (price > 0),
  cost            bigint CHECK (cost >= 0),
  sizes           text[] NOT NULL CHECK (cardinality(sizes) BETWEEN 1 AND 20),
  barcode         text UNIQUE,
  has_photo       boolean NOT NULL DEFAULT false,
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE product_photos (
  product_id      uuid PRIMARY KEY REFERENCES products(id),
  mime            text NOT NULL CHECK (mime IN ('image/webp', 'image/jpeg', 'image/png')),
  data            bytea NOT NULL CHECK (octet_length(data) <= 1048576),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE colours (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id      uuid NOT NULL REFERENCES products(id),
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  hex             text NOT NULL CHECK (hex ~ '^#[0-9a-fA-F]{6}$'),
  position        integer NOT NULL DEFAULT 0,
  UNIQUE (product_id, name)
);

-- One row per product × colour × size. on_hand is kept in step with stock_moves by the server
-- inside the same transaction, and checked by verify_stock().
CREATE TABLE variants (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id      uuid NOT NULL REFERENCES products(id),
  colour_id       uuid NOT NULL REFERENCES colours(id),
  size            text NOT NULL,
  on_hand         integer NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  UNIQUE (colour_id, size)
);
CREATE INDEX variants_product ON variants(product_id);

CREATE TABLE customers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  phone           text UNIQUE,
  area            text NOT NULL DEFAULT '',
  note            text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- The shop has one cash drawer. A shift runs from the first sale of the day to cash down.
CREATE TABLE shifts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id        uuid NOT NULL REFERENCES staff(id), -- who opened it
  closed_by       uuid REFERENCES staff(id),
  opened_at       timestamptz NOT NULL DEFAULT now(),
  opening_cash    bigint NOT NULL CHECK (opening_cash >= 0),
  closed_at       timestamptz,
  expected_cash   bigint,
  counted_cash    bigint CHECK (counted_cash >= 0),
  denominations   jsonb,
  handed_to       uuid REFERENCES staff(id),
  handed_over     bigint CHECK (handed_over >= 0),
  kept_for_next   bigint CHECK (kept_for_next >= 0),
  note            text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX shifts_one_open ON shifts((true)) WHERE closed_at IS NULL;

CREATE SEQUENCE bill_no_seq START 1001;

CREATE TABLE sales (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_no         integer NOT NULL UNIQUE DEFAULT nextval('bill_no_seq'),
  customer_id     uuid REFERENCES customers(id),
  staff_id        uuid NOT NULL REFERENCES staff(id),
  shift_id        uuid NOT NULL REFERENCES shifts(id),
  subtotal        bigint NOT NULL CHECK (subtotal >= 0),
  discount        bigint NOT NULL DEFAULT 0 CHECK (discount >= 0 AND discount <= subtotal),
  total           bigint NOT NULL CHECK (total = subtotal - discount),
  vat             bigint NOT NULL CHECK (vat >= 0),
  method          text NOT NULL CHECK (method IN ('cash', 'esewa', 'fonepay', 'card')),
  cash_received   bigint CHECK (cash_received >= 0),
  discount_approved_by uuid REFERENCES staff(id),
  idempotency_key uuid UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sales_created ON sales(created_at DESC);
CREATE INDEX sales_customer ON sales(customer_id);

CREATE TABLE sale_lines (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id         uuid NOT NULL REFERENCES sales(id),
  line_no         integer NOT NULL,
  variant_id      uuid NOT NULL REFERENCES variants(id),
  quantity        integer NOT NULL CHECK (quantity > 0),
  unit_price      bigint NOT NULL CHECK (unit_price >= 0),
  gross           bigint NOT NULL CHECK (gross = quantity * unit_price),
  discount_share  bigint NOT NULL CHECK (discount_share >= 0),
  net             bigint NOT NULL CHECK (net = gross - discount_share),
  returned_qty    integer NOT NULL DEFAULT 0 CHECK (returned_qty BETWEEN 0 AND quantity),
  UNIQUE (sale_id, line_no)
);

CREATE SEQUENCE credit_note_seq START 1;

CREATE TABLE returns (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  credit_no       integer NOT NULL UNIQUE DEFAULT nextval('credit_note_seq'),
  sale_id         uuid NOT NULL REFERENCES sales(id),
  staff_id        uuid NOT NULL REFERENCES staff(id),
  shift_id        uuid NOT NULL REFERENCES shifts(id),
  approved_by     uuid REFERENCES staff(id),
  returned_value  bigint NOT NULL CHECK (returned_value >= 0),
  given_value     bigint NOT NULL CHECK (given_value >= 0),
  -- positive: money back to the customer; negative: customer pays the difference
  balance         bigint NOT NULL CHECK (balance = returned_value - given_value),
  refund_vat      bigint NOT NULL DEFAULT 0,
  method          text NOT NULL CHECK (method IN ('cash', 'esewa', 'fonepay', 'card')),
  reason          text NOT NULL DEFAULT '',
  idempotency_key uuid UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE return_lines (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id       uuid NOT NULL REFERENCES returns(id),
  sale_line_id    uuid NOT NULL REFERENCES sale_lines(id),
  quantity        integer NOT NULL CHECK (quantity > 0),
  amount          bigint NOT NULL CHECK (amount >= 0),
  restock         boolean NOT NULL DEFAULT true
);

CREATE TABLE exchange_lines (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id       uuid NOT NULL REFERENCES returns(id),
  variant_id      uuid NOT NULL REFERENCES variants(id),
  quantity        integer NOT NULL CHECK (quantity > 0),
  unit_price      bigint NOT NULL CHECK (unit_price >= 0),
  amount          bigint NOT NULL CHECK (amount >= 0)
);

CREATE TABLE stock_receipts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  received_on     date NOT NULL,
  reference       text NOT NULL DEFAULT '',
  note            text NOT NULL DEFAULT '',
  staff_id        uuid NOT NULL REFERENCES staff(id),
  items           integer NOT NULL CHECK (items > 0),
  value_at_cost   bigint,
  idempotency_key uuid UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- The stock ledger. Append only: every change to on_hand has exactly one row here.
CREATE TABLE stock_moves (
  id              bigserial PRIMARY KEY,
  variant_id      uuid NOT NULL REFERENCES variants(id),
  delta           integer NOT NULL CHECK (delta <> 0),
  before_qty      integer NOT NULL CHECK (before_qty >= 0),
  after_qty       integer NOT NULL CHECK (after_qty >= 0 AND after_qty = before_qty + delta),
  kind            text NOT NULL CHECK (kind IN
                    ('stock_in', 'sale', 'return', 'exchange_in', 'exchange_out', 'correction')),
  sale_id         uuid REFERENCES sales(id),
  return_id       uuid REFERENCES returns(id),
  receipt_id      uuid REFERENCES stock_receipts(id),
  unit_cost       bigint,
  note            text NOT NULL DEFAULT '',
  staff_id        uuid NOT NULL REFERENCES staff(id),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_moves_variant ON stock_moves(variant_id, id DESC);
CREATE INDEX stock_moves_created ON stock_moves(created_at DESC);

CREATE TABLE audit_log (
  id              bigserial PRIMARY KEY,
  staff_id        uuid REFERENCES staff(id),
  action          text NOT NULL,
  entity          text NOT NULL,
  entity_id       text,
  data            jsonb NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- History is never edited or deleted, by anyone, including the app.
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;

CREATE TRIGGER stock_moves_append_only BEFORE UPDATE OR DELETE ON stock_moves
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER sales_append_only BEFORE UPDATE OR DELETE ON sales
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER returns_append_only BEFORE UPDATE OR DELETE ON returns
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER truncate_guard_moves BEFORE TRUNCATE ON stock_moves
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

-- on_hand may only change together with a ledger row written in the same transaction.
CREATE FUNCTION check_on_hand_matches_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last_after integer;
BEGIN
  IF NEW.on_hand IS DISTINCT FROM OLD.on_hand THEN
    SELECT after_qty INTO last_after FROM stock_moves WHERE variant_id = NEW.id ORDER BY id DESC LIMIT 1;
    IF last_after IS DISTINCT FROM NEW.on_hand THEN
      RAISE EXCEPTION 'stock for variant % changed without a ledger entry', NEW.id USING ERRCODE = 'P0002';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION check_new_variant_empty() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.on_hand <> 0 THEN
    RAISE EXCEPTION 'new stock must be added through the ledger' USING ERRCODE = 'P0002';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER variants_start_empty BEFORE INSERT ON variants
  FOR EACH ROW EXECUTE FUNCTION check_new_variant_empty();

CREATE TRIGGER variants_on_hand_ledger BEFORE UPDATE OF on_hand ON variants
  FOR EACH ROW EXECUTE FUNCTION check_on_hand_matches_ledger();

-- Returns variants whose on_hand differs from the sum of their ledger (should be none).
CREATE VIEW stock_drift AS
  SELECT v.id, v.on_hand, COALESCE(SUM(m.delta), 0)::integer AS ledger
  FROM variants v LEFT JOIN stock_moves m ON m.variant_id = v.id
  GROUP BY v.id HAVING v.on_hand <> COALESCE(SUM(m.delta), 0);
