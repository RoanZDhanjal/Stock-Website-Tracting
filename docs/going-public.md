# Taking StockScope public

StockScope is a static site: plain files in `site/`, with the data rebuilt every weekday by
GitHub Actions. Hosting it is free. A custom domain costs about $10-15 a year.

## 1. Get it online (free, about 10 minutes)

The workflow (`.github/workflows/update-site.yml`) rebuilds the data and deploys `site/` to
**GitHub Pages**, but only from the `main` branch.

1. **Merge the work into `main`** (open a pull request from `claude/stoic-davinci-hv3blv` and merge it).
2. **Decide on repository visibility.** GitHub Pages on a *private* repository needs a paid plan
   (GitHub Pro). On the free plan the repository has to be public.
   - Making it public publishes the code, the research list in `data/watchlist.csv` and the whole
     git history, **including the name and email on every commit**. Your first commit was made
     with a personal email address. If you don't want that public, either keep the repo private
     (GitHub Pro), or start a fresh public repo from a single squashed commit.
   - For future commits, turn on *Settings → Emails → Keep my email addresses private* on GitHub
     and use the `@users.noreply.github.com` address it gives you.
3. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
4. **Settings → Secrets and variables → Actions → Variables → New variable**
   `SEC_USER_AGENT` = `StockScope your-contact@example.com`. The SEC asks automated tools to
   identify themselves with a contact address and may block requests that don't. This address
   goes only to the SEC; it is not shown on the site.
5. **Actions → Refresh data and deploy site → Run workflow.** After 6-8 minutes the site is live at
   `https://<your-github-username>.github.io/Stock-Website-Tracting/`. After that it refreshes
   itself every weekday at about 5:17pm New York time, and prices update through the trading day
   (`.github/workflows/quotes.yml`). If you copied the repository, put your own username in the
   `quotes` address in `site/js/content.js`.

Other free hosts (Cloudflare Pages, Netlify) also work and allow private repos, but they'd need
an extra deploy step in the workflow (with an API token) so the daily data refresh still reaches them.

## 2. Use your own domain name

1. **Buy a domain** at a registrar such as Cloudflare Registrar, Porkbun or Namecheap
   (a `.com` is about $10-15 a year). Before you settle on a name, search the USPTO trademark
   database and the web: "StockScope" or similar names may already be in use.
2. **Verify the domain with GitHub** (stops anyone else from claiming it): your profile
   *Settings → Pages → Add a domain*, then add the TXT record it shows at your registrar.
3. **Repository Settings → Pages → Custom domain:** enter `www.yourdomain.com` and save.
   (With the GitHub Actions deploy, this setting is all that's needed: no `CNAME` file.)
4. **At your registrar's DNS settings, add:**

   | Type | Name | Value |
   | --- | --- | --- |
   | CNAME | `www` | `<your-github-username>.github.io` |
   | A | `@` | `185.199.108.153` |
   | A | `@` | `185.199.109.153` |
   | A | `@` | `185.199.110.153` |
   | A | `@` | `185.199.111.153` |
   | AAAA (optional) | `@` | `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153` |

   On Cloudflare DNS, set these records to **DNS only** (grey cloud) so GitHub can issue the
   HTTPS certificate.
5. Wait for DNS to update (minutes, sometimes up to a day), then tick **Enforce HTTPS** in
   *Settings → Pages*. Both `yourdomain.com` and `www.yourdomain.com` will then work.

## 3. Checklist before you share the link

- [ ] **Contact line.** Set `contact` in `site/js/content.js` (`window.SITE`) to an email address or
      link for questions and corrections. It appears on the About page.
- [ ] **Market data licence.** Prices come from Yahoo Finance through the unofficial `yfinance`
      library. Yahoo's terms don't grant a right to republish its data. Small, free, educational
      sites commonly do this anyway, but it is a risk. If the site ever makes money (ads,
      subscriptions, affiliate links), switch to a paid market-data API whose licence covers
      public display. SEC EDGAR data is public and free to reuse.
- [ ] **Content you didn't write.** The Learn page is condensed from the *Stock Market Investing
      Guide for Beginners* doc. Publish it only if you wrote it or have permission. The research
      notes on each stock should stay short summaries with their source cited, not copied text.
- [ ] **Disclaimer and privacy.** The About page (`#/about`, linked in the footer) states that the
      site isn't investment advice, has no accounts or tracking, and keeps portfolios in the
      visitor's browser. It's a sensible baseline, not legal advice. If you plan to charge money or
      give personalized recommendations, talk to a lawyer about investment-adviser rules first.
- [ ] **Shared Google Sheets.** Visitors who link a sheet must share it as "anyone with the link".
      The import page warns them not to put account numbers in it.

## What visitors' data looks like

There is no server, so there is nothing to secure on a back end and no personal data for you to
hold. Each visitor's watchlist and paper portfolios live in their own browser's local storage.
Imported files are read in the browser. Linked Google Sheets are fetched by the visitor's browser
directly from Google. The only logs are the host's standard web logs (GitHub Pages).
