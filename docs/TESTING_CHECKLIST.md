# Testing checklist

## Automated (39 tests)
```bash
createdb bhookzy_test                         # any empty database whose NAME CONTAINS "test"
TEST_DATABASE_URL=postgres://USER:PASS@localhost:5432/bhookzy_test TEST_DATABASE_SSL=disable npm test
```
**The tests erase the whole database they connect to**, so the runner refuses any database name without "test" in it. Never point it at your live database.
Covers: private cost never in the public menu · server pricing & coupon rules · order creation + WhatsApp text · idempotency (double-tap) · 10 parallel identical submits → 1 order · price/total tampering rejected · validation (phone, address, empty cart) · closed shop / out-of-stock · order tracking privacy · admin login, lockout, CSRF · status workflow · analytics reconcile to the rupee · CSV/Excel export · restaurant/menu CRUD, uploads, coupons, zones, settings · manager scoping · audit log.

## Manual — customer site (phone and desktop)
- [ ] Home loads with your branding; restaurant cards, categories, search and filters work
- [ ] Add / increase / decrease items; cart survives a page refresh
- [ ] Item with Half/Full, spice and add-ons: totals correct
- [ ] Adding an item from a **different** restaurant asks to replace the bag
- [ ] Coupon: valid code applies; invalid / below-minimum / expired shows a clear message
- [ ] **Empty cart** → Checkout blocked with a message
- [ ] **Invalid phone** (e.g. 12345) → inline error; **missing address / house** → inline error
- [ ] **Out-of-stock** dish cannot be added (shown as unavailable); turn one off in Admin and refresh to check
- [ ] Place order → order ID shown with "Awaiting Owner Confirmation" (never "confirmed")
- [ ] WhatsApp opens to **+91 91100 62453** with: brand, order ID, name, phone, address, landmark, items (qty/portion/spice/add-ons/prices), subtotal, discount, delivery, total, payment method, date/time, restaurant
- [ ] WhatsApp blocked/unavailable → "Open WhatsApp again" / copy-message fallback appears
- [ ] **Double-click** "Place order" or refresh after ordering → still exactly **one** order
- [ ] **Network off** while ordering → clear error, cart kept, no duplicate when retried
- [ ] My Orders / Track order (ID + phone) shows status changes made in Admin
- [ ] Shop "Temporarily closed" or outside hours → ordering disabled with the message you set
- [ ] Price shown at checkout equals the order total in Admin (edit prices in the browser console — the server still charges the real price)

## Manual — admin
- [ ] `/admin` shows only the sign-in form when signed out; wrong password → generic error; 5 wrong tries → temporary lock
- [ ] Sign in → Dashboard shows real numbers (zero if no orders — never sample data)
- [ ] New order appears (chip + optional sound) within ~15 s; **Confirm**; full status flow; **Cancel** needs a reason
- [ ] COD "Mark delivered" asks about cash; UPI order: **Send UPI request**, then Payment → Paid
- [ ] Orders: search by ID / name / phone, filter by status, payment, restaurant, dates; **Print invoice**
- [ ] Sales & Reports: date presets + custom range; CSV and Excel downloads open correctly; figures match the Dashboard
- [ ] Menu: add / edit / hide / out-of-stock a dish, upload a photo, reorder, bulk actions → changes show on the website within ~1 min
- [ ] Customer site never shows ingredient cost (view-source / Network tab on `/api/menu`)
- [ ] Restaurants: edit hours, pause ordering, deactivate; one with orders **cannot** be deleted
- [ ] Coupons: create (flat / %), expiry, usage limit → applies at checkout
- [ ] Settings: change footer / banner / delivery charge → visible on the site
- [ ] Team: create a Restaurant manager → they see only their kitchen's orders/menu/sales and **no** Coupons/Customers/Team/Settings; opening those APIs returns 403
- [ ] Sign out, then press Back → asks to sign in again; `/api/admin/orders` in a private window → 401
