# Security review

## Problems found in the original single-file site
| # | Problem | Status now |
|---|---|---|
| 1 | Admin **ID and password were written in the page's JavaScript** (`ADMIN_CREDENTIALS`) — anyone could read them with View Source | **Removed.** Admin login is checked on the server against a scrypt password hash. **Treat the old password as public and stop using it anywhere.** |
| 2 | "Owner mode" switched on with a URL parameter (`?owner=…`) and a `localStorage` flag | **Removed.** Access needs a server-side session cookie; URL/localStorage flags grant nothing. |
| 3 | Dish **ingredient cost and margin were in the page data** — visible to every customer | **Never sent.** The public API strips cost; a test fails the build if "cost" ever appears in `/api/menu`. |
| 4 | Prices were calculated in the browser and could be edited in DevTools | **Server re-prices every order** from the database (variants, add-ons, coupon, delivery, minimums). Tampered totals/prices are ignored or rejected (`PRICE_CHANGED`). |
| 5 | Orders, customers, menu edits lived only in each visitor's `localStorage` (lost, editable, not private) | Stored in PostgreSQL. `localStorage` is used only for the temporary cart and a "my orders" device token. |
| 6 | Order created only by opening WhatsApp — no record if WhatsApp failed; double taps = duplicate orders | Order is **saved first**, then WhatsApp opens. Idempotency key + 3-minute duplicate guard + per-phone rate limit. |
| 7 | HTML built from user text without escaping (XSS risk) | All dynamic text is escaped; strict **Content-Security-Policy** (admin: no inline scripts at all); server also strips control characters and limits lengths. |

## How the new system is protected
- **Authentication:** passwords hashed with scrypt; session token is random, stored **only as a SHA-256 hash**; cookie is `HttpOnly`, `SameSite=Strict`, `Secure` in production; 12-hour idle timeout, 7-day maximum; changing a password signs out other devices.
- **Brute force:** 5 failed sign-ins per account and 25 per IP per 15 minutes lock sign-in (stored in the database, so it survives restarts); plus per-IP rate limiting. Login errors never reveal whether an e-mail exists.
- **CSRF:** every state-changing admin request must come from your own origin (Origin/Referer check) *and* the cookie is SameSite=Strict.
- **Authorization:** every `/api/admin` route requires a session; owner-only routes (coupons, customers, settings, team, restaurants) return 403 to managers; managers are limited to their assigned restaurants on **every** query (orders, products, analytics, exports) — a manager asking for another restaurant's data gets "not found".
- **Last-owner protection:** you cannot deactivate yourself or the last active owner.
- **Data exposure:** public endpoints return only menu data, public settings and *your own* order (by device token or order ID + phone, with a generic 404 otherwise). UPI ID, internal notes, costs, margins and customer lists are admin-only. Customer phone numbers are not exposed to other customers.
- **SQL injection:** all queries are parameterised; input is validated with strict schemas (zod).
- **Uploads:** image type checked by file signature (not file name), re-encoded to WebP (strips scripts/metadata), size-limited; SVG is rejected.
- **Exports:** CSV cells beginning with `=`, `+`, `-`, `@` are neutralised (spreadsheet formula injection).
- **Payments:** online payments are never auto-marked paid; only an admin records them; every payment/status change is written to the audit log with who and when.
- **Secrets:** all configuration via environment variables; nothing sensitive in frontend code; `.env` is git-ignored; `.env.example` has placeholders only. The database is accessed only by the server — there is no browser-side database key.
- **Headers:** Helmet defaults + CSP, `X-Frame-Options`, `nosniff`, referrer policy, `noindex` on `/admin`, `Cache-Control: no-store` on admin responses.

## Things you should still do
1. Stop using the old admin password anywhere (it was public). Use a unique password for the new admin.
2. Serve the site over **HTTPS only** and keep `COOKIE_SECURE=true`.
3. Give each team member their own login; disable accounts when someone leaves (Team page).
4. Keep database backups; restrict database access to the app (don't expose Postgres publicly).
5. Update dependencies occasionally: `npm audit` and `npm update`.
6. Optional hardening later: 2-factor sign-in, customer OTP login, a WAF/CDN (e.g. Cloudflare) in front.

## Known limits (be aware)
- Rate limiters are in-process memory: fine for one server; with several servers add a shared store (Redis).
- Customer tracking is by device token / order ID + phone, not OTP login. Anyone who knows both an order ID and its phone number can view that order.
- The WhatsApp hand-off depends on the customer's phone; the order is safe in the database even if WhatsApp never opens, and appears in Admin.
