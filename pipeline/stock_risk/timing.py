"""Buy/sell timing signals, with a backtest that checks whether the signals actually helped.

    python -m stock_risk.timing NVDA AAPL --risk medium

Educational tool, not financial advice.
"""

from __future__ import annotations

import argparse
import math
import sys
from dataclasses import dataclass

import numpy as np
import pandas as pd

from . import data, metrics

DISCLAIMER = ("Educational tool, not financial advice. Signals are based on past prices; "
              "most market-timing strategies underperform simply holding.")


# ---------- indicators ----------

def sma(prices: pd.Series, window: int) -> pd.Series:
    return prices.rolling(window).mean()


def rsi(prices: pd.Series, window: int = 14) -> pd.Series:
    """Wilder's Relative Strength Index, 0-100. >70 = overbought, <30 = oversold."""
    delta = prices.diff()
    gain = delta.clip(lower=0).ewm(alpha=1 / window, adjust=False, min_periods=window).mean()
    loss = (-delta.clip(upper=0)).ewm(alpha=1 / window, adjust=False, min_periods=window).mean()
    rs = gain / loss.replace(0, np.nan)
    out = 100 - 100 / (1 + rs)
    return out.fillna(100.0).where(loss.notna())  # no losses at all -> 100


@dataclass
class Signals:
    price: float
    sma50: float
    sma200: float
    rsi: float
    pct_below_high: float      # 0.12 = 12% below 52-week high
    trend: str                 # UP / DOWN / MIXED
    action: str
    reason: str
    add_below: float | None
    stop_loss: float
    stop_pct: float


def stop_distance(prices: pd.Series) -> float:
    """Stop-loss distance scaled to the stock's volatility: about 2 monthly standard
    deviations, clamped to 8%-35%. Volatile stocks need wider stops or they trigger on noise."""
    vol = metrics.annual_volatility(prices.iloc[-252:])
    return float(min(0.35, max(0.08, 2 * vol / math.sqrt(12))))


def current_signals(prices: pd.Series) -> Signals:
    if len(prices) < 210:
        raise ValueError("needs at least ~10 months of price history")
    p = float(prices.iloc[-1])
    s50 = float(sma(prices, 50).iloc[-1])
    s200 = float(sma(prices, 200).iloc[-1])
    r = float(rsi(prices).iloc[-1])
    high = float(prices.iloc[-252:].max())
    below = 1 - p / high

    if p > s200 and s50 > s200:
        trend = "UP"
    elif p < s200 and s50 < s200:
        trend = "DOWN"
    else:
        trend = "MIXED"

    if trend == "DOWN":
        action, reason = "AVOID / REDUCE", "price and 50-day average are below the 200-day average (downtrend)"
    elif trend == "MIXED" and p < s50 and p < s200:
        action, reason = "WAIT - BREAKING DOWN", (
            f"price has dropped {1 - p / s200:.0%} below its 200-day average; "
            "a downtrend may be starting")
    elif trend == "MIXED":
        action, reason = "WAIT", "trend is unclear; price is recovering but averages haven't turned up yet"
    elif r >= 75:
        action, reason = "HOLD - DON'T CHASE", f"uptrend, but RSI {r:.0f} says it has run up very fast"
    elif r <= 40:
        action, reason = "BUY THE DIP", f"uptrend with a short-term pullback (RSI {r:.0f})"
    else:
        action, reason = "BUY / HOLD", "uptrend with no extreme readings"

    dist = stop_distance(prices)
    return Signals(p, s50, s200, r, below, trend, action, reason,
                   add_below=s50 if trend == "UP" and s50 < p else None,
                   stop_loss=p * (1 - dist), stop_pct=dist)


# ---------- backtest ----------

@dataclass
class Result:
    name: str
    total_return: float
    annual_return: float
    max_drawdown: float
    time_in_market: float
    trades: int


