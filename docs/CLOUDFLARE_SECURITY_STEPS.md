# Cloudflare security steps

What you switch on yourself in Cloudflare, because the app cannot do it. Cloudflare moves its menus now and then: when a name below is not where it says, use the search box at the top of the dashboard. I have not opened your dashboard, so I do not know which of these are already on.

## Who stops what

| Attack | AskAlert app (Security page) | Cloudflare |
|---|---|---|
| Guessing one person's password | Yes: waits, locks, alerts, blocks | Helps with very many tries |
| Many accounts from one address or device | Yes | Helps |
| Floods of WhatsApp codes, email codes, password resets | Yes | No. These calls go to Supabase, not through askalert.com |
| Fake Flutterwave or WhatsApp calls | Yes: a wrong signature is refused and counted | Not needed |
| A member of staff who does something unusual | Yes | No |
| Somebody who is not staff trying Admin | Yes: refused and logged | **Access** stops them before they see the page |
| Millions of visits to take the site down (DDoS) | **No** | **Yes**, always on for askalert.com |
| Robots copying the public pages | No | **Yes**: Bot Fight Mode |
| Known attack patterns in web addresses | No | **Yes**: WAF managed rules |

**A gap to know about:** sign-in, requests and payments talk to Supabase at its own address (`…supabase.co`). Cloudflare rules on askalert.com do not cover that address. The app's own limits, the blocks and Supabase's limits do.

## Before you start

1. Sign in at dash.cloudflare.com and open the account, then the domain **askalert.com**.
2. Under **DNS → Records**, `askalert.com`, `www` and `admin` must have an **orange cloud** (Proxied). A grey cloud means none of this works for that name.
3. Visitors can also open `askalert.pages.dev` and the admin project's `.pages.dev` address. Those skip the rules below. Close them at step 6.

## 1. Cloudflare Access on Admin (do this first)

1. Left menu **Zero Trust → Access → Applications**.
2. Open the application for `admin.askalert.com`. If there is none: **Add an application → Self-hosted**, hostname `admin.askalert.com`, session length **24 hours** or less.
3. In its **Policies**, use **Allow** with **Emails** and type each staff email. Never use "Everyone".
4. Two files must stay reachable for push notices on an installed app: after you turn Access on, send a test push from **My profile → Alerts**. If it fails, tell me.
5. When somebody leaves: deactivate them in Admin → Staff **and** remove the email here.

## 2. Rate limiting

The Free plan gives one rule, with a 10-second window. Use it for the whole site.

1. **Security → Security rules → Create rule → Rate limiting rule**.
2. Name: `Too many visits from one address`.
3. Field **Hostname**, operator **is in**, values `askalert.com`, `www.askalert.com`, `admin.askalert.com`.
4. Requests: **150** in **10 seconds**, counted by **IP**. Phone networks in Nigeria put many people behind one address, so do not go much lower.
5. Action: **Block**, for 10 seconds. Press **Deploy**.
6. Look at **Security → Events** the next day. If real visitors were blocked, raise the number.

With a paid plan, add a second rule for `admin.askalert.com` alone: 60 in 10 seconds, block for 10 minutes.

## 3. Bot Fight Mode

1. **Security → Settings**, filter **Bot traffic**, turn on **Bot Fight Mode**.
2. Leave **Block AI bots** as you prefer: on means AI search tools cannot read the blog.
3. Check one day later that Google still reads the site: Search Console → URL inspection → **Test live URL**. Bot Fight Mode lets known search engines in, but it cannot be skipped for single pages on the Free plan.
4. Flutterwave and WhatsApp call the webhook Worker. If that Worker has an address under askalert.com, send one test webhook from Flutterwave after this step. If it is refused, turn Bot Fight Mode off.

## 4. WAF managed rules

1. **Security → Settings**, filter **Web application exploits**.
2. **Cloudflare managed ruleset** should be on. The Free plan has a smaller set that is on by itself. The full set needs the Pro plan.

## 5. Countries that never use Admin

1. **Security → Security rules → Create rule → Custom rule**.
2. Name: `Admin only from our countries`.
3. Press **Edit expression** and paste this, with the two-letter codes of every country where staff work or travel:

   ```
   (http.host eq "admin.askalert.com" and not ip.src.country in {"NG" "GB"})
   ```

4. Action **Block**, then **Deploy**. Add a country **before** somebody travels.

Do not do this on `askalert.com`: Google, Bing and people abroad must reach the public pages.

## 6. Close the second address

1. **Workers & Pages** → the admin project → **Settings → Access policy** → turn it on for preview links. For the main `.pages.dev` address, add it as a second hostname in the Access application of step 1.
2. For the web project, **Bulk redirects**: send `askalert.pages.dev` to your public address with **301**. First set `NEXT_PUBLIC_SITE_URL` to the public address and deploy, or old share links go round twice.

## 7. Once a month

- **Security → Events**: what was blocked, and was it right?
- **Zero Trust → Logs → Access**: does everyone in the list still work here?
- Admin → **Security → Blocks**: take off what is no longer needed.
- Your Cloudflare account itself: **My profile → Authentication**, two-factor must be on.
