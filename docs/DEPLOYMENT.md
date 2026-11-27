# Deployment

The app is one Node.js process + a PostgreSQL database. It needs **HTTPS** in production (the admin cookie is `Secure`).

## Environment variables (set on the host, never in code)
| Variable | Required | Example / note |
|---|---|---|
| `DATABASE_URL` | **yes** | Postgres connection string (Supabase / Neon / Render / Railway) |
| `NODE_ENV` | **yes** | `production` |
| `PUBLIC_URL` | **yes** | `https://www.bhookzy.com` (no trailing slash) |
| `TRUST_PROXY` | yes on PaaS/Nginx | `1` |
| `DATABASE_SSL` | no | `auto` (default; encrypts for non-local hosts) |
| `PORT` | host sets it | most hosts inject it automatically |
| `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, `BOOTSTRAP_ADMIN_NAME` | first deploy only | creates the owner when there is no shell — **delete afterwards** |
| `SESSION_TTL_HOURS`, `SESSION_MAX_DAYS`, `MAX_UPLOAD_MB`, `APP_TIMEZONE`, `AUTO_MIGRATE`, `AUTO_SEED`, `ALLOWED_ORIGINS`, `COOKIE_SECURE`, `LOG_LEVEL` | no | see `.env.example` |

Build command: `npm ci --omit=dev` (CSS is already built and included). Start command: `npm start`.
Health check URL: `/api/menu/version`.

## Option A — Render (simple)
1. Push the project to a private GitHub repo.
2. Render → **New → PostgreSQL** (or use Supabase/Neon). Copy the *Internal* connection string.
3. Render → **New → Web Service** → pick the repo. Runtime *Node*. Build `npm ci --omit=dev`, Start `npm start`. Region close to Ranchi (Singapore).
4. Add the environment variables above. For the first owner either use the *Shell* tab → `npm run create-admin`, or set the two `BOOTSTRAP_ADMIN_*` variables, deploy, sign in, then delete them.
5. Add your custom domain; Render issues HTTPS automatically. Set `PUBLIC_URL` to that address.
6. Free instances sleep when idle — use a paid instance for a live shop.

## Option B — Railway
New project → *Deploy from GitHub* → add a **PostgreSQL** plugin → in the web service, set `DATABASE_URL` to the plugin's `DATABASE_URL` reference, plus `NODE_ENV=production`, `PUBLIC_URL`, `TRUST_PROXY=1`. Generate a domain or attach your own. Use the service shell for `npm run create-admin`.

## Option C — VPS (Ubuntu) with Nginx
```bash
sudo apt install -y nginx postgresql        # or use a hosted Postgres
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
git clone <your-repo> /opt/bhookzy && cd /opt/bhookzy && npm ci --omit=dev
cp .env.example .env && nano .env            # DATABASE_URL, PUBLIC_URL, NODE_ENV=production, TRUST_PROXY=1
npm run create-admin
sudo npm i -g pm2 && pm2 start server/index.js --name bhookzy && pm2 save && pm2 startup
```
Nginx site (then `sudo certbot --nginx -d www.bhookzy.com`):
```
server {
  server_name www.bhookzy.com;
  client_max_body_size 8m;
  location / { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $remote_addr; proxy_set_header X-Forwarded-Proto $scheme; }
}
```

## Option D — Docker
`docker build -t bhookzy . && docker run -p 3000:3000 --env-file .env bhookzy` (a `Dockerfile` is included; it was not built in the environment this project was developed in, so run a quick test first).

## After deploying — 10-minute check
1. Open `/` → menu loads, add an item, place a **test order** (use your own number) → WhatsApp opens with the message → the order shows in `/admin`.
2. Admin → Orders → confirm it → mark delivered → check Dashboard figures. Then cancel/delete test data (cancel it; cancelled orders are excluded from sales).
3. `https://yourdomain/robots.txt` and `/sitemap.xml` respond; the browser shows a padlock.
4. Remove `BOOTSTRAP_ADMIN_*` variables. Turn on database backups.

## Updating the site later
Pull new code → `npm ci --omit=dev` → restart. Migrations apply automatically on start (`AUTO_MIGRATE=true`). Take a backup first.