def _run(name: str, prices: pd.Series, in_market: pd.Series) -> Result:
    """Hold the stock on days the signal (decided at the PREVIOUS close) says so; hold cash otherwise."""
    rets = prices.pct_change().fillna(0)
    position = in_market.shift(1).fillna(False).astype(float)
    equity = (1 + rets * position).cumprod()
    trades = int(position.diff().abs().fillna(0).sum())
    return Result(name, float(equity.iloc[-1] - 1), metrics.annual_return(equity),
                  metrics.max_drawdown(equity), float(position.mean()), trades)


def backtest(prices: pd.Series) -> list[Result]:
    s50, s200 = sma(prices, 50), sma(prices, 200)
    start = s200.first_valid_index()
    p = prices.loc[start:]
    r = rsi(prices)

    # RSI dip-buying within an uptrend: enter when RSI < 40 in an uptrend, exit when RSI > 70
    # or the trend breaks.
    dip = pd.Series(False, index=prices.index)
    holding = False
    for i, day in enumerate(prices.index):
        up = prices.iloc[i] > s200.iloc[i] if not math.isnan(s200.iloc[i]) else False
        if not holding and up and r.iloc[i] < 40:
            holding = True
        elif holding and (r.iloc[i] > 70 or not up):
            holding = False
        dip.iloc[i] = holding

    return [
        _run("Buy & hold", p, pd.Series(True, index=p.index)),
        _run("Above 200-day avg", p, (prices > s200).loc[start:]),
        _run("Golden cross 50/200", p, (s50 > s200).loc[start:]),
        _run("RSI dip-buying", p, dip.loc[start:]),
    ]


# ---------- output ----------

def print_report(ticker: str, prices: pd.Series, years: int) -> None:
    sig = current_signals(prices)
    print(f"\n{ticker.upper()}  ${sig.price:,.2f}")
    print(f"  Trend:          {sig.trend:<6} (50-day ${sig.sma50:,.2f}, 200-day ${sig.sma200:,.2f})")
    rsi_note = "overbought" if sig.rsi >= 70 else "oversold" if sig.rsi <= 30 else "neutral"
    print(f"  RSI (14-day):   {sig.rsi:.0f} ({rsi_note})")
    print(f"  From 52-wk high: -{sig.pct_below_high:.0%}")
    print(f"  Signal:         {sig.action} - {sig.reason}")
    if sig.add_below:
        print(f"  Better entry:   pullbacks toward the 50-day average (~${sig.add_below:,.2f})")
    print(f"  Stop-loss idea: ~${sig.stop_loss:,.2f} (-{sig.stop_pct:.0%}, sized to this stock's volatility)")

    results = backtest(prices)
    hold = results[0]
    print(f"\n  Backtest - would these signals have helped? (~{years} years, cash earns 0%)")
    print(f"    {'Strategy':<22}{'Total':>9}{'Per yr':>9}{'Worst drop':>12}{'In mkt':>8}{'Trades':>8}")
    for res in results:
        print(f"    {res.name:<22}{res.total_return:>+9.0%}{res.annual_return:>+9.1%}"
              f"{res.max_drawdown:>12.0%}{res.time_in_market:>8.0%}{res.trades:>8}")
    best = max(results, key=lambda r: r.annual_return)
    safest = max(results, key=lambda r: r.max_drawdown)
    if best is hold:
        print("    -> Buy & hold beat every timing strategy on return.")
    else:
        print(f"    -> '{best.name}' beat buy & hold on return.")
    if safest is not hold:
        print(f"    -> '{safest.name}' had the smallest worst drop ({safest.max_drawdown:.0%} vs {hold.max_drawdown:.0%}).")


def main(argv: list[str] | None = None, fetcher=data) -> int:
    ap = argparse.ArgumentParser(description="Buy/sell timing signals with a backtest. " + DISCLAIMER)
    ap.add_argument("tickers", nargs="+")
    ap.add_argument("--years", type=int, default=10, help="history to backtest (default 10)")
    args = ap.parse_args(argv)
    ok = 0
    for t in args.tickers:
        try:
            prices = fetcher.fetch_prices(t, f"{args.years}y")
            print_report(t, prices, args.years)
            ok += 1
        except Exception as e:
            print(f"\n{t.upper()}: skipped ({e})", file=sys.stderr)
    print(f"\n{DISCLAIMER}")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
