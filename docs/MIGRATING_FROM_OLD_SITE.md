# Bringing data over from the old site

The old page kept **everything in the browser's localStorage** — so each person's orders live only on *their* device. The only device that has your real history is the **browser you used as owner** (orders placed on that device, menu edits, photos you uploaded). Nothing else can be recovered.

Your 270 dishes are already loaded from the original catalogue. Importing is only needed for:
- orders/customers/reviews saved in the owner browser,
- menu edits made in the old admin (prices, stock, new dishes, uploaded photos).

## Step 1 — export from the old site (in the same browser you used before)
1. Open the **old** page (the original `index.html`, same address as before) in that browser.
2. Press **F12 → Console**, paste this, press Enter (it copies the data to your clipboard):
```js
copy(JSON.stringify({
  menu:    JSON.parse(localStorage.getItem('bhookzy_menu_catalog_v9_270')  || 'null'),
  orders:  JSON.parse(localStorage.getItem('bhookzy_orders_db_v3')         || '[]'),
  users:   JSON.parse(localStorage.getItem('bhookzy_users_db_v3')          || '[]'),
  reviews: JSON.parse(localStorage.getItem('bhookzy_reviews_db_v3')        || '[]')
}))
```
3. Paste the clipboard into a new file named `legacy-export.json` (keep it private — it contains customer phone numbers).

## Step 2 — preview, then import
```bash
node server/scripts/import-legacy.js legacy-export.json --dry-run   # shows what would happen, saves nothing
node server/scripts/import-legacy.js legacy-export.json             # imports
```
Run it where `DATABASE_URL` points at your database (on a host: open its shell, upload the file).

## What the importer does
- **Orders** are added with their original date, items, totals and delivery address; matched to a restaurant by dish name. Status is mapped (Delivered / Cancelled / Confirmed; everything else becomes **New**). **Payments are left "Pending"** — it never marks anything paid. Totals that don't add up are recalculated and noted in the order's internal notes.
- **Customers** are created from your orders and the old "users" list.
- **Reviews** are added as *waiting for approval* (the two demo testimonials from the old page are skipped).
- **Menu edits:** changed prices/stock/photos are applied **only where the dish hasn't been edited in the new admin**; dishes you added in the old admin are created; photos you uploaded are converted and stored.
- Safe to re-run: orders already imported are skipped; nothing is duplicated; failures roll everything back.

Old "Pending" orders will show as **New** in Admin → Orders — open and cancel/complete them so the "needs action" count stays meaningful.
