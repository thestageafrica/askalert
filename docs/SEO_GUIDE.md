# SEO guide: getting AskAlert found on Google and Bing

Do parts 1 to 5 once, in this order, after the new website is live. Part 6 is a 20-minute check each month.
Google and Bing sometimes move their buttons. If a name here is a little different on the screen, choose the closest one.

Use the address **www.askalert.com** everywhere.

## 1. Before you start

1. In **Cloudflare**, open Workers & Pages, then the website project, then Settings, then Variables. `NEXT_PUBLIC_SITE_URL` must be `https://www.askalert.com`, not a `pages.dev` address. If you change it, run a new deployment.
2. Open `https://www.askalert.com/sitemap.xml`. You should see four addresses: Home, How it works, Plans and Contact.
3. In **Admin, Website, SEO**, look at "SEO health". Fix what is marked **Fix** first.
4. On the same page, type your titles and descriptions if you want other words than the built-in ones, press **Save changes**, type a reason, and turn on **Use these SEO settings on the public site**.

## 2. Google Search Console

1. Go to `https://search.google.com/search-console` and sign in with the company's Google account.
2. Press **Add property**. You will see two boxes.

**The best way: the Domain box.** It covers www, without www, http and https at once.

3. Type `askalert.com` in the **Domain** box and press **Continue**.
4. Google shows a line that starts with `google-site-verification=`. Press **Copy**.
5. In another tab open **Cloudflare**, choose askalert.com, then **DNS**, then **Records**, then **Add record**.
6. Type: **TXT**. Name: `@`. Content: paste the line. Press **Save**.
7. Go back to Google and press **Verify**. If it says no, wait 10 minutes and press it again. Never delete this record.

**The other way: the tag.** Use it if you cannot open Cloudflare.

3. Type `https://www.askalert.com` in the **URL prefix** box and press **Continue**.
4. Open **HTML tag** and copy the whole tag.
5. In **Admin, Website, SEO**, paste it in "Google Search Console code" and save. The SEO switch must be on.
6. Wait 5 minutes, then press **Verify**.

**Send the sitemaps.** In Search Console open **Sitemaps** on the left. Add these one at a time and press **Submit**:

- `https://www.askalert.com/sitemap.xml`
- `https://www.askalert.com/blog/sitemap.xml` (once the blog is on)
- `https://www.askalert.com/export/sitemap.xml` and `https://www.askalert.com/import/sitemap.xml` (only when those pages are on)

"Success" may take a day to show.

**Ask for the main pages.** Paste `https://www.askalert.com/` in the box at the top, press Enter, then **Request indexing**. Do the same for How it works, Plans and your best posts. There is a small daily limit.

## 3. Bing Webmaster Tools

Bing's results are also used by other search sites and some AI assistants.

1. Go to `https://www.bing.com/webmasters` and sign in.
2. Choose **Import from Google Search Console**, press **Import**, choose the Google account, tick askalert.com, and press **Import** again. This brings the proof and the sitemaps with it.
3. If you do not want to connect Google: choose **Add your site manually**, type `https://www.askalert.com`, open **HTML Meta Tag**, copy it, paste it in "Bing Webmaster code" in **Admin, Website, SEO**, save, wait 5 minutes, then press **Verify**. Then open **Sitemaps** and submit the same addresses as above.
4. In **Admin, Website, SEO**, press **Make a key** beside "IndexNow key" and save. From then on Bing is told at once when a post comes out, moves or goes away.

## 4. Google Business Profile

This is the box with your name, hours and reviews, and the pin on Google Maps.

1. Go to `https://www.google.com/business` and press **Manage now**.
2. Business name: type it exactly as customers know it: **AskAlert**. Do not add extra words such as "best vendors in Lagos". Google can suspend a profile for that.
3. Business type: an online service that also serves an area. Choose **Service business**.
4. Category: type and choose the closest one that is true for AskAlert. Look at the list before you choose; you can change it later.
5. Address: if customers do not visit your office, say **No** to "Do you want to add a location customers can visit?" Then add your **service area**: Lagos, Nigeria.
6. Add the phone number and `https://www.askalert.com`.
7. Verify. Google often asks for a short video that shows your office, your sign and your equipment or papers. Have your CAC paper ready.
8. After it is verified, add: the logo, a cover picture, opening hours, and a description of up to 750 letters.
9. Use the same name, phone number and address in **Admin, Settings, Website**. Google trusts a business more when they match.
10. Ask real customers for reviews: in the profile press **Ask for reviews** and copy the link. Never pay for reviews, and never write your own.

## 5. Google Analytics (if you want visitor numbers)

1. Go to `https://analytics.google.com`, press **Admin**, then **Create**, then **Property**. Name: AskAlert. Time zone: Nigeria. Currency: Naira.
2. Choose **Web**, type `www.askalert.com`, and press **Create stream**.
3. Copy the **Measurement ID**. It looks like `G-ABC1234567`.
4. Read the Analytics note in `docs/LEGAL_WORDING_NEEDED.md` and settle it with your lawyer first.
5. In **Admin, Website, SEO**, paste the ID, save, then a super admin turns on **Google Analytics** with a reason.

No cookies are set, so Google estimates some numbers. Treat them as a guide. It runs on the public pages, the blog, Import and Export.

## 6. Every month (about 20 minutes)

| Check | Where | What to do |
| --- | --- | --- |
| Health list | Admin, Website, SEO | Fix everything marked **Fix** |
| Pages not found | Search Console, **Pages** | Open each reason. A page you deleted on purpose is fine |
| What people search | Search Console, **Performance** | Many views and few clicks: write a clearer title and description |
| New posts | Admin, Posts | Publish two to four useful posts. Answer real questions from customers |
| Old posts | Admin, Posts | Update prices, dates and areas that changed |
| Reviews | Google Business Profile | Reply to every review in a kind way |
| Hours and phone | Google Business Profile and Admin, Settings, Website | They must match |
| Speed | `pnpm audit:site` or `https://pagespeed.web.dev` | Keep Performance at 85 or more on a phone |

## Writing a post that is found

- One question, one post: "How much does AC repair cost in Lekki?" works better than "Our services".
- Title under 60 letters. Description between 70 and 155.
- Answer the question in the first two sentences.
- Use headings. With three or more headings, a longer post gets a list of contents by itself.
- Say what each picture shows.
- Link to one or two other posts and to the page that helps the reader next.
- If you change the address of a post, the old one keeps working by itself.

## What takes time

A new website usually takes days to appear and weeks to months to climb. Nobody can promise the first place on Google, so do not pay anyone who does.
