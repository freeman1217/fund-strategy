/* 基金投資策略網站：畫面邏輯。計算一律交給 engine.js（FundEngine）。 */
(function () {
  "use strict";
  const E = window.FundEngine;
  const $ = (s, r = document) => r.querySelector(s);
  const LS_DASH = "fss.dash.v1", LS_LOG = "fss.log.v1", LS_BT = "fss.bt.v1", LS_TRACK = "fss.track.v1", LS_CUSTOM = "fss.custom.v1";

  const STRAT_NAMES = { bh: "長期持有", dca: "定期定額", dip_n: "N 日跌幅加碼", dip_q: "季線乖離加碼", dip_m: "月線乖離分級加碼", kelly: "Kelly 加碼", trim_q: "季線乖離減碼", trim_m: "月線乖離分級減碼" };
  const STRAT_COLORS = { bh: "var(--series-1)", dca: "var(--series-2)", dip_n: "var(--series-3)", dip_q: "var(--series-4)", dip_m: "var(--series-5)", kelly: "var(--series-6)", trim_q: "var(--series-7)", trim_m: "var(--series-8)" };
  const DIPS = ["dip_n", "dip_q", "dip_m", "kelly", "trim_q", "trim_m"];
  const DASH_STRATS = ["dip_n", "dip_q", "dip_m", "kelly", "trim_q", "trim_m"];
  const COND_FOR = { dip_n: "n", dip_q: "q", dip_m: "m1", trim_q: "q", trim_m: "m1" };

  const S = { items: [], demo: false, prices: {}, dash: null, generated: null, features: {} };
  // 功能開關：公開版 manifest 可設 features.regime = false，隱藏所有盤勢相關介面（引擎預設不受盤勢影響）
  const REG = () => S.features.regime !== false;

  // ---------- 小工具 ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 預覽環境可能不允許 */ } },
  };
  const money = (x) => (x === null || x === undefined || isNaN(x) ? "–" : (Math.round(x) || 0).toLocaleString("zh-TW"));
  const pct = (x, d = 2) => (x === null || x === undefined || isNaN(x) ? "–" : (x * 100).toFixed(d) + "%");
  const num = (x, d = 2) => (x === null || x === undefined || isNaN(x) ? "–" : Number(x).toLocaleString("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: d }));
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  async function getJSON(url) { const r = await fetch(url, { cache: "no-cache" }); if (!r.ok) throw new Error(url); return r.json(); }

  async function loadManifest() {
    try {
      const m = await getJSON("data/manifest.json");
      const items = Array.isArray(m) ? m : m.items;
      if (items && items.length) {
        S.items = items; S.generated = m.generated_at || null; S.features = m.features || {};
        if (m.public_note) { $("#demo-banner").textContent = m.public_note; $("#demo-banner").hidden = false; }
        return;
      }
    } catch (e) { /* 改用示範資料 */ }
    S.items = await getJSON("demo/manifest.json");
    S.demo = true;
    $("#demo-banner").hidden = false;
  }
  function addCustomItems() {
    S.items = S.items.filter((x) => !x.custom).concat(store.get(LS_CUSTOM, []).map((c) => Object.assign({}, c, { csv: undefined })));
  }

  async function loadPrices(id) {
    if (S.prices[id]) return S.prices[id];
    const cust = store.get(LS_CUSTOM, []).find((c) => c.id === id);
    const url = S.demo ? `demo/${id}.csv` : `data/prices/${id}.csv`;
    const txt = cust ? cust.csv : await (await fetch(url, { cache: "no-cache" })).text();
    const lines = txt.trim().split(/\r?\n/);
    const head = lines[0].split(",");
    const iD = head.indexOf("date"), iC = head.indexOf("close"), iA = head.indexOf("adj_close");
    const dates = [], close = [], adj = [];
    for (let k = 1; k < lines.length; k++) {
      const c = lines[k].split(",");
      const a = parseFloat(c[iA >= 0 ? iA : iC]), cl = parseFloat(c[iC]);
      if (!c[iD] || isNaN(a)) continue;
      dates.push(c[iD]); close.push(cl); adj.push(a);
    }
    S.prices[id] = { dates, close, adj };
    return S.prices[id];
  }

  // ---------- 表單 ----------
  const PARAM_FIELDS = [
    { g: "N 日跌幅加碼" },
    { k: "n_days", l: "回看天數 N", t: "int" }, { k: "n_drop", l: "跌幅門檻 X", t: "pct" }, { k: "n_amount", l: "加碼金額", t: "money" },
    { g: "季線乖離加碼" },
    { k: "q_ma", l: "均線天數", t: "int" }, { k: "q_dev", l: "負乖離門檻 X", t: "pct" }, { k: "q_amount", l: "加碼金額", t: "money" },
    { g: "月線乖離分級加碼" },
    { k: "m_ma", l: "均線天數", t: "int" }, { k: "m_dev1", l: "第一級門檻 X1", t: "pct" }, { k: "m_amt1", l: "第一級金額", t: "money" },
    { k: "m_dev2", l: "第二級門檻 X2", t: "pct" }, { k: "m_amt2", l: "第二級金額", t: "money" },
    { g: "冷卻與重新觸發" },
    { k: "cooldown", l: "冷卻期（交易日）", t: "int" }, { k: "rearm", l: "條件需先解除才能再觸發", t: "bool" },
    { g: "Kelly 加碼" },
    { k: "kelly_base", l: "觸發條件", t: "sel", o: [["n", "N 日跌幅"], ["q", "季線乖離"], ["m1", "月線乖離第一級"]] },
    { k: "kelly_frac", l: "Kelly 折數", t: "float" }, { k: "kelly_h", l: "評估持有天數 H", t: "int" },
    { k: "kelly_min_n", l: "最少事件數", t: "int" }, { k: "kelly_cap", l: "單次上限（占預備金）", t: "pct" },
    { k: "kelly_fallback", l: "事件不足時固定金額", t: "money" },
    { g: "盤勢定義（多頭／盤整／空頭）", reg: true },
    { k: "r_basis", l: "判斷依據", t: "sel", o: [["ret", "N 日累積報酬"], ["ma", "均線的 N 日變化"]] },
    { k: "r_lb", l: "回看天數 N", t: "int" },
    { k: "r_bull", l: "≥ 此值為多頭", t: "pct" }, { k: "r_bear", l: "≤ 負此值為空頭", t: "pct" },
    { k: "r_ma", l: "均線天數（依據為均線時）", t: "int" },
    { k: "r_on_bull", l: "多頭時允許加碼", t: "bool" }, { k: "r_on_side", l: "盤整時允許加碼", t: "bool" },
    { k: "r_on_bear", l: "空頭時允許加碼", t: "bool" },
    { g: "減碼（正乖離賣出，賣得的錢進現金部位）" },
    { k: "q_up", l: "季線正乖離門檻", t: "pct" }, { k: "q_sell", l: "賣出持有比例", t: "pct" },
    { k: "m_up1", l: "月線正乖離第一級", t: "pct" }, { k: "m_sell1", l: "第一級賣出比例", t: "pct" },
    { k: "m_up2", l: "月線正乖離第二級", t: "pct" }, { k: "m_sell2", l: "第二級賣出比例", t: "pct" },
    { k: "t_add_mode", l: "減碼策略的加碼方式", t: "sel", o: [["pct", "現金部位比例"], ["fixed", "固定金額"]] },
    { k: "t_add_pct1", l: "加碼投入現金比例（季線／月線第一級）", t: "pct" }, { k: "t_add_pct2", l: "月線第二級再加投入比例", t: "pct" },
    { g: "依盤勢調整投入金額（倍數 × 原金額）", reg: true },
    { k: "w_bull", l: "多頭倍數", t: "float" }, { k: "w_side", l: "盤整倍數", t: "float" }, { k: "w_bear", l: "空頭倍數", t: "float" },
  ];
  // 盤勢相關欄位：從「盤勢定義」群組到「減碼」群組之前，以及「依盤勢調整」群組
  function paramFields() {
    if (REG()) return PARAM_FIELDS;
    const out = []; let skip = false;
    for (const f of PARAM_FIELDS) { if (f.g) skip = !!f.reg; if (!skip) out.push(f); }
    return out;
  }
  const regLabel = (p) => (p.r_basis === "ma" ? `${p.r_ma} 日均線 ${p.r_lb} 日變化` : `${p.r_lb} 日報酬`);
  const REG_NAME = { 1: "多頭", 0: "盤整", "-1": "空頭" }, REG_CLS = { 1: "b-bull", 0: "b-side", "-1": "b-bear" };
  function regBadge(r, chg, label) {
    if (r === null || r === undefined) return `<span class="badge b-idle">資料不足</span>`;
    return `<span class="badge ${REG_CLS[r]}">${REG_NAME[r]}</span><small style="display:block;color:var(--text-muted);font-size:12px">${label} ${pct(chg)}</small>`;
  }
  function regBands(reg) {
    const out = []; let st = null, v = null;
    for (let i = 0; i <= reg.length; i++) {
      const r = i < reg.length ? reg[i] : null;
      if (r !== v) { if (v === 1 || v === -1) out.push({ from: st, to: i - 1, color: v === 1 ? "var(--good)" : "var(--crit)" }); st = i; v = r; }
    }
    return out;
  }
  const BAND_LEGEND = `<span><i style="background:var(--good);opacity:.18"></i>多頭</span><span><i style="background:var(--crit);opacity:.18"></i>空頭</span>`;

  function fieldHTML(f, v, prefix) {
    if (f.g) return `<div class="group">${f.g}</div>`;
    const id = `${prefix}-${f.k}`;
    if (f.t === "bool") return `<label class="chk"><input type="checkbox" id="${id}" ${v ? "checked" : ""}>${f.l}</label>`;
    if (f.t === "sel") return `<label>${f.l}<select id="${id}">${f.o.map(([a, b]) => `<option value="${a}" ${a === v ? "selected" : ""}>${b}</option>`).join("")}</select></label>`;
    if (f.t === "date") return `<label>${f.l}<input type="date" id="${id}" value="${v || ""}"></label>`;
    const shown = f.t === "pct" ? +(v * 100).toFixed(4) : v;
    const step = f.t === "pct" ? "0.1" : f.t === "float" ? "0.05" : f.t === "money" ? "1000" : "1";
    return `<label>${f.l}${f.t === "pct" ? "（%）" : ""}<input type="number" id="${id}" value="${shown}" step="${step}"></label>`;
  }
  function readFields(fields, prefix) {
    const out = {};
    for (const f of fields) {
      if (f.g) continue;
      const el = document.getElementById(`${prefix}-${f.k}`);
      if (!el) continue;
      if (f.t === "bool") out[f.k] = el.checked;
      else if (f.t === "sel" || f.t === "date") out[f.k] = el.value;
      else { const x = parseFloat(el.value); out[f.k] = f.t === "pct" ? x / 100 : x; }
    }
    return out;
  }

  // ---------- 圖表（SVG 折線，含十字線與提示） ----------
  function niceTicks(lo, hi, n = 5) {
    const span = hi - lo || Math.abs(hi) || 1, raw = span / n, mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= n) || mag * 10;
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
    return out;
  }
  function lineChart(el, { dates, series, markers = [], bands = [], yfmt = money, legendExtra = "" }) {
    const W = el.clientWidth || 600, H = el.classList.contains("tall") ? 360 : 280;
    const m = { l: 64, r: 14, t: 8, b: 26 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    let lo = Infinity, hi = -Infinity;
    for (const s of series) for (const v of s.values) if (v !== null && !isNaN(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (s0(series)) { lo = Math.min(lo, 0); }
    if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 1; }
    if (hi - lo < 1e-9) { const d = Math.abs(hi) * 0.05 || 1; lo -= d; hi += d; }
    const pad = (hi - lo) * 0.05; lo -= pad; hi += pad;
    const n = dates.length, X = (i) => m.l + (n <= 1 ? 0 : (i / (n - 1)) * pw), Y = (v) => m.t + ph - ((v - lo) / (hi - lo)) * ph;
    const yt = niceTicks(lo, hi);
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img">`;
    for (const b of bands) { const x0 = X(b.from), x1 = X(b.to); svg += `<rect x="${x0}" y="${m.t}" width="${Math.max(x1 - x0, 1)}" height="${ph}" fill="${b.color}" opacity="0.12"/>`; }
    for (const t of yt) svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--grid)"/><text x="${m.l - 8}" y="${Y(t) + 4}" text-anchor="end" font-size="11" fill="var(--text-secondary)">${yfmt(t)}</text>`;
    let lastYear = null;
    const years = new Set(dates.map((d) => d.slice(0, 4)));
    const every = Math.ceil(years.size / Math.max(2, Math.floor(pw / 70)));
    dates.forEach((d, i) => {
      const y = d.slice(0, 4);
      if (y !== lastYear) {
        lastYear = y;
        if (i > 0 && (+y % every === 0 || years.size <= 6)) svg += `<line x1="${X(i)}" x2="${X(i)}" y1="${m.t + ph}" y2="${m.t + ph + 4}" stroke="var(--text-muted)"/><text x="${X(i)}" y="${H - 6}" text-anchor="middle" font-size="11" fill="var(--text-secondary)">${y}</text>`;
      }
    });
    if (years.size <= 2) svg += `<text x="${m.l}" y="${H - 6}" font-size="11" fill="var(--text-secondary)">${dates[0]}</text><text x="${W - m.r}" y="${H - 6}" text-anchor="end" font-size="11" fill="var(--text-secondary)">${dates[n - 1]}</text>`;
    svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${m.t + ph}" y2="${m.t + ph}" stroke="var(--text-muted)"/>`;
    const step = Math.max(1, Math.floor(n / (pw * 1.5)));
    for (const s of series) {
      let d = "", pen = false;
      for (let i = 0; i < n; i += step) {
        const v = s.values[i];
        if (v === null || isNaN(v)) { pen = false; continue; }
        d += (pen ? "L" : "M") + X(i).toFixed(1) + " " + Y(v).toFixed(1); pen = true;
      }
      const v = s.values[n - 1]; if (v !== null && !isNaN(v)) d += "L" + X(n - 1).toFixed(1) + " " + Y(v).toFixed(1);
      svg += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width || 2}" ${s.dash ? 'stroke-dasharray="5 4"' : ""} stroke-linejoin="round" stroke-linecap="round"/>`;
    }
    for (const mk of markers) {
      const v = mk.value; if (v === null || isNaN(v)) continue;
      svg += `<circle cx="${X(mk.i)}" cy="${Y(v)}" r="5" fill="${mk.color}" stroke="var(--surface-1)" stroke-width="2"/>`;
    }
    svg += `<line class="xh" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="var(--text-muted)" stroke-dasharray="3 3" visibility="hidden"/>`;
    svg += `<rect x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;
    const legend = `<div class="legend">${series.filter((s) => !s.noLegend).map((s) => `<span><i ${s.dash ? `class="dash" style="background:repeating-linear-gradient(90deg, ${s.color} 0 4px, transparent 4px 7px)"` : `style="background:${s.color}"`}></i>${esc(s.name)}</span>`).join("")}${legendExtra}</div>`;
    el.innerHTML = legend + `<div class="plot">${svg}</div>`;
    // 重新以實際高度繪製一次的成本不必要；改用 viewBox 縮放
    const svgEl = el.querySelector("svg"), xh = el.querySelector(".xh"), tip = $("#tip");
    function move(ev) {
      const pt = ev.touches ? ev.touches[0] : ev;
      const r = svgEl.getBoundingClientRect(), x = (pt.clientX - r.left) * (W / r.width);
      const i = Math.max(0, Math.min(n - 1, Math.round(((x - m.l) / pw) * (n - 1))));
      xh.setAttribute("x1", X(i)); xh.setAttribute("x2", X(i)); xh.setAttribute("visibility", "visible");
      const rows = series.map((s) => `<div class="row"><span><i style="background:${s.dash ? "var(--text-secondary)" : s.color}"></i>${esc(s.name)}</span><b>${yfmt(s.values[i])}</b></div>`).join("");
      const mk = markers.filter((q) => q.i === i).map((q) => `<div>${esc(q.label)}</div>`).join("");
      tip.innerHTML = `<div><b>${dates[i]}</b></div>${rows}${mk}`;
      tip.hidden = false;
      const tx = pt.clientX + 14, ty = pt.clientY + 14;
      tip.style.left = Math.min(tx, window.innerWidth - tip.offsetWidth - 8) + "px";
      tip.style.top = Math.min(ty, window.innerHeight - tip.offsetHeight - 8) + "px";
    }
    function leave() { xh.setAttribute("visibility", "hidden"); tip.hidden = true; }
    svgEl.addEventListener("mousemove", move); svgEl.addEventListener("mouseleave", leave);
    svgEl.addEventListener("touchmove", move, { passive: true }); svgEl.addEventListener("touchend", leave);
  }
  function s0(series) { return series.some((s) => s.zero); }

  // ---------- 追蹤清單（預設／自訂） ----------
  const isDefault = (x) => !x.custom && x.default !== false;
  function trackCfg() { return store.get(LS_TRACK, { mode: "default", ids: null }); }
  function trackedItems() {
    const t = trackCfg();
    if (t.mode !== "custom") return S.items.filter(isDefault);
    const ids = t.ids || S.items.filter(isDefault).map((x) => x.id);
    return S.items.filter((x) => ids.includes(x.id));
  }
  function renderTrack() {
    const t = trackCfg(), custom = t.mode === "custom";
    document.querySelectorAll('input[name="track-mode"]').forEach((r) => { r.checked = r.value === (custom ? "custom" : "default"); });
    const on = new Set(trackedItems().map((x) => x.id));
    $("#track-list").innerHTML = S.items.map((x) => `<label class="chk"><input type="checkbox" data-trk="${esc(x.id)}" ${on.has(x.id) ? "checked" : ""} ${custom ? "" : "disabled"}>${esc(x.name)}${x.custom ? "（自訂）" : ""}</label>`).join("");
    $("#custom-add").hidden = !custom;
    $("#track-summary").textContent = `${custom ? "自訂" : "預設清單"}，${on.size} 檔`;
    $("#track-list").querySelectorAll("[data-trk]").forEach((c) => c.onchange = () => {
      const ids = [...$("#track-list").querySelectorAll("[data-trk]")].filter((q) => q.checked).map((q) => q.dataset.trk);
      store.set(LS_TRACK, { mode: "custom", ids }); renderTrack(); renderDash();
    });
  }
  function parseCustomCsv(txt) {
    const lines = txt.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    const head = lines[0].split(",").map((h) => h.trim().toLowerCase());
    if (!head.includes("date") || !head.includes("close")) throw new Error("CSV 第一列需要 date 與 close 欄");
    const rows = lines.slice(1).map((l) => l.split(",")).filter((c) => /^\d{4}-\d{2}-\d{2}$/.test((c[head.indexOf("date")] || "").trim()));
    if (rows.length < 30) throw new Error(`有效資料只有 ${rows.length} 列，至少需要 30 列`);
    rows.sort((a, b) => (a[head.indexOf("date")] < b[head.indexOf("date")] ? -1 : 1));
    const iA = head.indexOf("adj_close");
    return "date,close,adj_close\n" + rows.map((c) => { const d = c[head.indexOf("date")].trim(), cl = c[head.indexOf("close")].trim(); return `${d},${cl},${iA >= 0 && c[iA] ? c[iA].trim() : cl}`; }).join("\n");
  }
  async function addCustom() {
    const name = $("#c-name").value.trim(), type = $("#c-type").value, f = $("#c-file").files[0];
    if (!name) { $("#c-name").focus(); return; }
    if (!f) { $("#c-file").focus(); return; }
    let csv;
    try { csv = parseCustomCsv(await f.text()); } catch (e) { alert(e.message); return; }
    const ds = csv.split("\n").slice(1).map((l) => l.split(",")[0]);
    const cost = type === "etf" ? { exec_lag: 1, buy_fee: 0.001425, min_fee: 20, sell_cost: 0.002425 } : { exec_lag: type === "fund_offshore" ? 2 : 1, buy_fee: 0, min_fee: 0, sell_cost: 0 };
    const item = Object.assign({ id: "C" + Date.now().toString(36).toUpperCase(), name, type, custom: true, source: "自行上傳", first_date: ds[0], last_date: ds[ds.length - 1], rows: ds.length, note: "自訂；只存在這台裝置", csv }, cost);
    const list = store.get(LS_CUSTOM, []); list.push(item); store.set(LS_CUSTOM, list);
    if (!store.get(LS_CUSTOM, []).some((c) => c.id === item.id)) { alert("瀏覽器儲存空間不足，未能儲存"); return; }
    const t = trackCfg(); const ids = t.ids || S.items.filter(isDefault).map((x) => x.id);
    store.set(LS_TRACK, { mode: "custom", ids: ids.concat(item.id) });
    $("#c-name").value = ""; $("#c-file").value = "";
    addCustomItems(); renderTrack(); renderBtForm(); renderLib(); renderDash();
  }
  function removeCustom(id) {
    if (!confirm("刪除這個自訂標的？價格資料會從這台裝置移除。")) return;
    store.set(LS_CUSTOM, store.get(LS_CUSTOM, []).filter((c) => c.id !== id));
    delete S.prices[id];
    addCustomItems(); renderTrack(); renderBtForm(); renderLib(); renderDash();
  }

  // ---------- 儀表板 ----------
  function dashCfg() {
    const saved = store.get(LS_DASH, null);
    const base = S.dash || {};
    const params = Object.assign({}, E.DEFAULTS, base.params || {}, saved ? saved.params : {});
    return {
      strategy: (saved && saved.strategy) || base.default_strategy || "dip_q",
      reserve_initial: saved && saved.reserve_initial !== undefined ? saved.reserve_initial : (base.reserve_initial ?? 100000),
      params,
    };
  }
  function renderDashForm() {
    const c = dashCfg();
    const strat = `<label>加碼／減碼策略<select id="d-strategy">${DASH_STRATS.map((k) => `<option value="${k}" ${k === c.strategy ? "selected" : ""}>${STRAT_NAMES[k]}</option>`).join("")}</select></label>`;
    const res = fieldHTML({ k: "reserve_initial", l: "預備金起始金額", t: "money" }, c.reserve_initial, "d");
    const radj = REG() ? fieldHTML({ k: "r_adjust", l: "建議加碼金額依盤勢倍數調整", t: "bool" }, c.params.r_adjust, "d") : "";
    $("#dash-form").innerHTML = strat + res + radj + paramFields().map((f) => fieldHTML(f, c.params[f.k], "d")).join("") +
      `<div class="group"></div><button class="btn" id="d-save">套用</button>`;
    $("#d-save").onclick = () => {
      const params = Object.assign(readFields(paramFields(), "d"), { r_adjust: REG() && $("#d-r_adjust").checked });
      store.set(LS_DASH, { strategy: $("#d-strategy").value, reserve_initial: parseFloat($("#d-reserve_initial").value) || 0, params });
      renderDash();
    };
  }
  function logs() { return store.get(LS_LOG, []); }
  function reserveLeft() { const c = dashCfg(); return c.reserve_initial - logs().reduce((a, x) => a + (+x.amount || 0), 0); }

  async function renderDash() {
    const c = dashCfg();
    const rows = [];
    let left = reserveLeft(), totalAmt = 0, nFire = 0, latest = "";
    for (const it of trackedItems()) {
      const px = await loadPrices(it.id);
      if (!px.dates.length) continue;
      const params = Object.assign({}, c.params, { exec_lag: it.exec_lag ?? 1 });
      const st = E.todayStatus(px.dates, px.adj, params);
      const key = c.strategy === "kelly" ? params.kelly_base : COND_FOR[c.strategy];
      let s = st.status[key];
      const twoLevel = c.strategy === "dip_m" || c.strategy === "trim_m", trim = E.TRIM.has(c.strategy);
      if (twoLevel && (st.status.m2.fire || st.status.m2.cond)) s = st.status.m2;
      let amt = 0, kellyNote = "", sellFrac = 0;
      const fired = twoLevel ? (st.status.m1.fire || st.status.m2.fire) : s.fire;
      if (trim) {
        sellFrac = c.strategy === "trim_q" ? (st.status.qu.fire ? params.q_sell : 0) : Math.min((st.status.mu1.fire ? params.m_sell1 : 0) + (st.status.mu2.fire ? params.m_sell2 : 0), 1);
        if (sellFrac > 0) nFire++;
      }
      if (fired) {
        nFire++;
        const tPct = trim && params.t_add_mode === "pct";
        if (c.strategy === "trim_q") { amt = tPct ? params.t_add_pct1 * Math.max(left, 0) : params.q_amount; if (tPct) kellyNote = `投入可用現金 ${pct(params.t_add_pct1, 0)}`; }
        else if (c.strategy === "trim_m") {
          if (tPct) { const pc = Math.min((st.status.m1.fire ? params.t_add_pct1 : 0) + (st.status.m2.fire ? params.t_add_pct2 : 0), 1); amt = pc * Math.max(left, 0); kellyNote = `投入可用現金 ${pct(pc, 0)}`; }
          else amt = (st.status.m1.fire ? params.m_amt1 : 0) + (st.status.m2.fire ? params.m_amt2 : 0);
        }
        else if (c.strategy === "dip_n") amt = params.n_amount;
        else if (c.strategy === "dip_q") amt = params.q_amount;
        else if (c.strategy === "dip_m") amt = (st.status.m1.fire ? params.m_amt1 : 0) + (st.status.m2.fire ? params.m_amt2 : 0);
        else {
          const k = st.kelly;
          if (k.f === null || k.n < params.kelly_min_n) { amt = params.kelly_fallback; kellyNote = `事件 ${k.n} 次，不足門檻，用固定金額`; }
          else { const fr = Math.min(Math.max(k.f * params.kelly_frac, 0), params.kelly_cap); amt = fr * Math.max(left, 0); kellyNote = `f*=${num(k.f, 3)}，事件 ${k.n} 次`; }
        }
        if (params.r_adjust && amt > 0) { const w = E.regimeWeight(st.regime, params); amt *= w; kellyNote += `${kellyNote ? "；" : ""}盤勢倍數 ×${w}`; }
        amt = Math.min(amt, Math.max(left, 0)); left -= amt; totalAmt += amt;
      }
      if (st.date > latest) latest = st.date;
      rows.push({ it, st, s, amt, fired, kellyNote, params, sellFrac });
    }
    $("#k-trig").textContent = `${nFire} / ${rows.length} 檔`;
    $("#k-date").textContent = latest ? `資料日期 ${latest}` : "";
    $("#k-amt").textContent = money(totalAmt);
    $("#k-res").textContent = money(reserveLeft());

    const p = c.params;
    const head = `<thead><tr><th>標的</th><th>最新價／淨值</th><th>${p.n_days} 日漲跌</th><th>月線乖離</th><th>季線乖離</th>${REG() ? '<th class="l">盤勢</th>' : ""}<th class="l">狀態（${STRAT_NAMES[c.strategy]}）</th><th>建議加碼／減碼</th><th class="l">已記錄（買為正、賣為負）</th></tr></thead>`;
    const lg = logs();
    const body = rows.map(({ it, st, s, amt, fired, kellyNote, sellFrac }) => {
      const hitN = st.status.n.cond, hitM = st.status.m1.cond, hitQ = st.status.q.cond;
      const badge = sellFrac > 0 ? `<span class="badge b-sell">觸發減碼</span>` : fired ? `<span class="badge b-fire">觸發</span>` : s.cooldown_left > 0 ? `<span class="badge b-cool">冷卻中，剩 ${s.cooldown_left} 日</span>` : s.waiting_rearm ? `<span class="badge b-cool">條件持續中，等待解除</span>` : `<span class="badge b-idle">未觸發</span>`;
      const stale = it.stale ? `<span class="badge b-stale">資料過期</span>` : "";
      const done = lg.filter((x) => x.id === it.id && x.data_date === st.date);
      const buyCell = done.length ? `已記錄 ${money(done.reduce((a, x) => a + x.amount, 0))}` :
        `<input type="number" step="1000" data-buy="${esc(it.id)}" data-date="${st.date}" value="${amt ? Math.round(amt) : ""}" placeholder="${sellFrac > 0 ? "賣出填負數" : "金額"}"> <button class="link" data-rec="${esc(it.id)}">記錄</button>`;
      const sug = sellFrac > 0 ? `<b style="color:var(--series-7)">賣出持有 ${pct(sellFrac, 0)}</b>` : fired ? `<b>${money(amt)}</b>` : "–";
      return `<tr class="clickable" data-id="${esc(it.id)}"><td class="name">${esc(it.name)}<small>${it.custom ? "自訂" : esc(it.id)}${stale}</small></td>
        <td>${num(st.price, 2)}<small style="display:block;color:var(--text-muted);font-size:12px">${st.date}</small></td>
        <td>${hitN ? `<span class="hit">${pct(st.ret_n)}</span>` : pct(st.ret_n)}</td>
        <td>${hitM ? `<span class="hit">${pct(st.dev_m)}</span>` : pct(st.dev_m)}</td>
        <td>${hitQ ? `<span class="hit">${pct(st.dev_q)}</span>` : pct(st.dev_q)}</td>
        ${REG() ? `<td class="l">${regBadge(st.regime, st.regime_chg, regLabel(c.params))}${st.regime_allowed ? "" : `<small style="display:block;color:var(--warn);font-size:12px">此盤勢不加碼</small>`}</td>` : ""}
        <td class="l">${badge}${kellyNote ? `<small style="display:block;color:var(--text-muted);font-size:12px">${esc(kellyNote)}</small>` : ""}</td>
        <td>${sug}</td>
        <td class="l">${buyCell}</td></tr>`;
    }).join("");
    $("#dash-table").innerHTML = head + `<tbody>${body}</tbody>`;
    $("#dash-table").querySelectorAll("[data-rec]").forEach((b) => b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const id = b.dataset.rec, inp = $(`input[data-buy="${CSS.escape(id)}"]`), v = parseFloat(inp.value);
      if (!v) { inp.focus(); return; }
      const l = logs(); l.push({ id, data_date: inp.dataset.date, amount: v, recorded_at: new Date().toISOString().slice(0, 16).replace("T", " ") });
      store.set(LS_LOG, l); renderDash();
    }));
    $("#dash-table").querySelectorAll("input").forEach((i) => i.addEventListener("click", (ev) => ev.stopPropagation()));
    $("#dash-table").querySelectorAll("tr.clickable").forEach((tr) => tr.addEventListener("click", () => showDetail(tr.dataset.id)));
    renderLog();
  }

  async function showDetail(id) {
    const it = S.items.find((x) => x.id === id), px = await loadPrices(id), c = dashCfg();
    const params = Object.assign({}, c.params, { exec_lag: it.exec_lag ?? 1 });
    const ind = E.indicators(px.adj, params), cond = E.conditions(px.adj, params);
    const key = c.strategy === "kelly" ? params.kelly_base : COND_FOR[c.strategy];
    const f = E.fires(cond[key], params.cooldown | 0, !!params.rearm);
    const f2 = c.strategy === "dip_m" ? E.fires(cond.m2, params.cooldown | 0, !!params.rearm) : null;
    const from = Math.max(0, px.dates.length - 504);
    const sl = (a) => a.slice(from);
    const markers = [];
    for (let i = from; i < px.dates.length; i++) {
      if (f[i]) markers.push({ i: i - from, value: px.adj[i], color: "var(--crit)", label: "觸發加碼" });
      if (f2 && f2[i]) markers.push({ i: i - from, value: px.adj[i], color: "var(--crit)", label: "觸發第二級" });
    }
    $("#detail").hidden = false;
    $("#detail-title").textContent = `${it.name}（${it.id}）近兩年價格與觸發點`;
    lineChart($("#detail-chart"), {
      dates: sl(px.dates), yfmt: (v) => num(v, 2), markers, bands: REG() ? regBands(sl(ind.reg)) : [],
      series: [
        { name: "還原權值價格", color: "var(--series-1)", values: sl(px.adj) },
        { name: `${params.m_ma} 日均線（月線）`, color: "var(--series-2)", values: sl(ind.ma_m), width: 1.5 },
        { name: `${params.q_ma} 日均線（季線）`, color: "var(--series-3)", values: sl(ind.ma_q), width: 1.5 },
      ],
      legendExtra: `<span><i style="background:var(--crit);height:8px;width:8px;border-radius:50%"></i>${STRAT_NAMES[c.strategy]} 觸發點</span>` + (REG() ? BAND_LEGEND : ""),
    });
    $("#detail-note").textContent = !REG() ? `觸發點依目前儀表板參數與冷卻規則計算，共 ${markers.length} 次。` : `觸發點依目前儀表板參數、盤勢限制與冷卻規則計算，共 ${markers.length} 次。底色為盤勢：${regLabel(params)} ≥ ${pct(params.r_bull, 1)} 為多頭、≤ −${pct(params.r_bear, 1)} 為空頭。`;
    $("#detail").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function renderLog() {
    const l = logs();
    const nm = (id) => (S.items.find((x) => x.id === id) || {}).name || id;
    $("#log-table").innerHTML = `<thead><tr><th>資料日期</th><th class="l">標的</th><th>金額</th><th>記錄時間</th><th></th></tr></thead><tbody>` +
      (l.length ? l.map((x, k) => `<tr><td>${x.data_date}</td><td class="l">${esc(nm(x.id))}</td><td>${x.amount < 0 ? `賣出 ${money(-x.amount)}` : money(x.amount)}</td><td>${esc(x.recorded_at)}</td><td><button class="link" data-del="${k}">刪除</button></td></tr>`).reverse().join("")
        : `<tr><td colspan="5" class="l" style="color:var(--text-muted)">尚無紀錄</td></tr>`) + "</tbody>";
    $("#log-table").querySelectorAll("[data-del]").forEach((b) => b.onclick = () => { const a = logs(); a.splice(+b.dataset.del, 1); store.set(LS_LOG, a); renderDash(); });
  }

  // ---------- 回測實驗室 ----------
  const BT_FIELDS = [
    { g: "資金情境" },
    { k: "scenario", l: "情境", t: "sel", o: [["monthly", "每月現金流"], ["lump", "單筆資金"]] },
    { k: "monthly_amount", l: "每月入帳 C", t: "money" },
    { k: "lump_amount", l: "單筆金額 W", t: "money" }, { k: "dca_months", l: "單筆分 K 個月投入", t: "int" },
    { k: "dca_day", l: "扣款日", t: "int" }, { k: "base_ratio", l: "加碼策略的基本投入比例", t: "pct" },
    { k: "cash_rate", l: "現金年利率", t: "pct" },
    { g: "成交與成本（隨標的帶入）" },
    { k: "exec_lag", l: "訊號後第幾日成交", t: "int" }, { k: "buy_fee", l: "申購／買進費率", t: "pct" },
    { k: "min_fee", l: "最低手續費", t: "money" }, { k: "sell_cost", l: "賣出成本（減碼與期末）", t: "pct" },
  ];

  function btSaved() { return store.get(LS_BT, {}); }
  function renderBtForm() {
    const sv = btSaved(), v = Object.assign({}, E.DEFAULTS, sv.params || {});
    const it0 = S.items.find((x) => x.id === sv.id) || S.items[0];
    const sel = `<label>標的<select id="b-id">${S.items.map((x) => `<option value="${esc(x.id)}" ${x.id === it0.id ? "selected" : ""}>${esc(x.name)}（${x.custom ? "自訂" : esc(x.id)}）</option>`).join("")}</select></label>`;
    const dates = `<label>起始日<input type="date" id="b-start" value="${sv.start || ""}"></label><label>結束日<input type="date" id="b-end" value="${sv.end || ""}"></label>`;
    const mode = REG() ? sv.reg_mode || "both" : "off";
    const modeSel = `<label>盤勢資金調整<select id="b-reg-mode">${[["both", "兩者並列比較"], ["off", "只跑不考慮盤勢"], ["on", "只跑依盤勢調整"]].map(([a, b]) => `<option value="${a}" ${a === mode ? "selected" : ""}>${b}</option>`).join("")}</select></label>`;
    const strats = `<div class="group">比較的策略</div>` + (REG() ? modeSel : "") + Object.keys(STRAT_NAMES).map((k) => `<label class="chk"><input type="checkbox" data-st="${k}" ${(sv.strategies || Object.keys(STRAT_NAMES)).includes(k) ? "checked" : ""}>${STRAT_NAMES[k]}</label>`).join("");
    if (!sv.params) Object.assign(v, costOf(it0));
    $("#bt-form").innerHTML = sel + dates + strats + BT_FIELDS.map((f) => fieldHTML(f, v[f.k], "b")).join("") + paramFields().map((f) => fieldHTML(f, v[f.k], "b")).join("");
    $("#b-id").onchange = () => {
      const it = S.items.find((x) => x.id === $("#b-id").value), c = costOf(it);
      for (const k of Object.keys(c)) { const el = $(`#b-${k}`); if (el) el.value = ["buy_fee", "sell_cost"].includes(k) ? +(c[k] * 100).toFixed(4) : c[k]; }
    };
  }
  function costOf(it) { return { exec_lag: it.exec_lag ?? 1, buy_fee: it.buy_fee ?? 0, min_fee: it.min_fee ?? 0, sell_cost: it.sell_cost ?? 0 }; }

  let lastBt = null;
  async function runBt() {
    const id = $("#b-id").value, start = $("#b-start").value || null, end = $("#b-end").value || null;
    const params = Object.assign(readFields(BT_FIELDS, "b"), readFields(paramFields(), "b"));
    const strategies = [...document.querySelectorAll("[data-st]")].filter((x) => x.checked).map((x) => x.dataset.st);
    const regMode = REG() ? $("#b-reg-mode").value : "off";
    store.set(LS_BT, { id, start, end, params, strategies, reg_mode: regMode });
    const px = await loadPrices(id);
    const need = Math.max(params.q_ma, params.m_ma, params.n_days, params.r_lb) + 20;
    if (px.dates.length < need) {
      lastBt = null;
      ["#bt-chart", "#bt-diff", "#bt-cash", "#bt-table", "#bt-trades"].forEach((q) => { $(q).innerHTML = ""; });
      $("#bt-chart-note").textContent = `這檔目前只有 ${px.dates.length} 個交易日的資料，至少需要 ${need} 天（最長均線加 20 天）才能回測。`;
      return;
    }
    let st = start;
    if (!st) { const i0 = Math.min(px.dates.length - 1, Math.max(params.q_ma, params.m_ma, params.n_days, params.r_lb + (params.r_basis === "ma" ? params.r_ma : 0))); st = px.dates[i0]; }
    const runs = [];
    for (const k of strategies) {
      // 長期持有（單筆）沒有分期投入，盤勢調整不適用；每月情境下與定期定額相同，也不重複跑
      const canAdj = k !== "bh";
      if (regMode !== "on" || !canAdj) runs.push({ k, reg: false });
      if (regMode !== "off" && canAdj) runs.push({ k, reg: true });
    }
    const results = runs.map(({ k, reg }) => ({
      key: `${k}|${reg ? 1 : 0}`, k, reg, name: STRAT_NAMES[k] + (reg ? "（依盤勢）" : ""),
      r: E.run(px.dates, px.adj, Object.assign({}, params, { strategy: k, r_adjust: reg }), st, end),
    }));
    lastBt = { id, results };
    if (!results.length) return;
    const base = results[0].r;
    const series = results.map((x) => ({ name: x.name, color: STRAT_COLORS[x.k], values: x.r.wealth, dash: x.reg }));
    series.push({ name: "累計投入", color: "var(--text-secondary)", values: base.contrib, dash: true, width: 1.5 });
    lineChart($("#bt-chart"), { dates: base.dates, series, bands: REG() ? regBands(base.regime) : [], legendExtra: REG() ? BAND_LEGEND : "" });
    const dca = results.find((x) => x.k === "dca" && !x.reg), others = results.filter((x) => x !== dca && x.k !== "bh");
    $("#bt-diff-panel").hidden = !(dca && others.length);
    if (dca && others.length) {
      lineChart($("#bt-diff"), {
        dates: dca.r.dates,
        series: others.map((x) => ({ name: x.name, color: STRAT_COLORS[x.k], dash: x.reg, values: x.r.wealth.map((w, i) => w - dca.r.wealth[i]) }))
          .concat([{ name: "持平", color: "var(--text-muted)", values: dca.r.wealth.map(() => 0), width: 1, noLegend: true }]),
      });
    }
    const withCash = results.filter((x) => DIPS.includes(x.k));
    $("#bt-cash-panel").hidden = !withCash.length;
    if (withCash.length) {
      lineChart($("#bt-cash"), { dates: base.dates, series: withCash.map((x) => ({ name: x.name, color: STRAT_COLORS[x.k], dash: x.reg, values: x.r.cash })) });
    }
    const it = S.items.find((x) => x.id === id);
    $("#bt-chart-note").textContent = `${it.name}，${base.summary.start} 至 ${base.summary.end}。` + (REG() ? regimeNote(base.summary.regime_days, params) : "") +
      (regMode !== "off" ? `虛線為依盤勢調整版本：定期投入與加碼金額乘上倍數（多頭 ×${params.w_bull}、盤整 ×${params.w_side}、空頭 ×${params.w_bear}），沒投完的錢留作現金、之後可再動用，總入帳金額與不考慮盤勢的版本相同。` : "") +
      (params.scenario === "monthly" && strategies.includes("bh") && strategies.includes("dca") ? "每月情境下長期持有與定期定額的做法相同，兩條線重疊。" : "") + kellyNote(results, params);

    const best = Math.max(...results.map((x) => x.r.summary.xirr ?? -Infinity));
    const cols = [
      ["期末資產", (s) => money(s.final_value)], ["總投入", (s) => money(s.total_contrib)], ["累積報酬", (s) => pct(s.total_return)],
      ["XIRR", (s) => (s.xirr === best ? `<span class="best">${pct(s.xirr)}</span>` : pct(s.xirr))],
      ["時間加權年化", (s) => pct(s.twr_ann)], ["最大回撤", (s) => pct(s.mdd)], ["年化波動", (s) => pct(s.vol)],
      ["平均成本對均價", (s) => pct(s.cost_vs_price)], ["現金閒置比率", (s) => pct(s.idle_cash_ratio, 1)],
      ["觸發次數", (s) => s.n_triggers ?? "–"],
      ["觸發（多／盤／空）", (s) => (s.regime_triggers && s.n_triggers ? `${s.regime_triggers.bull}／${s.regime_triggers.side}／${s.regime_triggers.bear}` : "–")], ["加碼金額", (s) => money(s.signal_amount)],
      ["減碼次數", (s) => (s.n_sells ? s.n_sells : "–")], ["減碼賣出金額", (s) => (s.n_sells ? money(s.sell_amount) : "–")], ["期末剩餘現金", (s) => money(s.cash_left)],
    ];
    if (!REG()) { const ix = cols.findIndex((c) => c && c[0] === "觸發（多／盤／空）"); if (ix >= 0) cols.splice(ix, 1); }
    const sw = (x) => `<i style="display:inline-block;width:14px;height:0;border-top:3px ${x.reg ? "dashed" : "solid"} ${STRAT_COLORS[x.k]};margin-right:6px;vertical-align:middle"></i>`;
    $("#bt-table").innerHTML = `<thead><tr><th>策略</th>${cols.map((c) => `<th>${c[0]}</th>`).join("")}</tr></thead><tbody>` +
      results.map((x) => `<tr><td>${sw(x)}${esc(x.name)}</td>${cols.map((c) => `<td>${c[1](x.r.summary)}</td>`).join("")}</tr>`).join("") + "</tbody>";
    const ts = $("#bt-trade-sel");
    ts.innerHTML = results.map((x) => `<option value="${x.key}">${esc(x.name)}</option>`).join("");
    const pick = results.find((x) => ["trim_q", "trim_m"].includes(x.k)) || results.find((x) => ["kelly", "dip_q", "dip_n", "dip_m"].includes(x.k));
    if (pick) ts.value = pick.key;
    ts.onchange = renderTrades; renderTrades();
  }
  function regimeNote(d, p) {
    const tot = d.bull + d.side + d.bear + d.na; if (!tot) return "";
    return `盤勢依 ${regLabel(p)}（≥ ${pct(p.r_bull, 1)} 多頭、≤ −${pct(p.r_bear, 1)} 空頭），期間多頭 ${pct(d.bull / tot, 0)}、盤整 ${pct(d.side / tot, 0)}、空頭 ${pct(d.bear / tot, 0)}${d.na ? `、資料不足 ${pct(d.na / tot, 0)}` : ""}。`;
  }
  function kellyNote(results, params) {
    const k = results.find((x) => x.k === "kelly" && !x.reg) || results.find((x) => x.k === "kelly"); if (!k) return "";
    const sig = k.r.trades.filter((t) => t.kind === "signal"), fb = sig.filter((t) => t.kelly_mode === "fallback").length;
    const z = k.r.summary.n_kelly_zero;
    let msg = "";
    if (sig.length && fb === sig.length) msg += `Kelly 加碼的 ${sig.length} 次加碼，歷史事件數都未達 ${params.kelly_min_n} 次門檻，全部改用固定金額，因此結果與對應的固定金額策略相同。`;
    else if (fb) msg += `Kelly 加碼有 ${fb} 次因事件數不足改用固定金額。`;
    if (z) msg += `另有 ${z} 次觸發因 f* ≤ 0 不加碼。`;
    return msg;
  }
  const KIND = { lump: "單筆投入", dca: "定期投入", signal: "加碼", sell: "減碼賣出" };
  function renderTrades() {
    if (!lastBt) return;
    const x = lastBt.results.find((q) => q.key === $("#bt-trade-sel").value); if (!x) return;
    const tr = x.r.trades;
    $("#bt-trades").innerHTML = `<thead><tr><th>成交日</th><th class="l">類型</th><th>訊號日</th><th>金額</th><th>費用</th><th>價格</th><th>單位數</th><th>交易後現金</th>${REG() ? "<th>盤勢倍數</th>" : ""}<th class="l">備註</th></tr></thead><tbody>` +
      tr.slice().reverse().slice(0, 400).map((t) => `<tr><td>${t.date}</td><td class="l">${KIND[t.kind]}</td><td>${t.signal_date || ""}</td><td>${money(t.amount)}</td><td>${num(t.fee, 0)}</td><td>${num(t.price, 2)}</td><td>${num(t.units, 3)}</td><td>${money(t.cash_after)}</td>${REG() ? `<td>${t.reg_w !== undefined ? "×" + t.reg_w : ""}</td>` : ""}<td class="l">${t.kind === "sell" ? `賣出持有 ${pct(t.sell_frac, 0)}` : t.add_pct !== undefined ? `投入現金 ${pct(t.add_pct, 0)}` : t.kelly_mode ? (t.kelly_mode === "kelly" ? `f*=${num(t.kelly_f, 3)}，n=${t.kelly_n}` : `固定金額，n=${t.kelly_n}`) : ""}</td></tr>`).join("") + "</tbody>";
  }
  function download(name, rows) {
    const csv = "﻿" + rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = name; a.click();
  }

  // ---------- 標的庫 ----------
  function renderLib() {
    const T = { etf: "ETF", fund_tw: "境內基金", fund_offshore: "境外基金", demo: "模擬資料" };
    const trk = new Set(trackedItems().map((x) => x.id));
    $("#lib-table").innerHTML = `<thead><tr><th>代號</th><th class="l">名稱</th><th class="l">類型</th><th class="l">資料來源</th><th>資料起始</th><th>最新日期</th><th>筆數</th><th>成交延遲</th><th>買進費率</th><th>最低手續費</th><th>賣出成本</th><th class="l">備註</th></tr></thead><tbody>` +
      S.items.map((x) => `<tr><td>${x.custom ? "自訂" : esc(x.id)}</td><td class="l">${esc(x.name)}${trk.has(x.id) ? ' <span class="badge b-idle">追蹤中</span>' : ""}${x.custom ? ` <button class="link" data-rm="${esc(x.id)}">刪除</button>` : ""}</td><td class="l">${T[x.type] || esc(x.type)}</td><td class="l">${esc(x.source || "")} ${esc(x.symbol || x.fund_code || "")}</td><td>${x.first_date || ""}</td><td>${x.last_date || ""}${x.stale ? '<span class="badge b-stale">過期</span>' : ""}</td><td>${x.rows ?? ""}</td><td>T+${x.exec_lag ?? 1}</td><td>${pct(x.buy_fee, 4)}</td><td>${money(x.min_fee)}</td><td>${pct(x.sell_cost, 4)}</td><td class="l" style="white-space:normal;min-width:200px">${esc(x.note || "")}</td></tr>`).join("") + "</tbody>";
    $("#lib-table").querySelectorAll("[data-rm]").forEach((b) => b.onclick = () => removeCustom(b.dataset.rm));
  }

  // ---------- 啟動 ----------
  async function init() {
    document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => {
      document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("on", x === b));
      document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.id === "tab-" + b.dataset.tab));
      if (b.dataset.tab === "bt" && !lastBt) runBt();
    }));
    await loadManifest();
    document.body.classList.toggle("no-regime", !REG());
    addCustomItems();
    if (S.generated) $("#foot-gen").textContent = `資料更新時間：${S.generated.replace("T", " ")}`;
    try { S.dash = await getJSON(S.demo ? "demo/dashboard.json" : "data/dashboard.json"); } catch (e) { S.dash = {}; }
    renderTrack(); renderDashForm(); renderBtForm(); renderLib();
    document.querySelectorAll('input[name="track-mode"]').forEach((r) => r.onchange = () => {
      const t = trackCfg(); store.set(LS_TRACK, { mode: r.value, ids: t.ids }); renderTrack(); renderLib(); renderDash();
    });
    $("#c-add").onclick = addCustom;
    $("#bt-run").onclick = runBt;
    $("#btn-reserve").onclick = () => { $("#dash-settings").open = true; $("#d-reserve_initial").focus(); };
    $("#detail-close").onclick = () => { $("#detail").hidden = true; };
    $("#bt-export").onclick = () => {
      if (!lastBt) return;
      const x = lastBt.results.find((q) => q.key === $("#bt-trade-sel").value);
      download(`trades_${lastBt.id}_${x.k}${x.reg ? "_regime" : ""}.csv`, [["date", "kind", "signal_date", "amount", "fee", "price", "units", "cash_after", "sell_frac", "add_pct", "regime_weight", "kelly_f", "kelly_n"],
        ...x.r.trades.map((t) => [t.date, t.kind, t.signal_date, t.amount, t.fee, t.price, t.units, t.cash_after, t.sell_frac, t.add_pct, t.reg_w, t.kelly_f, t.kelly_n])]);
    };
    $("#btn-export-log").onclick = () => download("加碼紀錄.csv", [["data_date", "id", "amount", "recorded_at"], ...logs().map((x) => [x.data_date, x.id, x.amount, x.recorded_at])]);
    await renderDash();
    let rt; window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { if (lastBt) runBt(); }, 250); });
  }
  init();
})();
