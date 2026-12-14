/* 基金／ETF 持有策略回測引擎（JavaScript 版）
 * 規則與 engine/backtest.py 完全相同，tests/test_parity.py 會逐筆比對。改規則時兩邊一起改。
 */
(function (root) {
  "use strict";

  const DEFAULTS = {
    strategy: "dca", scenario: "monthly",
    lump_amount: 1000000, dca_months: 12, monthly_amount: 10000, dca_day: 6,
    base_ratio: 0.7, cash_rate: 0.015, exec_lag: 1, buy_fee: 0, min_fee: 0, sell_cost: 0,
    n_days: 10, n_drop: 0.10, n_amount: 10000,
    q_ma: 60, q_dev: 0.10, q_amount: 10000,
    m_ma: 20, m_dev1: 0.10, m_amt1: 10000, m_dev2: 0.20, m_amt2: 20000,
    cooldown: 20, rearm: true,
    kelly_base: "q", kelly_frac: 0.5, kelly_h: 60, kelly_min_n: 20, kelly_cap: 0.5, kelly_fallback: 10000,
    // 盤勢（kol-regime 變化版）：r_lb 日累積報酬 ≥ r_bull 為多頭、≤ −r_bear 為空頭，其餘為盤整。
    // r_basis = "ma" 時改用 r_ma 日均線的 r_lb 日變化。
    r_basis: "ret", r_lb: 20, r_bull: 0.10, r_bear: 0.10, r_ma: 60,
    r_on_bull: true, r_on_side: true, r_on_bear: true,   // 只在勾選的盤勢允許加碼
    // 依盤勢調整投入金額：r_adjust 開啟時，定期投入與加碼金額乘上該盤勢倍數
    r_adjust: false, w_bull: 0.5, w_side: 1.0, w_bear: 1.5,
    // 減碼（正乖離賣出）：賣出持有單位數的比例，賣得的錢進現金部位
    q_up: 0.10, q_sell: 0.20,                          // 季線正乖離 ≥ q_up 賣出 q_sell
    m_up1: 0.10, m_sell1: 0.10, m_up2: 0.20, m_sell2: 0.20,   // 月線正乖離兩級
    // 減碼策略搭配的加碼：fixed 用固定金額（q_amount、m_amt1/2），pct 用當下可用現金的比例
    t_add_mode: "pct", t_add_pct1: 0.30, t_add_pct2: 0.50,
  };
  const REGIME_KEYS = { 1: "bull", 0: "side", "-1": "bear" };
  const DIP = new Set(["dip_n", "dip_q", "dip_m", "kelly", "trim_q", "trim_m"]);
  const TRIM = new Set(["trim_q", "trim_m"]);

  function sma(p, n) {
    const out = new Array(p.length).fill(null);
    let s = 0;
    for (let i = 0; i < p.length; i++) {
      s += p[i];
      if (i >= n) s -= p[i - n];
      if (i >= n - 1) out[i] = s / n;
    }
    return out;
  }

  /* 盤勢：1 多頭、0 盤整、-1 空頭、null 資料不足（均線或回看期不夠長）。只用當天以前的價格。 */
  function regime(p, cfg) {
    const lb = cfg.r_lb | 0, useMa = cfg.r_basis === "ma", ma = useMa ? sma(p, cfg.r_ma | 0) : p;
    const reg = new Array(p.length).fill(null), chg = new Array(p.length).fill(null);
    for (let i = lb; i < p.length; i++) {
      if (lb <= 0 || ma[i] === null || ma[i - lb] === null) continue;
      const c = ma[i] / ma[i - lb] - 1;
      chg[i] = c;
      reg[i] = c >= cfg.r_bull ? 1 : c <= -cfg.r_bear ? -1 : 0;
    }
    return { reg, chg };
  }
  function regimeWeight(r, cfg) {
    return r === 1 ? +cfg.w_bull : r === -1 ? +cfg.w_bear : r === 0 ? +cfg.w_side : 1;
  }
  function regimeAllowed(r, cfg) {
    if (r === null) return true;   // 資料不足時不限制
    return r === 1 ? !!cfg.r_on_bull : r === -1 ? !!cfg.r_on_bear : !!cfg.r_on_side;
  }

  function conditions(p, cfg) {
    const n = cfg.n_days | 0, maq = sma(p, cfg.q_ma | 0), mam = sma(p, cfg.m_ma | 0);
    const { reg } = regime(p, cfg);
    const c = { n: [], q: [], m1: [], m2: [], qu: [], mu1: [], mu2: [] };
    for (let i = 0; i < p.length; i++) {
      const ok = regimeAllowed(reg[i], cfg);
      // 減碼條件（正乖離）不受「允許加碼的盤勢」限制
      const dq = maq[i] === null ? null : p[i] / maq[i] - 1, dmu = mam[i] === null ? null : p[i] / mam[i] - 1;
      c.qu.push(dq !== null && dq >= cfg.q_up);
      c.mu1.push(dmu !== null && dmu >= cfg.m_up1);
      c.mu2.push(dmu !== null && dmu >= cfg.m_up2);
      c.n.push(ok && i >= n && p[i] / p[i - n] - 1 <= -cfg.n_drop);
      c.q.push(ok && maq[i] !== null && p[i] / maq[i] - 1 <= -cfg.q_dev);
      const dm = mam[i] === null ? null : p[i] / mam[i] - 1;
      c.m1.push(ok && dm !== null && dm <= -cfg.m_dev1);
      c.m2.push(ok && dm !== null && dm <= -cfg.m_dev2);
    }
    return c;
  }

  function indicators(p, cfg) {
    const n = cfg.n_days | 0, maq = sma(p, cfg.q_ma | 0), mam = sma(p, cfg.m_ma | 0), rg = regime(p, cfg);
    return {
      reg: rg.reg, reg_chg: rg.chg,
      ret_n: p.map((v, i) => (i < n ? null : v / p[i - n] - 1)),
      dev_q: p.map((v, i) => (maq[i] === null ? null : v / maq[i] - 1)),
      dev_m: p.map((v, i) => (mam[i] === null ? null : v / mam[i] - 1)),
      ma_q: maq, ma_m: mam,
    };
  }

  function fires(cond, cooldown, rearm) {
    const out = new Array(cond.length).fill(false);
    let armed = true, last = -1e9;
    for (let i = 0; i < cond.length; i++) {
      if (cond[i]) {
        if (armed && i - last >= cooldown) {
          out[i] = true; last = i;
          if (rearm) armed = false;
        }
      } else armed = true;
    }
    return out;
  }

  function kellyStats(p, fire, i, lag, h) {
    const rets = [];
    for (let j = 0; j < i; j++) if (fire[j] && j + lag + h <= i) rets.push(p[j + lag + h] / p[j + lag] - 1);
    const n = rets.length;
    if (n === 0) return { f: null, n: 0, pw: NaN, b: NaN };
    const wins = rets.filter((r) => r > 0), losses = rets.filter((r) => r <= 0).map((r) => -r);
    const pw = wins.length / n;
    if (!losses.length) return { f: pw, n, pw, b: Infinity };
    if (!wins.length) return { f: -1, n, pw: 0, b: 0 };
    const b = (wins.reduce((a, x) => a + x, 0) / wins.length) / (losses.reduce((a, x) => a + x, 0) / losses.length);
    if (b <= 0) return { f: -1, n, pw, b };
    return { f: pw - (1 - pw) / b, n, pw, b };
  }

  function scheduleIndices(dates, start, end, day) {
    const out = [];
    let cur = null, chosen = null, lastIn = null;
    for (let i = start; i <= end; i++) {
      const ym = dates[i].slice(0, 7);
      if (ym !== cur) {
        if (cur !== null) out.push(chosen !== null ? chosen : lastIn);
        cur = ym; chosen = null;
      }
      if (chosen === null && parseInt(dates[i].slice(8, 10), 10) >= day) chosen = i;
      lastIn = i;
    }
    if (cur !== null) out.push(chosen !== null ? chosen : lastIn);
    return out;
  }

  function dayDiff(a, b) {
    const ta = Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
    const tb = Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10));
    return Math.round((tb - ta) / 86400000);
  }

  function xirr(flows) {
    if (!flows.length || flows.every((f) => f[1] >= 0) || flows.every((f) => f[1] <= 0)) return null;
    const d0 = flows[0][0];
    const ts = flows.map(([d, f]) => [dayDiff(d0, d) / 365, f]);
    const npv = (r) => ts.reduce((a, [t, f]) => a + f / Math.pow(1 + r, t), 0);
    let lo = -0.99, hi = 10, flo = npv(lo), fhi = npv(hi);
    if (flo * fhi > 0) return null;
    for (let k = 0; k < 200; k++) {
      const mid = (lo + hi) / 2, fm = npv(mid);
      if (flo * fm <= 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
    }
    return (lo + hi) / 2;
  }

  function run(dates, prices, params, start, end) {
    const cfg = Object.assign({}, DEFAULTS, params || {});
    const p = prices.map(Number);
    let s = 0, e = dates.length - 1;
    if (start) s = dates.findIndex((d) => d >= start);
    if (end) { for (let i = dates.length - 1; i >= 0; i--) if (dates[i] <= end) { e = i; break; } }
    const strat = cfg.strategy, scen = cfg.scenario, lag = cfg.exec_lag | 0, isDip = DIP.has(strat), isTrim = TRIM.has(strat);

    const cond = conditions(p, cfg), REG = regime(p, cfg).reg;
    const regDays = { bull: 0, side: 0, bear: 0, na: 0 }, regTrig = { bull: 0, side: 0, bear: 0, na: 0 };
    const cd = cfg.cooldown | 0, ra = !!cfg.rearm;
    const F = {}; for (const k of Object.keys(cond)) F[k] = fires(cond[k], cd, ra);
    const sched = scheduleIndices(dates, s, e, cfg.dca_day | 0);
    const lumpK = Math.max(1, cfg.dca_months | 0);
    const schedSet = new Set(scen === "lump" ? sched.slice(0, lumpK) : sched);
    const adj = !!cfg.r_adjust, schedAll = new Set(sched);
    // 定期投入用前一交易日的盤勢（當天淨值下單時還不知道）；加碼用訊號日盤勢（成交在其後）
    const wSched = (i) => (adj ? regimeWeight(i > 0 ? REG[i - 1] : null, cfg) : 1);
    const wInfo = (w) => (adj ? { reg_w: w } : null);
    let lumpBudget = scen === "lump" ? cfg.lump_amount * (isDip ? cfg.base_ratio : 1) : 0;   // 單筆情境尚未排入的本金

    const g = Math.pow(1 + cfg.cash_rate, 1 / 252);
    let units = 0, baseCash = 0, reserve = 0, committed = 0, spentNet = 0, contribTotal = 0;
    const flows = [], pending = new Map(), pendingSell = new Map();
    const res = { summary: {}, dates: [], wealth: [], contrib: [], twr: [], trades: [], cash: [] };
    let nSell = 0, sellAmount = 0, sellFee = 0;
    let twrIdx = 1, wPrev = 0, sumCash = 0, sumW = 0;
    const dailyR = [];
    let nSig = 0, nSkip = 0, nTrig = 0, nKellyZero = 0, sigAmount = 0;

    function buy(i, amt, kind, info) {
      if (amt <= 0) return 0;
      const fee = (cfg.buy_fee > 0 || cfg.min_fee > 0) ? Math.max(amt * cfg.buy_fee, cfg.min_fee) : 0;
      if (amt <= fee) return 0;
      const u = (amt - fee) / p[i];
      units += u; spentNet += amt - fee;
      res.trades.push(Object.assign({ date: dates[i], kind, amount: amt, fee, price: p[i], units: u }, info || {}));
      return amt;
    }

    for (let i = s; i <= e; i++) {
      if (i > s) { baseCash *= g; reserve *= g; }
      const wPre = units * p[i] + baseCash + reserve;
      if (wPrev > 0) { const r = wPre / wPrev - 1; twrIdx *= 1 + r; dailyR.push(r); }

      let inflow = 0;
      if (scen === "lump" && i === s) {
        inflow = +cfg.lump_amount;
        if (strat === "bh") baseCash += inflow;
        else if (isDip) { baseCash += inflow * cfg.base_ratio; reserve += inflow * (1 - cfg.base_ratio); }
        else baseCash += inflow;
      } else if (scen === "monthly" && schedSet.has(i)) {
        inflow = +cfg.monthly_amount;
        if (isDip) { baseCash += inflow * cfg.base_ratio; reserve += inflow * (1 - cfg.base_ratio); }
        else baseCash += inflow;
      }
      if (inflow) { contribTotal += inflow; flows.push([dates[i], -inflow]); }

      if (scen === "lump") {
        if (strat === "bh" && i === s) baseCash -= buy(i, baseCash, "lump");
        else if (strat !== "bh" && !adj && schedSet.has(i)) {
          const totalBase = cfg.lump_amount * (isDip ? cfg.base_ratio : 1);
          baseCash -= buy(i, Math.min(totalBase / lumpK, baseCash), "dca");
        } else if (strat !== "bh" && adj && schedAll.has(i) && lumpBudget > 0.005) {
          // 依盤勢：每月目標 = 基本分期金額 × 倍數；沒投完的本金順延到後面月份（利息不投入，與原規則相同）
          const totalBase = cfg.lump_amount * (isDip ? cfg.base_ratio : 1), w = wSched(i);
          const amt = Math.min((totalBase / lumpK) * w, lumpBudget, baseCash);
          lumpBudget -= amt;
          baseCash -= buy(i, amt, "dca", wInfo(w));
        }
      } else if (schedSet.has(i)) {
        if (!adj) baseCash -= buy(i, baseCash, "dca");
        else {
          // 依盤勢：每月目標 = 當月入帳的基本投入 × 倍數；不足時動用先前留下的現金，多的留著
          const w = wSched(i), tgt = cfg.monthly_amount * (isDip ? cfg.base_ratio : 1) * w;
          baseCash -= buy(i, Math.min(tgt, baseCash), "dca", wInfo(w));
        }
      }

      if (isDip) {
        let amt = 0, info = null;
        const triggered = (strat === "dip_n" && F.n[i]) || ((strat === "dip_q" || strat === "trim_q") && F.q[i]) ||
          ((strat === "dip_m" || strat === "trim_m") && (F.m1[i] || F.m2[i])) || (strat === "kelly" && F[cfg.kelly_base][i]);
        if (triggered) { nTrig++; regTrig[REGIME_KEYS[REG[i]] || "na"]++; }
        const tPct = isTrim && cfg.t_add_mode === "pct", availNow = Math.max(reserve - committed, 0);
        if (strat === "trim_q" && F.q[i]) {
          amt = tPct ? cfg.t_add_pct1 * availNow : cfg.q_amount;
          if (tPct) info = { add_pct: cfg.t_add_pct1 };
        } else if (strat === "trim_m" && (F.m1[i] || F.m2[i])) {
          if (tPct) { const pc = Math.min((F.m1[i] ? cfg.t_add_pct1 : 0) + (F.m2[i] ? cfg.t_add_pct2 : 0), 1); amt = pc * availNow; info = { add_pct: pc }; }
          else amt = (F.m1[i] ? cfg.m_amt1 : 0) + (F.m2[i] ? cfg.m_amt2 : 0);
        } else if (strat === "dip_n" && F.n[i]) amt = cfg.n_amount;
        else if (strat === "dip_q" && F.q[i]) amt = cfg.q_amount;
        else if (strat === "dip_m") amt = (F.m1[i] ? cfg.m_amt1 : 0) + (F.m2[i] ? cfg.m_amt2 : 0);
        else if (strat === "kelly" && F[cfg.kelly_base][i]) {
          const k = kellyStats(p, F[cfg.kelly_base], i, lag, cfg.kelly_h | 0);
          const avail = reserve - committed;
          if (k.n < (cfg.kelly_min_n | 0) || k.f === null) {
            amt = cfg.kelly_fallback;
            info = { kelly_f: k.f, kelly_n: k.n, kelly_mode: "fallback" };
          } else {
            const frac = Math.min(Math.max(k.f * cfg.kelly_frac, 0), cfg.kelly_cap);
            amt = frac * avail;
            if (frac <= 0) nKellyZero++;
            info = { kelly_f: k.f, kelly_n: k.n, kelly_mode: "kelly", kelly_pw: k.pw, kelly_b: k.b };
          }
        }
        if (amt > 0 && adj) {
          const w = regimeWeight(REG[i], cfg);
          amt *= w; info = Object.assign({}, info || {}, { reg_w: w });
        }
        if (amt > 0) {
          nSig++;
          const avail = reserve - committed;
          amt = Math.min(amt, Math.max(avail, 0));
          if (amt <= 0 || i + lag > e) nSkip++;
          else {
            committed += amt;
            if (!pending.has(i + lag)) pending.set(i + lag, []);
            pending.get(i + lag).push([amt, Object.assign({}, info || {}, { signal_date: dates[i] })]);
          }
        }
      }

      if (isTrim) {
        const frac = strat === "trim_q" ? (F.qu[i] ? cfg.q_sell : 0) : Math.min((F.mu1[i] ? cfg.m_sell1 : 0) + (F.mu2[i] ? cfg.m_sell2 : 0), 1);
        if (frac > 0 && i + lag <= e) {
          if (!pendingSell.has(i + lag)) pendingSell.set(i + lag, []);
          pendingSell.get(i + lag).push({ frac, signal_date: dates[i] });
        }
      }
      // 先賣後買：同一天的減碼先執行，賣得的錢可供當天的加碼使用
      for (const sl of pendingSell.get(i) || []) {
        if (units <= 0) continue;
        const u = units * sl.frac, gross = u * p[i], fee = gross * cfg.sell_cost;
        units -= u; spentNet *= 1 - sl.frac; reserve += gross - fee;
        nSell++; sellAmount += gross; sellFee += fee;
        res.trades.push({ date: dates[i], kind: "sell", amount: gross, fee, price: p[i], units: -u, signal_date: sl.signal_date, sell_frac: sl.frac });
      }
      pendingSell.delete(i);
      const due = pending.get(i) || [];
      pending.delete(i);
      for (const [amt, info] of due) {
        committed -= amt;
        const used = buy(i, amt, "signal", info);
        reserve -= used; sigAmount += used;
      }

      regDays[REGIME_KEYS[REG[i]] || "na"]++;
      for (let t = res.trades.length - 1; t >= 0 && res.trades[t].date === dates[i]; t--) res.trades[t].cash_after = baseCash + reserve;
      res.cash.push(baseCash + reserve);
      const w = units * p[i] + baseCash + reserve;
      res.dates.push(dates[i]); res.wealth.push(w); res.contrib.push(contribTotal); res.twr.push(twrIdx);
      sumCash += baseCash + reserve; sumW += w; wPrev = w;
    }

    const finalLiq = units * p[e] * (1 - cfg.sell_cost) + baseCash + reserve;
    let peak = -1, mdd = 0;
    for (const v of res.twr) { peak = Math.max(peak, v); mdd = Math.min(mdd, v / peak - 1); }
    const nd = dailyR.length, meanR = nd ? dailyR.reduce((a, x) => a + x, 0) / nd : 0;
    const vol = nd > 1 ? Math.sqrt(dailyR.reduce((a, r) => a + (r - meanR) ** 2, 0) / (nd - 1)) * Math.sqrt(252) : 0;
    const yrs = e > s ? (e - s) / 252 : 0;
    let sp = 0; for (let i = s; i <= e; i++) sp += p[i];
    const avgPrice = sp / (e - s + 1), avgCost = units > 0 ? spentNet / units : null;
    res.summary = {
      strategy: strat, scenario: scen, start: dates[s], end: dates[e],
      final_value: finalLiq, total_contrib: contribTotal, profit: finalLiq - contribTotal,
      total_return: contribTotal ? finalLiq / contribTotal - 1 : null,
      xirr: xirr(flows.concat([[dates[e], finalLiq]])),
      twr_ann: yrs > 0 ? Math.pow(twrIdx, 1 / yrs) - 1 : null,
      mdd, vol, avg_cost: avgCost, avg_price: avgPrice,
      cost_vs_price: avgCost ? avgCost / avgPrice - 1 : null,
      idle_cash_ratio: sumW ? sumCash / sumW : null,
      n_triggers: nTrig, n_kelly_zero: nKellyZero, n_signals: nSig, n_signal_skipped: nSkip,
      signal_amount: sigAmount, cash_left: baseCash + reserve, n_trades: res.trades.length,
      regime_days: regDays, regime_triggers: regTrig,
      n_sells: nSell, sell_amount: sellAmount, sell_fee: sellFee,
    };
    res.regime = REG.slice(s, e + 1);
    return res;
  }

  /* 儀表板：以最新一個交易日判斷各策略是否觸發（與回測相同的冷卻規則） */
  function todayStatus(dates, prices, params) {
    const cfg = Object.assign({}, DEFAULTS, params || {});
    const p = prices.map(Number), i = p.length - 1;
    const ind = indicators(p, cfg), cond = conditions(p, cfg);
    const cd = cfg.cooldown | 0, ra = !!cfg.rearm;
    const st = {};
    for (const k of ["n", "q", "m1", "m2", "qu", "mu1", "mu2"]) {
      const f = fires(cond[k], cd, ra);
      let last = -1; for (let j = i; j >= 0; j--) if (f[j]) { last = j; break; }
      st[k] = {
        cond: cond[k][i], fire: f[i], last_fire: last >= 0 ? dates[last] : null,
        cooldown_left: last >= 0 && !f[i] ? Math.max(0, cd - (i - last)) : 0,
        waiting_rearm: ra && cond[k][i] && !f[i],
      };
    }
    const kb = cfg.kelly_base, fk = fires(cond[kb], cd, ra);
    const k = kellyStats(p, fk, i, cfg.exec_lag | 0, cfg.kelly_h | 0);
    return {
      date: dates[i], price: p[i],
      ret_n: ind.ret_n[i], dev_q: ind.dev_q[i], dev_m: ind.dev_m[i],
      regime: ind.reg[i], regime_chg: ind.reg_chg[i], regime_allowed: regimeAllowed(ind.reg[i], cfg),
      status: st, kelly: k,
    };
  }

  const api = { DEFAULTS, DIP, TRIM, sma, regime, regimeAllowed, regimeWeight, conditions, indicators, fires, kellyStats, scheduleIndices, xirr, run, todayStatus };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FundEngine = api;
})(typeof self !== "undefined" ? self : this);
