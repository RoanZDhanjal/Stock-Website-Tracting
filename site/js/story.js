/* The daily page's words: picks the day's main story from the numbers and writes the headline, the sentence under it and
   the "What changed" items. Everything is worked out from the summary, so nobody has to write anything, and every claim
   can be checked against the chart below it. Rules, first match wins:
     1. the S&P 500 moved 1.5% or more          4. one stock moved 10% or more
     2. four in five stocks went the same way   5. one industry rose 1% while another fell 1%
     3. an industry's typical stock moved 2%    6. a quiet day: how the industries have done this year */
(function () {
  const F = typeof window !== "undefined" ? window.F : require("./format.js");

  /** How an industry is called in a sentence: [before "stocks", on its own]. Others use their name in small letters. */
  const NAMES = {
    "AI chips & hardware": ["chip", "chips"], "Midstream & LNG": ["pipeline", "pipelines"], "Real estate (REITs)": ["real estate", "real estate"],
    "Oil & gas producers": ["oil", "oil"], "Healthcare": ["healthcare", "healthcare"], "Consumer staples": ["household staples", "household staples"],
    "Oilfield services": ["oilfield services", "oilfield services"], "Financials & payments": ["finance", "finance"],
    "Power, grid & industrials": ["industrial", "industrials"], "Utilities": ["utility", "utilities"],
    "Big tech & software": ["big tech and software", "big tech and software"], "Metals & materials": ["metals", "metals"],
    "Media & telecom": ["media", "media"], "AI cloud & data centers": ["data center", "data centers"],
    "Consumer, fintech & financials": ["consumer", "consumer stocks"], "Nuclear & power producers": ["nuclear", "nuclear"],
  };
  const adj = (g) => (NAMES[g.name] || [g.name.toLowerCase()])[0];
  const bare = (g) => (NAMES[g.name] || [0, `${g.name.toLowerCase()} stocks`])[1];
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const size = (v) => F.pct(Math.abs(v), Math.abs(v) >= 0.1 ? 0 : 1, false);

  function median(list) {
    const v = [...list].sort((a, b) => a - b), n = v.length;
    return n ? (n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2) : null;
  }

  /** The typical (middle) stock of each industry with at least `least` stocks, best first: [{ name, n, move }]. */
  function industries(stocks, key, least = 3) {
    const by = {};
    for (const r of stocks) if (F.ok(r[key]) && r.category) (by[r.category] = by[r.category] || []).push(r[key]);
    return Object.entries(by).filter(([, v]) => v.length >= least).map(([name, v]) => ({ name, n: v.length, move: median(v) }))
      .sort((a, b) => b.move - a.move);
  }

  const dayOfYear = (d) => Math.round((Date.parse(d) - Date.parse(d.slice(0, 4) + "-01-01")) / 864e5) + 1;
  /** Early in a year "this year" says little, so the long view is then the past 12 months. */
  const longView = (day) => (dayOfYear(day) >= 46 ? { key: "change_ytd", words: "this year", label: "This year" } : { key: "change_1y", words: "over the past year", label: "Past year" });

  /** "fell 2.1%", or "is down 2.1%" while the market is open. */
  function did(v, live) {
    if (+(v * 100).toFixed(1) === 0) return live ? "is flat" : "ended flat";
    if (live) return `is ${v > 0 ? "up" : "down"} ${size(v)}`;
    const a = Math.abs(v), w = a < 0.005 ? ["edged up", "slipped"] : a < 0.015 ? ["rose", "fell"] : ["jumped", "dropped"];
    return `${w[v > 0 ? 0 : 1]} ${size(v)}`;
  }
  const group = (g, live) => (live ? `${adj(g)} stocks are ${g.move > 0 ? "up" : "down"} ${size(g.move)}` : `${adj(g)} stocks ${g.move > 0 ? "rose" : "fell"} ${size(g.move)}`);

  /** The headline: { kind, title, text, range: "day" | "long", focus: [industry names the chart should bring out] }. */
  function lead(s) {
    const live = !!s.price_at, day = s.price_day || s.as_of, stocks = s.stocks.filter((r) => F.ok(r.change_1d));
    const long = longView(day), spy = (s.benchmarks || []).find((b) => b.ticker === "SPY") || {};
    const total = stocks.length, up = stocks.filter((r) => r.change_1d > 0).length, down = stocks.filter((r) => r.change_1d < 0).length;
    const now = industries(stocks, "change_1d"), best = now[0], worst = now[now.length - 1];
    const count = `${up === 0 ? `none of our ${total}` : up === total ? `all ${total} of our` : `${up} of our ${total}`} stocks ${live ? "are up" : "rose"}`;
    const market = F.ok(spy.change_1d) ? `The S&P 500 ${did(spy.change_1d, live)} ${F.onDay(day)}, and ${count}.` : total ? `${cap(count)} ${F.onDay(day)}.` : "";
    const typical = (g) => (live ? `The typical ${adj(g)} stock is ${g.move > 0 ? "up" : "down"} ${size(g.move)}.` : `The typical ${adj(g)} stock ${g.move > 0 ? "gained" : "lost"} ${size(g.move)}.`);
    const out = (kind, title, text, focus = [], range = "day") => ({ kind, title, text, focus: focus.map((g) => g.name), range });

    if (F.ok(spy.change_1d) && Math.abs(spy.change_1d) >= 0.015 && best) {
      const rose = spy.change_1d > 0, g = rose ? best : worst, same = rose ? g.move > 0 : g.move < 0;
      return out("market", `Stocks ${live ? (rose ? "are up sharply" : "are down sharply") : rose ? "jumped" : "dropped"}${same ? `, led by ${bare(g)}` : ""}`, `${market}${same ? " " + typical(g) : ""}`, same ? [g] : []);
    }
    if (total >= 20 && Math.max(up, down) / total >= 0.8) {
      const rose = up > down, g = rose ? best : worst;
      const n = rose ? up : down;
      return out("broad", `${n === total ? `All ${total} of our` : `${n} of our ${total}`} stocks ${live ? (rose ? "are up" : "are down") : rose ? "rose" : "fell"}${g ? `, led by ${bare(g)}` : ""}`,
        `${F.ok(spy.change_1d) ? `The S&P 500 ${did(spy.change_1d, live)} ${F.onDay(day)}. ` : ""}${g ? typical(g) : ""}`, g ? [g] : []);
    }
    if (best && worst && best !== worst) {
      const top = Math.abs(best.move) >= Math.abs(worst.move) ? best : worst, other = top === best ? worst : best;
      const apart = best.move >= 0.01 && worst.move <= -0.01;
      if (Math.abs(top.move) >= 0.02 || apart) {
        return out("industry", `${cap(group(top, live))}${apart ? ` while ${group(other, live)}` : ""}`,
          `${market} ${apart ? "The headline’s numbers are the middle stock of each group." : "The headline’s number is the middle stock of the group."}`, apart ? [top, other] : [top]);
      }
    }
    const big = [...stocks].sort((a, b) => Math.abs(b.change_1d) - Math.abs(a.change_1d))[0];
    if (big && Math.abs(big.change_1d) >= 0.1) {
      return out("stock", `${big.company} ${live ? `is ${big.change_1d > 0 ? "up" : "down"}` : big.change_1d > 0 ? "jumped" : "dropped"} ${size(big.change_1d)}, the biggest move on our list`, market, []);
    }

    // a quiet day: the long view, worded differently from one day to the next
    const all = industries(s.stocks, long.key, 5), a = all[0], b = all[1], y = all[all.length - 1], z = all[all.length - 2];
    const quiet = F.ok(spy.change_1d) && Math.abs(spy.change_1d) < 0.005 && total && up / total > 0.3 && up / total < 0.7;
    const text = `${market}${quiet ? ` The bigger story is how far apart industries have moved ${long.words}.` : ""}`;
    if (all.length < 4) return out("plain", "Stocks, graded and explained", market, [], "long");
    const have = s.stocks.filter((r) => F.ok(r[long.key])), gained = have.filter((r) => r[long.key] > 0).length;
    const split = b.move > 0.05 && z.move < 0, ways = [];
    if (split) ways.push([`${cap(bare(a))} and ${bare(b)} ${long.key === "change_ytd" ? "had the year" : "led the past year"}. ${cap(bare(y))} and ${bare(z)} ${long.key === "change_ytd" ? "didn’t" : "fell"}.`, [a, b, z, y]]);
    if (a.move > 0 && y.move < 0) ways.push([`The typical ${adj(a)} stock is up ${size(a.move)} ${long.words}. The typical ${adj(y)} stock is down ${size(y.move)}.`, [a, y]]);
    ways.push([`${gained} of our ${have.length} stocks are up ${long.words}, led by ${bare(a)}`, [a]]);
    const [title, focus] = ways[dayOfYear(day) % ways.length];
    return out("long", title, text, focus, "long");
  }

  /** Up to `most` short items about what the latest daily build changed: [{ kicker, title, text, tickers }]. */
  function changes(s, most = 3) {
    const all = s.alerts || [], day = all.reduce((d, a) => (a.date > d ? a.date : d), "");
    const cap_ = Object.fromEntries(s.stocks.map((r) => [r.ticker, r.market_cap || 0]));
    const of = (...types) => all.filter((a) => a.date === day && types.includes(a.type)).sort((a, b) => cap_[b.ticker] - cap_[a.ticker]);
    const items = [], used = new Set();
    const add = (it) => { items.push(it); it.tickers.forEach((t) => used.add(t)); };

    // the biggest change in a profit forecast; tiny or negative starting numbers make percentages meaningless
    const est = of("estimate", "estimate_up").map((a) => ({ a, m: /for (next|this) fiscal year (?:rose|fell) to \$([\d.]+) from \$([\d.]+)/.exec(a.detail || "") }))
      .filter(({ a, m }) => m && +m[3] >= 0.5 && F.ok(a.change)).sort((p, q) => Math.abs(q.a.change) - Math.abs(p.a.change))[0];
    if (est) {
      const { a, m } = est, by = a.change;
      add({ kicker: "Profit forecasts", tickers: [a.ticker], title: `The profit forecast for ${a.company} ${by >= 1 ? "more than doubled" : `${by > 0 ? "rose" : "fell"} ${size(by)}`} in a week`,
        text: `Analysts’ average estimate for ${m[1]} fiscal year went from $${m[3]} to $${m[2]} a share.` });
    }
    const sig = of("signal").filter((a) => !used.has(a.ticker) || of("signal").every((x) => used.has(x.ticker)))[0];
    if (sig) {
      const cross = of("cross").find((a) => a.ticker === sig.ticker);
      add({ kicker: "Timing", tickers: [sig.ticker], title: `${sig.company}’s timing signal is now “${F.signalName(sig.new)}”`,
        text: `It was “${F.signalName(sig.old)}”.${cross ? " " + cross.detail : ""}` });
    }
    const highs = of("high");
    if (highs.length) {
      const [p, q] = highs, price = (a) => (/\$[\d.,]*\d/.exec(a.detail || "") || [""])[0];
      add({ kicker: "New highs", tickers: highs.slice(0, 6).map((a) => a.ticker),
        title: highs.length === 1 ? `${p.company} closed at its highest price in a year` : highs.length === 2 ? `${p.company} and ${q.company} closed at their highest prices in a year` : `${highs.length} stocks closed at their highest prices in a year`,
        text: highs.length === 1 ? `It ended the day at ${price(p)}.` : highs.length === 2 ? `They ended the day at ${price(p)} and ${price(q)}.`
          : `The biggest are ${p.company}, ${q.company} and ${highs[2].company}.` });
    }
    const ins = of("insider")[0];
    if (ins) add({ kicker: "Insider buying", tickers: [ins.ticker], title: `An insider bought ${ins.company} shares`, text: ins.detail });
    const cross = of("cross").find((a) => !used.has(a.ticker));
    if (cross) add({ kicker: "Trend", tickers: [cross.ticker], title: `${cross.company}: ${cross.title.charAt(0).toLowerCase()}${cross.title.slice(1)}`, text: cross.detail });
    return { day, items: items.slice(0, most) };
  }

  const Story = { industries, median, lead, changes, longView };
  if (typeof window !== "undefined") window.Story = Story;
  if (typeof module !== "undefined") module.exports = Story;
})();
