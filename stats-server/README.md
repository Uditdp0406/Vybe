# Vybe stats

A tiny counter that tells you how many people use Vybe. It runs for free as a Cloudflare Worker with a D1 database, and has a private dashboard showing:

- total installs
- people active today, this week and this month, with a daily chart
- which versions people run
- one row per install: name (if given), phone, Android version, app version, country, first and last seen (India time), and how many check-ins it sent

The app only checks in if the user leaves sharing on (they're asked on first launch, and can turn it off in Settings, which deletes their row). It never sends what anyone plays or searches.

## Set it up (once)

You need a free Cloudflare account: sign up at https://dash.cloudflare.com/sign-up. Then, in this folder:

```powershell
npm install
```

```powershell
npx wrangler login
```

This opens the browser so you can let wrangler use your Cloudflare account.

```powershell
npx wrangler d1 create vybe-stats
```

Copy the `database_id` it prints into `wrangler.toml` (replacing the zeros). Then create the tables (run this again after updating, it only adds what is missing):

```powershell
npx wrangler d1 execute vybe-stats --remote --file=schema.sql
```

Pick a password for your dashboard. It asks you to type it, and it's stored on Cloudflare, not in this repo:

```powershell
npx wrangler secret put DASHBOARD_PASSWORD
```

Then put it online:

```powershell
npx wrangler deploy
```

It prints an address like `https://vybe-stats.<your-name>.workers.dev`. Put that address in `STATS_URL` at the top of `public/stats.js`, then rebuild the app. Until `STATS_URL` is set, the app never asks for a name and never checks in.

## See your numbers

Open the address in a browser and sign in with your dashboard password. The browser stays signed in for 30 days; use **Sign out** at the top to end it sooner. After 8 wrong passwords from the same address, sign-in is blocked for 15 minutes. Changing the password signs every browser out.

## Good to know

- The check-in address is public, so someone could send made-up entries. The counts are good for "how many people use this", but the names aren't verified.
- The free plan allows 100,000 requests a day, far more than one check-in a day per person needs.
- Wrangler sends Cloudflare anonymous usage data about itself. Run `npx wrangler telemetry disable` to turn that off.
