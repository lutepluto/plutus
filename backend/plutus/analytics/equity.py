from __future__ import annotations

import datetime as dt
from bisect import bisect_right
from collections import defaultdict
from decimal import Decimal
from typing import Any

from sqlmodel import Session, select

from plutus.analytics.lots import SHARE_IN_RAW_KINDS
from plutus.analytics.scope import AccountScopeData, is_repo_code, is_repo_flow
from plutus.marketdata.provider import SecType, classify
from plutus.models import CashFlow, CashFlowKind, FxRate, PriceBar

ZERO = Decimal("0")
HUNDRED = Decimal("100")
DEFAULT_HKD_FX = Decimal("0.92")
SHARE_OUT_RAW_KINDS = frozenset({"股份转出", "托管转出"})


class _PriceLookup:
    """Fast on-or-before lookup for daily PriceBars and HKDCNY FxRates."""

    def __init__(self, session: Session, codes: list[str]) -> None:
        self._dates: dict[str, list[dt.date]] = {}
        self._bars: dict[str, list[PriceBar]] = {}
        if codes:
            rows = list(
                session.exec(
                    select(PriceBar)
                    .where(PriceBar.code.in_(codes))  # type: ignore[union-attr]
                    .order_by(PriceBar.code.asc(), PriceBar.date.asc())
                ).all()
            )
            grouped: dict[str, list[PriceBar]] = defaultdict(list)
            for b in rows:
                grouped[b.code].append(b)
            for code, bar_list in grouped.items():
                self._bars[code] = bar_list
                self._dates[code] = [b.date for b in bar_list]

        fx_rows = list(
            session.exec(
                select(FxRate).where(FxRate.pair == "HKDCNY").order_by(FxRate.date.asc())
            ).all()
        )
        self._fx_dates = [r.date for r in fx_rows]
        self._fx_rates = [r.rate for r in fx_rows]

    def has_bars(self, code: str) -> bool:
        return bool(self._dates.get(code))

    def all_bar_dates(self, start: dt.date, end: dt.date) -> set[dt.date]:
        out: set[dt.date] = set()
        for d_list in self._dates.values():
            for d in d_list:
                if start <= d <= end:
                    out.add(d)
        return out

    def latest_bar_date(self) -> dt.date | None:
        latest: dt.date | None = None
        for d_list in self._dates.values():
            if d_list:
                cand = d_list[-1]
                if latest is None or cand > latest:
                    latest = cand
        return latest

    def fx_on_or_before(self, d: dt.date) -> Decimal:
        if not self._fx_dates:
            return DEFAULT_HKD_FX
        idx = bisect_right(self._fx_dates, d) - 1
        if idx < 0:
            return self._fx_rates[0]
        return self._fx_rates[idx]

    def close_cny(self, code: str, d: dt.date) -> Decimal | None:
        d_list = self._dates.get(code)
        if not d_list:
            return None
        idx = bisect_right(d_list, d) - 1
        if idx < 0:
            return None
        bar = self._bars[code][idx]
        if bar.currency == "HKD":
            return bar.close * self.fx_on_or_before(d)
        return bar.close


