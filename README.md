# Pasal

Store manager for one shoe and clothing shop in Kathmandu. Prices in NPR with 13% VAT
included, exact stock for every size and colour, and a till that works on a desktop or a phone.

## What it does

| Screen             | Who                                             | What                                                                                                     |
| ------------------ | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Home               | Admin, manager                                  | Sales today, cash expected in the drawer, sizes running low, latest bills, who is on shift               |
| Sell               | Everyone                                        | Scan or tap a product, pick colour and size, discount, cash/eSewa/Fonepay/card, change, printable bill   |
| Returns            | Everyone (cashiers need a manager or admin PIN) | Find the bill, refund or exchange per item; refunds are exactly what was paid after the bill discount    |
| Cash down          | Everyone                                        | Count the notes, see expected vs counted, hand over and keep opening cash for tomorrow                   |
| Stock              | Admin, manager                                  | Count per size and colour, low/out at a glance, full history per box, corrections with a reason          |
| Add stock          | Admin, manager                                  | Type how many arrived per box, see before → after, the whole delivery saves at once                      |
| Add product / Snap | Admin                                           | Photo with background removal, brightening and square crop in the browser; colour guessed from the photo |
| Customers          | Admin, manager                                  | Visits, total spent, usual sizes, bills                                                                  |
| Staff & roles      | Admin                                           | Add employees with Admin, Manager or Cashier roles and a 4-digit PIN                                     |

## How the numbers stay right

- **Money is whole paisa** everywhere (`bigint` in Postgres, integers in code). No floats.
- **VAT** is the 13/113 part of a VAT-inclusive amount, rounded half up.
- **Bill discounts** are shared across lines by price with exact largest-remainder rounding, so
  every item has a paid amount and returning all of them gives back exactly the bill total.
  Example from the design: Rs 200 off Rs 7,400 makes one T-shirt Rs 729.73, not Rs 750.
- **Stock ledger.** Every change is a row in `stock_moves` with the count before and after, who
  and why. Database triggers refuse any edit or delete of history, refuse a count that changes
  without a ledger row, and refuse negative stock. Corrections add a row; nothing is deleted.
- **Concurrency.** Sizes are locked in a fixed order inside one transaction, so two tills
  selling the last pair cannot both succeed. Sales, returns and deliveries carry an
  idempotency key, so a double tap or a retry never sells twice.
- **Cash drawer.** One drawer per shop; expected cash = opening + cash sales − cash refunds +
  cash paid on exchanges.

## Security

- PIN login per person. Five wrong PINs lock that person for 15 minutes; log-in is also rate
  limited per IP. PINs are stored with scrypt, sessions are random tokens stored hashed, in an
  `HttpOnly`, `SameSite=Strict` cookie.
- Roles are checked on the server for every request. Cashier discounts over Rs 100 and all
  cashier returns need a manager or admin to enter their own PIN on the same screen.
- Every state change needs the `X-Pasal` header (cross-site requests cannot send it), plus a
  strict Content Security Policy. Every change is written to an append-only `audit_log`.
- No secrets are in this repository. Configuration comes from environment variables.

## Run it locally

Needs Node 22 and Postgres 16+.

```bash
npm ci
createdb pasal                         # or any Postgres; set DATABASE_URL
npm run build -w shared
npm run seed                           # migrations + demo shop
npm run dev                            # API on :3000, web on :5173
```

Demo PINs after `npm run seed` (local only): Ram (admin) 2468, Mina (manager) 1357,
Anita (cashier) 1470, Sunil (cashier) 2580. A deployed demo sets its own PINs with the
`SEED_PIN_RAM`, `SEED_PIN_MINA`, `SEED_PIN_ANITA` and `SEED_PIN_SUNIL` variables.

With no staff in the database and no demo seed, the first visit asks for the shop name and
creates the admin.

Tests: `npm test` (needs Postgres; the API tests use `TEST_DATABASE_URL`, default
`postgres://pasal:pasal@localhost:5432/pasal_test`, and recreate its schema).

## Deploy (free)

Same setup as the IMS test: **Neon** Postgres, **Render** free web service, **Cloudflare**
in front on your own domain.

1. Neon: create a project `pasal` and copy its connection string.
2. Render: New → Blueprint → this repository. Paste the Neon string as `DATABASE_URL`.
   `render.yaml` builds with `npm run build`, runs migrations on start, and adds the demo
   shop to an empty database (`SEED_DEMO`). Set the `SEED_PIN_*` variables first.
3. Cloudflare: deploy `deploy/cloudflare/worker.js` as Worker `pasal` with `ORIGIN` set to
   the Render URL and the custom domain `pasal.chetansingh.com.np`
   (`cd deploy/cloudflare && npx wrangler deploy`).

Render's free plan sleeps after 15 idle minutes; the Worker shows a short "starting up"
page while it wakes. Neon keeps point-in-time history (restore to any moment in the last
day on the free plan); for a real shop, add a paid plan or a nightly `pg_dump`.

## Layout

```
shared/   money, VAT, discount sharing, roles, sizes, BS dates (used by server and web)
server/   Fastify API, SQL migrations, seed, API tests
web/      React app (Vite); photo clean-up runs in the browser with onnxruntime-web
deploy/   Cloudflare Worker front door
```

The photo model is U²-Net (`u2netp`, Apache-2.0), served from this app.
