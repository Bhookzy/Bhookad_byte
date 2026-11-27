# Setup guide

## 1. What you need
- **Node.js 20 or newer** (22 recommended) — https://nodejs.org
- **A PostgreSQL database.** Easiest: a free hosted one — **Supabase** or **Neon** (both give you a `DATABASE_URL`). Or install Postgres locally.

## 2. Run it on your computer
```bash
npm install
cp .env.example .env
```
Edit `.env`:
```
DATABASE_URL=postgres://USER:PASSWORD@HOST:5432/DBNAME
DATABASE_SSL=auto          # use "disable" for a Postgres on your own computer
NODE_ENV=development
PORT=3000
```
Then:
```bash
npm run create-admin       # asks for e-mail, name and a password (hidden). Min 10 chars, letters + a number.
npm start
```
Open **http://localhost:3000** (shop) and **http://localhost:3000/admin** (dashboard).

On the very first start the app creates all tables and loads your 270 dishes, 3 kitchens, delivery areas and two starter coupons. This happens once; it never re-loads dishes you later delete.

### Using Supabase or Neon
1. Create a project → copy the **connection string (URI)**.
2. Put it in `DATABASE_URL`. Keep `DATABASE_SSL=auto` (encryption is switched on automatically for non-local hosts).
3. Supabase tip: if your host only supports IPv4 use the **pooler** connection string from the dashboard.
4. Only the *server* uses this string. It is never sent to the browser. The app does not use Supabase's browser keys or "service-role" key at all.

## 3. Create the first admin securely
Choose **one**:
- **With a shell (recommended):** `npm run create-admin` — the password is typed at a hidden prompt, hashed with scrypt, and stored only as a hash.
- **Host without a shell (some PaaS):** set `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD`, deploy once, sign in, then **delete both variables**. (They are ignored once any admin exists.)

There are **no default or hard-coded credentials** anywhere. Additional staff: Admin → Team → *Add team member*.

## 4. Settings you should check on day one (Admin → Settings)
- **Business & contact** — name, phone, address; **WhatsApp order number** (pre-set to 919110062453).
- **Delivery & service** — accepting orders, opening hours, delivery charge/threshold, delivery areas. "Temporarily closed" stops new orders instantly.
- **Payments** — Cash on Delivery / UPI-via-WhatsApp toggles and *your UPI ID* (private; never shown on the website).
- **Website look** — logo, hero text/image, announcement banner. **Restaurants** page — each kitchen's logo, hours, min order and delivery rules.
- Reviews → the two starter testimonials came from your old page. Hide or delete them if they are not real customers' words.

## 5. How an order flows
1. Customer builds a cart; the **server** prices it (coupon, delivery fee, minimum order, opening hours, stock).
2. On "Place order" the order is **saved first** (status *New — awaiting owner confirmation*), then WhatsApp opens with the full message (order ID, customer, address, items, totals, payment method, time). A "Open WhatsApp again" button is shown if WhatsApp doesn't open.
3. You see it in **Admin → Orders** (new-order chip, optional sound, 15-second auto-refresh). Confirm → Preparing → Ready → Out for delivery → Delivered, or Cancel with a reason.
4. **Payments are recorded by you.** Cash: marking *Delivered* asks whether cash was received. UPI: use *Send UPI request* to WhatsApp the customer your UPI ID/QR, then set Payment → *Paid*. Nothing is ever marked paid automatically.
5. The customer sees "Awaiting Owner Confirmation" until you confirm — the site never claims an order is confirmed on its own.

## 6. Reading the sales numbers
Every number is labelled and kept separate (Admin → Dashboard → "How every number is calculated"): *All orders placed* ≠ *Delivered sales* ≠ *Collected*. **Estimated margin is not profit** — it ignores rent, staff, packaging, gas and tax. Cancelled orders are never in sales. Ingredient cost is entered per dish/size (🔒) and is visible only to signed-in admins.

## 7. Multi-restaurant
Admin → Restaurants: add/edit kitchens (logo, cover, hours, min order, delivery charge, prep time, pause ordering, feature, reorder). Menu & Dishes: per-restaurant categories and dishes with MRP, selling price, private cost, Half/Full sizes, add-ons, spice options, prep time, stock, bestseller/featured and ordering. A restaurant with order history can only be **deactivated**, never deleted. Team → add a **Restaurant manager** and tick the kitchens they may see: they get orders, menu and sales for those kitchens only.

## 8. Razorpay later (not active now)
The database already has `payments.method = 'razorpay'`, `provider`, `provider_ref` and `amount_received`. To switch it on you would add a small server route that (1) creates a Razorpay order for an existing order's server-side total, (2) verifies the payment signature / webhook with `RAZORPAY_KEY_SECRET` on the server, and (3) only then sets `payments.status = 'paid'`. The browser must never decide that a payment succeeded.

## 9. Housekeeping
- **Backups:** turn on automatic backups in Supabase/Neon/Render. Also run `pg_dump "$DATABASE_URL" > backup.sql` before big changes.
- **Photos** are stored (resized, WebP) inside the database so they survive redeploys on hosts with temporary disks.
- **Forgot the admin password?** Another owner can reset it under Team, or run `npm run create-admin` to add a new owner on the server.