def compute_equity_curve(
    session: Session,
    scope: AccountScopeData,
    *,
    from_date: dt.date | None = None,
    to_date: dt.date | None = None,
) -> dict[str, Any]:
    """
    Compute mark-to-market daily equity curve, time-weighted return (separating
    BANK_IN/BANK_OUT external cash flows), drawdown, and monthly P&L grid.
    """
    if not scope.account_ids:
        return _empty_equity_response()

    all_codes: set[str] = set()
    all_cf_dates: set[dt.date] = set()
    latest_snapshot_date: dt.date | None = None

    for aid in scope.account_ids:
        for cf in scope.cash_flows_by_account.get(aid, []):
            all_cf_dates.add(cf.date)
            if cf.code and not is_repo_flow(cf):
                all_codes.add(cf.code)
        for lot in scope.opening_lots_by_account.get(aid, []):
            if not is_repo_code(lot.code):
                all_codes.add(lot.code)
        for h in scope.latest_holdings_by_account.get(aid, []):
            if not is_repo_code(h.code):
                all_codes.add(h.code)
            if latest_snapshot_date is None or h.as_of > latest_snapshot_date:
                latest_snapshot_date = h.as_of

    if not all_cf_dates:
        return _empty_equity_response()

    lookup = _PriceLookup(session, sorted(all_codes))
    start_date = min(all_cf_dates)
    end_date = max(all_cf_dates)
    if latest_snapshot_date is not None and latest_snapshot_date > end_date:
        end_date = latest_snapshot_date

    # Check if any account still holds open positions at end_date; if so, extend up to latest bar
    bar_latest = lookup.latest_bar_date()
    if bar_latest is not None and bar_latest > end_date:
        # Only extend if there are holdings in latest snapshot or open qty
        has_any_open = any(
            any(not is_repo_code(h.code) and h.qty > ZERO for h in scope.latest_holdings_by_account.get(aid, []))
            for aid in scope.account_ids
        )
        if has_any_open:
            end_date = bar_latest

    timeline_dates = sorted(all_cf_dates | lookup.all_bar_dates(start_date, end_date))
    if not timeline_dates:
        return _empty_equity_response()

    # Replay each account independently, then sum across selected accounts
    daily_equity: dict[dt.date, Decimal] = defaultdict(Decimal)
    daily_cash: dict[dt.date, Decimal] = defaultdict(Decimal)
    daily_mv: dict[dt.date, Decimal] = defaultdict(Decimal)
    daily_ext_flow: dict[dt.date, Decimal] = defaultdict(Decimal)
    total_deposits = ZERO
    total_withdrawals = ZERO

    mtm_hits = 0
    mtm_total = 0
    unpriced_codes: set[str] = set()

    for aid in scope.account_ids:
        flows = scope.cash_flows_by_account.get(aid, [])
        if not flows:
            continue

        flows_by_date: dict[dt.date, list[CashFlow]] = defaultdict(list)
        for cf in flows:
            flows_by_date[cf.date].append(cf)

        # Latest holding snapshot fallback price per code
        snap_price_by_code: dict[str, tuple[dt.date, Decimal]] = {}
        for h in scope.latest_holdings_by_account.get(aid, []):
            if not is_repo_code(h.code) and h.price > ZERO:
                snap_price_by_code[h.code] = (h.as_of, h.price)

        # Initialize opening positions & pre-period cash
        holdings: dict[str, Decimal] = defaultdict(Decimal)
        repo_qty: dict[str, Decimal] = defaultdict(Decimal)
        fallback_price: dict[str, Decimal] = {}

        for lot in scope.opening_lots_by_account.get(aid, []):
            if is_repo_code(lot.code):
                continue
            holdings[lot.code] += lot.qty
            if lot.cost_price > ZERO:
                fallback_price[lot.code] = lot.cost_price

        first_cf = flows[0]
        cash = first_cf.balance - first_cf.amount
        if cash < ZERO:
            cash = ZERO

        for d in timeline_dates:
            if d < first_cf.date:
                continue

            ext_flow = ZERO
            for cf in flows_by_date.get(d, []):
                cash = cf.balance
                if cf.kind == CashFlowKind.BANK_IN.value:
                    ext_flow += cf.amount
                    total_deposits += cf.amount
                elif cf.kind == CashFlowKind.BANK_OUT.value:
                    ext_flow += cf.amount  # negative in ledger
                    total_withdrawals += abs(cf.amount)
                elif cf.kind == CashFlowKind.REPO_LEND.value and cf.code:
                    repo_qty[cf.code] += cf.qty
                elif cf.kind == CashFlowKind.REPO_RETURN.value and cf.code:
                    repo_qty[cf.code] = max(ZERO, repo_qty[cf.code] - cf.qty)
                elif cf.code and not is_repo_flow(cf):
                    if cf.kind == CashFlowKind.BUY.value or cf.raw_kind in SHARE_IN_RAW_KINDS:
                        holdings[cf.code] += cf.qty
                        if cf.price > ZERO:
                            # Use CNY-equivalent fallback price
                            if cf.qty > ZERO and cf.amount < ZERO:
                                fallback_price[cf.code] = abs(cf.amount) / cf.qty
                            else:
                                fallback_price[cf.code] = cf.price
                    elif cf.kind == CashFlowKind.SELL.value or cf.raw_kind in SHARE_OUT_RAW_KINDS:
                        holdings[cf.code] = max(ZERO, holdings[cf.code] - cf.qty)
                        if cf.price > ZERO:
                            if cf.qty > ZERO and cf.amount > ZERO:
                                fallback_price[cf.code] = cf.amount / cf.qty
                            else:
                                fallback_price[cf.code] = cf.price

            # Value holdings at close on or before d
            mv = ZERO
            for code, qty in holdings.items():
                if qty <= ZERO:
                    continue
                mtm_total += 1
                px_cny = lookup.close_cny(code, d)
                if px_cny is not None:
                    mtm_hits += 1
                else:
                    unpriced_codes.add(code)
                    snap = snap_price_by_code.get(code)
                    if snap is not None and d >= snap[0]:
                        px_cny = snap[1]
                    else:
                        px_cny = fallback_price.get(code, ZERO)
                        if px_cny > ZERO and classify(code) == SecType.HK_CONNECT:
                            # fallback_price from CNY amount is already CNY; keep as is
                            pass
                mv += qty * px_cny

            repo_val = sum((q * HUNDRED for q in repo_qty.values() if q > ZERO), ZERO)
            total_cash_equiv = cash + repo_val

            daily_cash[d] += total_cash_equiv
            daily_mv[d] += mv
            daily_equity[d] += total_cash_equiv + mv
            daily_ext_flow[d] += ext_flow

    # Filter to requested window
    active_dates = sorted(daily_equity.keys())
    if from_date is not None:
        active_dates = [d for d in active_dates if d >= from_date]
    if to_date is not None:
        active_dates = [d for d in active_dates if d <= to_date]

    if not active_dates:
        return _empty_equity_response()

    # Build TWR, drawdown, and monthly P&L series
    series: list[dict[str, Any]] = []
    cum_factor = 1.0
    peak_factor = 1.0
    peak_date = active_dates[0]
    max_dd_pct = 0.0
    max_dd_peak_date: dt.date | None = None
    max_dd_trough_date: dt.date | None = None

    cum_net_deposits = ZERO
    total_investment_pnl = ZERO
    monthly_pnl_map: dict[str, Decimal] = defaultdict(Decimal)
    monthly_start_factor: dict[str, float] = {}
    monthly_end_factor: dict[str, float] = {}

    prev_equity: Decimal | None = None
    for idx, d in enumerate(active_dates):
        eq = daily_equity[d]
        cash_val = daily_cash[d]
        mv_val = daily_mv[d]
        ext_cf = daily_ext_flow[d]
        cum_net_deposits += ext_cf

        if idx == 0 or prev_equity is None:
            daily_pnl = ZERO
            daily_ret = 0.0
        else:
            daily_pnl = eq - prev_equity - ext_cf
            total_investment_pnl += daily_pnl
            if prev_equity > Decimal("1"):
                denom = prev_equity + (ext_cf if ext_cf > ZERO else ZERO)
                daily_ret = float(daily_pnl / denom) if denom > Decimal("1") else 0.0
            elif ext_cf > Decimal("1"):
                daily_ret = float((eq - ext_cf) / ext_cf)
            else:
                daily_ret = 0.0
            # Guard against extreme numerical spikes on near-zero liquidated accounts
            daily_ret = max(-0.95, min(2.0, daily_ret))

        ym = f"{d.year:04d}-{d.month:02d}"
        if ym not in monthly_start_factor:
            monthly_start_factor[ym] = cum_factor

        cum_factor *= 1.0 + daily_ret
        monthly_end_factor[ym] = cum_factor
        monthly_pnl_map[ym] += daily_pnl

        if cum_factor > peak_factor:
            peak_factor = cum_factor
            peak_date = d

        dd_pct = (cum_factor / peak_factor - 1.0) * 100.0 if peak_factor > 0 else 0.0
        if dd_pct < max_dd_pct:
            max_dd_pct = dd_pct
            max_dd_peak_date = peak_date
            max_dd_trough_date = d

        series.append(
            {
                "date": d.isoformat(),
                "equity": format(eq, ".2f"),
                "cash": format(cash_val, ".2f"),
                "market_value": format(mv_val, ".2f"),
                "external_flow": format(ext_cf, ".2f"),
                "net_deposits": format(cum_net_deposits, ".2f"),
                "daily_pnl": format(daily_pnl, ".2f"),
                "daily_return_pct": round(daily_ret * 100.0, 4),
                "cumulative_return_pct": round((cum_factor - 1.0) * 100.0, 2),
                "drawdown_pct": round(dd_pct, 2),
            }
        )
        prev_equity = eq

    monthly_pnl: list[dict[str, Any]] = []
    for ym in sorted(monthly_pnl_map.keys()):
        year_str, month_str = ym.split("-")
        sf = monthly_start_factor.get(ym, 1.0)
        ef = monthly_end_factor.get(ym, sf)
        ret_pct = ((ef / sf) - 1.0) * 100.0 if sf > 0 else 0.0
        monthly_pnl.append(
            {
                "period": ym,
                "year": int(year_str),
                "month": int(month_str),
                "pnl": format(monthly_pnl_map[ym], ".2f"),
                "return_pct": round(ret_pct, 2),
            }
        )

    coverage_pct = (mtm_hits / mtm_total * 100.0) if mtm_total > 0 else 100.0
    latest_pt = series[-1]

    return {
        "summary": {
            "start_date": active_dates[0].isoformat(),
            "end_date": active_dates[-1].isoformat(),
            "latest_equity": latest_pt["equity"],
            "latest_cash": latest_pt["cash"],
            "latest_market_value": latest_pt["market_value"],
            "total_deposits": format(total_deposits, ".2f"),
            "total_withdrawals": format(total_withdrawals, ".2f"),
            "net_deposited": format(total_deposits - total_withdrawals, ".2f"),
            "total_pnl": format(total_investment_pnl, ".2f"),
            "twr_pct": round((cum_factor - 1.0) * 100.0, 2),
            "max_drawdown_pct": round(max_dd_pct, 2),
            "max_drawdown_peak_date": max_dd_peak_date.isoformat() if max_dd_peak_date else None,
            "max_drawdown_trough_date": max_dd_trough_date.isoformat() if max_dd_trough_date else None,
            "valuation_coverage_pct": round(coverage_pct, 1),
            "unpriced_codes": sorted(unpriced_codes),
        },
        "series": series,
        "monthly_pnl": monthly_pnl,
    }


def _empty_equity_response() -> dict[str, Any]:
    return {
        "summary": {
            "start_date": None,
            "end_date": None,
            "latest_equity": "0.00",
            "latest_cash": "0.00",
            "latest_market_value": "0.00",
            "total_deposits": "0.00",
            "total_withdrawals": "0.00",
            "net_deposited": "0.00",
            "total_pnl": "0.00",
            "twr_pct": 0.0,
            "max_drawdown_pct": 0.0,
            "max_drawdown_peak_date": None,
            "max_drawdown_trough_date": None,
            "valuation_coverage_pct": 100.0,
            "unpriced_codes": [],
        },
        "series": [],
        "monthly_pnl": [],
    }
