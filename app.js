/* Jídelníček – PWA (jen zobrazení + odškrtávání nákupu). Data a synchronizace: Apps Script (config.js → API). */
"use strict";
(() => {
const CFG = window.APP_CONFIG || {};
const API = CFG.api || "";
const $ = id => document.getElementById(id);
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};
const NAME = { t: "Tomáš", p: "Petra" };
const SHORT = ["Po", "Út", "St", "Čt", "Pá", "So", "Ne"];
const PRESETS = [["Po + Út", [0, 1]], ["St + Čt", [2, 3]], ["Pá + So", [4, 5]], ["Neděle", [6]]];
const WHO = [["oba", "Oba", ["t", "p"]], ["t", "Tomáš", ["t"]], ["p", "Petra", ["p"]]];
const FOR = { oba: "společný pro oba", t: "jen pro Tomáše", p: "jen pro Petru" };
const TICK = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// ---------- klíč z odkazu (?k=… nebo #k=…) ----------
(function takeKey() {
  const u = new URL(location.href);
  let k = u.searchParams.get("k");
  if (!k && /(^|[#&])k=/.test(location.hash)) k = new URLSearchParams(location.hash.slice(1)).get("k");
  if (k) {
    LS.set("key", k.trim());
    u.searchParams.delete("k");
    history.replaceState(null, "", u.pathname + (u.search || "") + (/(^|[#&])k=/.test(location.hash) ? "" : location.hash));
  }
})();

let key = LS.get("key", "");
let who = LS.get("who", "");
let weeks = LS.get("weeks", []);
let wk = "";        // pondělí vybraného týdne RRRR-MM-DD
let D = null;       // data týdne
let day = null;     // vybraný den v záložce Jídla
let shop = Object.assign({ hide: false, who: "", sel: [0, 1] }, LS.get("shop", {}));
let done = new Set(), queue = [], syncMsg = "", pollT = null, newer = "";

// ---------- API ----------
async function apiGet(params) {
  if (!API) throw new Error("noapi");
  const u = API + "?" + new URLSearchParams(Object.assign({ k: key }, params));
  const r = await fetch(u, { cache: "no-store" });
  const j = await r.json();
  if (j && j.error) throw new Error(j.error);
  return j;
}
async function apiPost(body) {
  if (!API) throw new Error("noapi");
  const r = await fetch(API, { method: "POST", body: JSON.stringify(Object.assign({ k: key }, body)) }); // text/plain = bez preflight
  const j = await r.json();
  if (j && j.error) throw new Error(j.error);
  return j;
}
// ---------- pomocné ----------
function el(t, c, x) { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function add(p, ...ch) { ch.forEach(c => c != null && p.appendChild(typeof c === "string" ? document.createTextNode(c) : c)); return p; }
function iso(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function todayIdx(monday) {
  const m = new Date(monday + "T00:00:00"), t = new Date(iso(new Date()) + "T00:00:00");
  const i = Math.round((t - m) / 864e5); return i >= 0 && i < 7 ? i : -1;
}
function pickWeek(list) {
  const t = iso(new Date());
  const cur = list.filter(w => w <= t).slice(-1)[0];
  if (cur && todayIdx(cur) >= 0) return cur;
  return list.filter(w => w > t)[0] || list.slice(-1)[0] || "";
}
function r5(g) { return g < 20 ? Math.round(g) : 5 * Math.round(g / 5); }
function plural(u, k) { const p = u.split("|"); return p.length === 1 || k === 1 ? p[0] : (k >= 2 && k <= 4 ? p[1] : p[2]); }
function amt(id, g) {
  const pc = D.piece[id];
  if (pc) { const k = Math.round(g / pc[0]); return k + " " + plural(pc[1], k) + " (" + Math.round(g) + " g)"; }
  if (id === "avokado") {
    const q = Math.round(g / 140 * 4) / 4, fr = { 0.25: "¼", 0.5: "½", 0.75: "¾", 1: "1" }[q] || String(q).replace(".", ",");
    return fr + " ks (" + r5(g) + " g dužiny)";
  }
  return r5(g) + " g";
}
function dayName(i) { return D.days[i].split(" –")[0]; }
function meal(p, d, s) { return D.people[p].days[d][s]; }
function mealsOf(p, d) { return D.people[p].days[d].map((m, s) => m && { m, s }).filter(Boolean); }
function dayTot(p, d) { return mealsOf(p, d).reduce((a, x) => [a[0] + x.m.k[0], a[1] + x.m.k[1]], [0, 0]); }

// ---------- vykreslení ----------
function tab() { const h = location.hash.replace(/^#/, "").split("/")[0]; return ["dnes", "tyden", "nakup", "recepty"].includes(h) ? h : "dnes"; }
function render() {
  const t = tab();
  $("nav").hidden = !D;
  document.querySelectorAll("nav.bot a").forEach(a => a.setAttribute("aria-current", a.dataset.t === t ? "page" : "false"));
  const wb = $("whoBtn"); wb.hidden = !D || t === "nakup"; wb.textContent = NAME[who] + " ⇄";
  $("sub").textContent = D ? "Týden " + D.label : "";
  const m = $("main"); m.textContent = "";
  if (!D) return;
  if (newer) {
    const b = el("div", "banner"); add(b, el("span", null, "Je připravený další týden " + labelOf(newer) + "."));
    const x = el("button", "chip", "Zobrazit"); x.type = "button"; x.onclick = () => loadWeek(newer, true); b.appendChild(x); m.appendChild(b);
  }
  if (weeks.length > 1) m.appendChild(weekChips());
  ({ dnes: vDnes, tyden: vTyden, nakup: vNakup, recepty: vRecepty })[t](m);
  route();
}
function labelOf(w) {
  const a = new Date(w + "T00:00:00"), b = new Date(a); b.setDate(a.getDate() + 6);
  return a.getDate() + ". " + (a.getMonth() + 1) + ". – " + b.getDate() + ". " + (b.getMonth() + 1) + ".";
}
function weekChips() {
  const c = el("div", "chips scroll"); c.style.marginBottom = "8px";
  weeks.slice(-4).forEach(w => {
    const b = el("button", "chip", labelOf(w)); b.type = "button"; b.setAttribute("aria-pressed", w === wk);
    b.onclick = () => { if (w !== wk) loadWeek(w, true); }; c.appendChild(b);
  });
  return c;
}
function dayChips(cur, on) {
  const c = el("div", "chips scroll"), ti = todayIdx(D.monday);
  SHORT.forEach((s, i) => {
    const b = el("button", "chip" + (i === ti ? " today" : ""), s + " " + D.days[i].split(" ")[1]); b.type = "button";
    b.setAttribute("aria-pressed", i === cur); b.onclick = () => on(i); c.appendChild(b);
  });
  return c;
}
function mealBtn(p, d, s, m) {
  const r = D.rec[m.r], b = el("button", "meal"); b.type = "button";
  const sl = el("div", "slot"); const l = el("span", null, D.slots[s]); if (m.b) l.appendChild(el("span", "tag", "vaří se pro oba"));
  add(sl, l, el("span", null, Math.round(m.k[0] / 10) * 10 + " kcal · " + m.k[1] + " g B"));
  add(b, sl, el("div", "nm", r.n));
  if (m.d) b.appendChild(el("div", "ds", m.d));
  b.onclick = () => { location.hash = "#" + tab() + "/m/" + p + "/" + d + "/" + s; };
  return b;
}
function vDnes(m) {
  if (day == null) { const ti = todayIdx(D.monday); day = ti >= 0 ? ti : 0; }
  m.appendChild(dayChips(day, i => { day = i; render(); }));
  m.appendChild(el("h2", null, D.days[day]));
  mealsOf(who, day).forEach(({ m: x, s }) => m.appendChild(mealBtn(who, day, s, x)));
  const t = dayTot(who, day), s = el("div", "sum");
  add(s, el("span", null, "Celkem za den"), el("span", null, Math.round(t[0] / 10) * 10 + " kcal · " + t[1] + " g bílkovin"));
  m.appendChild(s);
  const tip = D.people[who].plan.find(([h]) => h.startsWith(dayName(day)));
  if (tip) { const c = el("div", "card"); c.style.marginTop = "14px"; c.style.padding = "10px 14px"; add(c, el("b", null, "Vaření: " + tip[0]), el("div", "muted", tip[1])); m.appendChild(c); }
}
function vTyden(m) {
  let tk = 0, tb = 0;
  for (let d = 0; d < 7; d++) {
    const t = dayTot(who, d); tk += t[0]; tb += t[1];
    const h = el("h3"); add(h, el("span", null, D.days[d]), el("span", null, Math.round(t[0] / 10) * 10 + " kcal"));
    m.appendChild(h);
    const c = el("div", "card rows");
    mealsOf(who, d).forEach(({ m: x, s }) => {
      const a = el("a"); a.href = "#tyden/m/" + who + "/" + d + "/" + s;
      add(a, el("span", "k", D.slots[s]), el("span", "v", D.rec[x.r].n), el("span", "n", Math.round(x.k[0] / 10) * 10 + ""));
      c.appendChild(a);
    });
    m.appendChild(c);
  }
  const s = el("p", "muted"); s.textContent = "Průměr " + Math.round(tk / 70) * 10 + " kcal a " + Math.round(tb / 7) + " g bílkovin denně (odhad podle Kalorických tabulek, ±5–15 %).";
  m.appendChild(s);
  if (D.people[who].plan.length) {
    m.appendChild(el("h2", null, "Plán vaření"));
    const c = el("div", "card"), ul = el("ul", "plan");
    D.people[who].plan.forEach(([h, t]) => { const li = el("li"); if (h) li.appendChild(el("b", null, h)); li.appendChild(document.createTextNode(t)); ul.appendChild(li); });
    c.appendChild(ul); m.appendChild(c);
  }
}
let q = "";
function vRecepty(m) {
  const inp = el("input", "search"); inp.type = "search"; inp.placeholder = "Hledat recept nebo surovinu…"; inp.value = q;
  inp.oninput = () => { q = inp.value; list(); }; m.appendChild(inp);
  const box = el("div"); m.appendChild(box);
  // výskyty receptů: kdo + kdy
  const occ = {};
  ["p", "t"].forEach(p => D.people[p].days.forEach((ms, d) => ms.forEach((x, s) => { if (!x) return; (occ[x.r] = occ[x.r] || []).push([p, d, s]); })));
  function list() {
    box.textContent = "";
    const nq = q.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const fold = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const groups = [["Snídaně", []], ["Oběd", []], ["Večeře", []], ["Svačina", []]];
    Object.keys(D.rec).forEach(id => {
      const r = D.rec[id], o = occ[id]; if (!o) return;
      if (nq) {
        const ingr = o.flatMap(([p, d, s]) => meal(p, d, s).i.map(([i]) => D.ing[i].n));
        if (!fold(r.n + " " + ingr.join(" ")).includes(nq)) return;
      }
      (groups.find(g => g[0] === r.s) || groups[3])[1].push(id);
    });
    let any = false;
    groups.forEach(([g, ids]) => {
      if (!ids.length) return; any = true;
      box.appendChild(el("h3", null, g === "Svačina" ? "Svačiny" : g));
      const c = el("div", "card rows");
      ids.forEach(id => {
        const o = occ[id], mine = o.filter(x => x[0] === who), f = (mine[0] || o[0]);
        const a = el("a"); a.href = "#recepty/m/" + f.join("/");
        const when = ["p", "t"].map(p => { const ds = [...new Set(o.filter(x => x[0] === p).map(x => SHORT[x[1]]))]; return ds.length ? NAME[p] + " " + ds.join(", ") : ""; }).filter(Boolean).join(" · ");
        const v = el("span", "v"); add(v, el("div", null, D.rec[id].n), el("div", "muted", when));
        a.appendChild(v); c.appendChild(a);
      });
      box.appendChild(c);
    });
    if (!any) box.appendChild(el("p", "empty", "Nic nenalezeno."));
  }
  list();
}

// ---------- detail jídla ----------
function route() {
  const p = location.hash.replace(/^#/, "").split("/");
  const sh = $("sheet");
  if (p[1] !== "m" || !D) { if (!sh.hidden) { sh.hidden = true; sh.textContent = ""; document.body.style.overflow = ""; } return; }
  const [who2, d, s] = [p[2], +p[3], +p[4]];
  const x = D.people[who2] && D.people[who2].days[d] && D.people[who2].days[d][s];
  if (!x) { history.replaceState(null, "", "#" + p[0]); return route(); }
  const r = D.rec[x.r];
  sh.textContent = ""; sh.hidden = false; document.body.style.overflow = "hidden"; sh.scrollTop = 0;
  const hd = el("div", "hd"), back = el("button"); back.type = "button";
  back.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>';
  back.appendChild(document.createTextNode("Zpět"));
  back.onclick = () => { if (history.length > 1 && sessionStorage.getItem("nav")) history.back(); else location.hash = "#" + p[0]; };
  hd.appendChild(back); sh.appendChild(hd);
  const bd = el("div", "bd"); sh.appendChild(bd);
  const sl = el("div", "slot muted"); sl.textContent = D.slots[s] + " · " + D.days[d] + " · " + NAME[who2]; bd.appendChild(sl);
  bd.appendChild(el("h2", null, r.n));
  if (x.b) bd.appendChild(el("span", "tag", "vaří se v jednom hrnci pro oba"));
  if (x.d) bd.appendChild(el("p", "muted", x.d));
  const n = el("div", "nutr");
  [["kcal", Math.round(x.k[0] / 10) * 10], ["bílkoviny", x.k[1] + " g"], ["sacharidy", x.k[2] + " g"], ["tuky", x.k[3] + " g"]].forEach(([a, b]) => { const c = el("div"); add(c, el("b", null, String(b)), el("span", null, a)); n.appendChild(c); });
  bd.appendChild(n);
  bd.appendChild(el("h3", null, "Suroviny (1 porce – " + NAME[who2] + ")"));
  const t = el("table", "ing");
  x.i.forEach(([id, g]) => { const tr = el("tr"); add(tr, el("td", null, D.ing[id].n), el("td", null, amt(id, g))); t.appendChild(tr); });
  bd.appendChild(t);
  if (r.sp.length) { const pp = el("p"); add(pp, el("b", null, "Koření a bylinky: "), r.sp.map(i => D.ing[i].n).join(", ") + ", sůl, pepř"); bd.appendChild(pp); }
  // druhá osoba – stejné jídlo ve stejný den
  const o = who2 === "p" ? "t" : "p", ox = D.people[o].days[d][s];
  if (ox && ox.r === x.r) { const a = el("a"); a.href = "#" + p[0] + "/m/" + o + "/" + d + "/" + s; a.textContent = "Porce pro " + (o === "t" ? "Tomáše" : "Petru") + " →"; bd.appendChild(add(el("p"), a)); }
  bd.appendChild(el("h3", null, "Postup"));
  const ol = el("ol", "steps"); r.st.forEach(st => ol.appendChild(el("li", null, st))); bd.appendChild(ol);
  const src = el("div", "src");
  if (r.src[1] && /^https:\/\//.test(r.src[1])) { const a = el("a", null, r.src[0]); a.href = r.src[1]; a.target = "_blank"; a.rel = "noopener noreferrer"; add(src, "Zdroj: ", a); }
  else if (r.src[0]) src.textContent = r.src[0];
  bd.appendChild(src);
  if (r.no) bd.appendChild(el("p", "src", r.no));
}

// ---------- nákupní seznam ----------
let SHOPD = null;
function shopData() {
  if (SHOPD && SHOPD.w === D.w) return SHOPD;
  const SP = D.cats.length - 1, days = [];
  for (let d = 0; d < 7; d++) {
    const day = { q: {}, sp: {}, meals: {} };
    ["p", "t"].forEach(p => {
      const q = {}, sp = new Set(), ml = [];
      mealsOf(p, d).forEach(({ m, s }) => {
        ml.push(D.slots[s] + ": " + D.rec[m.r].n + (m.b ? " (vaří se pro oba)" : ""));
        m.i.forEach(([id, g]) => q[id] = (q[id] || 0) + g);
        D.rec[m.r].sp.forEach(i => sp.add(i));
      });
      day.q[p] = q; day.sp[p] = sp; day.meals[p] = ml;
    });
    days.push(day);
  }
  return (SHOPD = { w: D.w, SP, days });
}
function sKey(p, d, id) { return p + "-d" + d + "-" + id; }
function fmtQ(id, g, short) {
  const pc = D.piece[id];
  if (pc) { const k = Math.ceil(g / pc[0] - 1e-6); return pc[1] === "ks" ? k + " ks" : k + " " + plural(pc[1], k) + (short ? "" : " (cca " + Math.round(g) + " g)"); }
  if (id === "avokado") return short ? Math.round(g / 5) * 5 + " g" : Math.ceil(g / 140 - 1e-6) + " ks (spotřebuje se cca " + Math.round(g / 5) * 5 + " g)";
  const step = g < 100 ? 10 : 50, v = Math.ceil(g / step) * step;
  if (D.pantry.includes(id) && !short) return "dle zásob (cca " + v + " g)";
  if (D.liquid.includes(id)) return (v / 1000).toFixed(2).replace(".", ",") + " l";
  return v >= 1000 ? (v / 1000).toFixed(2).replace(".", ",") + " kg" : v + " g";
}
function shopRows(view) {
  const S = shopData(), days = view === "dny" ? shop.sel.slice().sort() : [0, 1, 2, 3, 4, 5, 6];
  const P = WHO.find(w => w[0] === shop.who)[2], out = D.cats.map(() => []);
  Object.keys(D.ing).sort((a, b) => D.ing[a].n.localeCompare(D.ing[b].n, "cs")).forEach(id => {
    const it = D.ing[id], sp = it.c === S.SP, keys = [], ds = new Set(), per = {};
    P.forEach(p => days.forEach(d => {
      const hit = sp ? S.days[d].sp[p].has(id) : (S.days[d].q[p][id] || 0) > 0;
      if (hit) { keys.push(sKey(p, d, id)); ds.add(d); per[p] = (per[p] || 0) + (S.days[d].q[p][id] || 0); }
    }));
    if (!keys.length) return;
    const g = Object.values(per).reduce((a, b) => a + b, 0);
    const dl = [ds.size === 7 ? "celý týden" : [...ds].sort().map(d => SHORT[d]).join(", ")];
    if (P.length > 1) dl.push(sp ? Object.keys(per).map(p => NAME[p]).join(" + ") : ["t", "p"].filter(p => per[p]).map(p => p.toUpperCase() + " " + fmtQ(id, per[p], true)).join(" · "));
    out[it.c].push({ id, name: it.n, qty: sp ? "zkontroluj doma" : fmtQ(id, g), dl: dl.join(" · "), keys, on: keys.every(k => done.has(k)) });
  });
  return out;
}
function vNakup(m) {
  if (!shop.who) shop.who = who;
  const view = location.hash.startsWith("#nakup/dny") ? "dny" : "tyden";
  const w = el("div", "seg"); w.setAttribute("role", "group"); w.setAttribute("aria-label", "Pro koho");
  WHO.forEach(([k, l]) => { const b = el("button", null, l); b.type = "button"; b.setAttribute("aria-pressed", shop.who === k); b.onclick = () => { shop.who = k; saveShop(); render(); }; w.appendChild(b); });
  m.appendChild(w);
  const v = el("div", "seg"); v.style.marginTop = "8px";
  [["#nakup", "Celý týden", "tyden"], ["#nakup/dny", "Po dnech", "dny"]].forEach(([h, l, k]) => { const a = el("a", null, l); a.href = h; a.setAttribute("aria-current", view === k ? "page" : "false"); v.appendChild(a); });
  m.appendChild(v);
  if (view === "dny") {
    const pk = el("div"); pk.style.marginTop = "10px";
    pk.appendChild(el("p", "muted", "Vyber dny, na které nakupuješ. Množství se sečtou."));
    const pre = el("div", "chips");
    PRESETS.forEach(([l, p]) => { const b = el("button", "chip", l); b.type = "button"; b.setAttribute("aria-pressed", p.length === shop.sel.length && p.every(d => shop.sel.includes(d))); b.onclick = () => { shop.sel = p.slice(); saveShop(); render(); }; pre.appendChild(b); });
    const ds = el("div", "chips"); ds.style.marginTop = "6px";
    SHORT.forEach((s, i) => { const b = el("button", "chip", s); b.type = "button"; b.setAttribute("aria-pressed", shop.sel.includes(i)); b.onclick = () => { shop.sel = shop.sel.includes(i) ? shop.sel.filter(x => x !== i) : [...shop.sel, i]; saveShop(); render(); }; ds.appendChild(b); });
    add(pk, pre, ds); m.appendChild(pk);
  }
  const R = shopRows(view);
  let n = 0, tot = 0; R.forEach(it => it.forEach(x => { tot++; if (x.on) n++; }));
  const bar = el("div", "bar");
  const pr = el("div", "prog"), l = el("span"); add(l, el("b", null, String(n)), " z " + tot + " položek");
  add(pr, l, el("span", "sync", syncMsg)); bar.appendChild(pr);
  const tr = el("div", "track"), fi = el("div", "fill"); fi.style.width = (tot ? 100 * n / tot : 0) + "%"; tr.appendChild(fi); bar.appendChild(tr);
  const tools = el("div", "chips"), hb = el("button", "chip", "Skrýt koupené"); hb.type = "button"; hb.setAttribute("aria-pressed", shop.hide);
  hb.onclick = () => { shop.hide = !shop.hide; saveShop(); render(); };
  const rs = el("button", "chip", "Odškrtnout zpět"); rs.type = "button";
  const cf = el("span"); cf.hidden = true; cf.appendChild(document.createTextNode("Opravdu zrušit odškrtnutí v tomto zobrazení? "));
  const y = el("button", "chip", "Ano"), no = el("button", "chip", "Ne"); y.type = no.type = "button";
  rs.onclick = () => { cf.hidden = false; rs.hidden = true; }; no.onclick = () => { cf.hidden = true; rs.hidden = false; };
  y.onclick = () => setKeys(R.flat().flatMap(x => x.keys), false);
  add(cf, y, " ", no); add(tools, hb, rs, cf); bar.appendChild(tools);
  m.appendChild(bar);
  if (view === "dny" && shop.sel.length) {
    const P = WHO.find(w => w[0] === shop.who)[2], S = shopData(), box = el("div", "meals");
    P.forEach(p => { if (P.length > 1) box.appendChild(el("i", null, NAME[p])); shop.sel.slice().sort().forEach(d => { box.appendChild(el("b", null, D.days[d])); box.appendChild(document.createTextNode(S.days[d].meals[p].join(" · "))); }); });
    m.appendChild(box);
  }
  const list = el("div"); list.classList.toggle("hidedone", shop.hide);
  R.forEach((items, ci) => {
    if (!items.length) return;
    const s = el("section"), h = el("h3"), k = items.filter(x => x.on).length;
    add(h, el("span", null, D.cats[ci]), el("span", null, k + "/" + items.length)); s.appendChild(h);
    s.classList.toggle("alldone", k === items.length);
    const ul = el("ul", "list");
    items.forEach(it => {
      const li = el("li"); li.classList.toggle("isdone", it.on);
      const b = el("button", "ck" + (it.on ? " on" : "")); b.type = "button"; b.setAttribute("role", "checkbox"); b.setAttribute("aria-checked", it.on);
      b.innerHTML = '<span class="box">' + TICK + "</span>";
      const t = el("span", "txt"); add(t, el("span", "name", it.name), el("span", "qty", it.qty), el("span", "dl", it.dl));
      b.appendChild(t); b.onclick = () => setKeys(it.keys, !it.on); li.appendChild(b); ul.appendChild(li);
    });
    s.appendChild(ul); list.appendChild(s);
  });
  if (!tot) list.appendChild(el("p", "empty", "Vyber aspoň jeden den."));
  m.appendChild(list);
  if (tot && n === tot) m.appendChild(el("p", "finished", "Hotovo, máte všechno."));
  const note = el("p", "muted"); note.style.marginTop = "24px";
  note.textContent = (D.shopnote ? D.shopnote + " " : "") + "Když jedete nakoupit spolu, zvol „Oba“ (T = Tomáš, P = Petra). Odškrtnutí se synchronizuje mezi telefony a platí v obou záložkách.";
  m.appendChild(note);
}
function saveShop() { LS.set("shop", shop); }

// ---------- synchronizace odškrtnutí ----------
function applyQueue(keys) { const s = new Set(keys); queue.forEach(o => o.keys.forEach(k => o.on ? s.add(k) : s.delete(k))); return s; }
function setSync(t) { syncMsg = t; const e = document.querySelector(".sync"); if (e) e.textContent = t; }
function setKeys(keys, on) {
  keys.forEach(k => on ? done.add(k) : done.delete(k));
  queue.push({ keys, on }); LS.set("queue-" + D.w, queue); LS.set("done-" + D.w, [...done]);
  render(); flush();
}
let flushing = false;
async function flush() {
  if (flushing || !D) return; flushing = true;
  const w = D.w;
  try {
    while (queue.length) {
      setSync("Ukládám…");
      const st = await apiPost({ w, keys: queue[0].keys, on: queue[0].on });
      if (!D || D.w !== w) break;
      queue.shift(); LS.set("queue-" + w, queue);
      done = applyQueue(st.keys); LS.set("done-" + w, [...done]);
    }
    if (!queue.length) setSync("Synchronizováno");
  } catch (e) { setSync(e.message === "klic" ? "Chybný klíč" : "Offline – uloží se později"); }
  flushing = false;
  if (tab() === "nakup") render();
}
async function poll() {
  if (!D || document.hidden) return;
  if (queue.length) return flush();
  const w = D.w;
  try {
    const st = await apiGet({ a: "state", w });
    if (!D || D.w !== w || queue.length) return;
    const nd = applyQueue(st.keys), changed = nd.size !== done.size || [...nd].some(k => !done.has(k));
    done = nd; LS.set("done-" + w, [...done]); setSync("Synchronizováno");
    if (changed && tab() === "nakup") render();
  } catch (e) { setSync(e.message === "klic" ? "Chybný klíč" : "Offline – zobrazeno uložené"); }
}

// ---------- načtení ----------
async function loadWeek(w, user) {
  const cached = LS.get("data-" + w, null);
  if (cached) useData(w, cached);
  try {
    const d = await apiGet({ a: "data", w });
    if (d && d.v) { LS.set("data-" + w, d); if (!cached || JSON.stringify(cached) !== JSON.stringify(d)) useData(w, d); }
  } catch (e) { if (!cached) { showMsg(e.message === "klic" ? "keybad" : "offline"); return; } }
  if (user) window.scrollTo(0, 0);
  // úklid starých týdnů v telefonu (nech poslední 4)
  Object.keys(localStorage).filter(k => /^data-\d{4}/.test(k) && !weeks.slice(-4).includes(k.slice(5)) && k.slice(5) !== w).forEach(k => LS.del(k));
}
function useData(w, d) {
  wk = w; D = d; SHOPD = null; day = null; LS.set("lastWeek", w);
  done = new Set(LS.get("done-" + d.w, [])); queue = LS.get("queue-" + d.w, []);
  const later = weeks.filter(x => x > w).slice(-1)[0];
  newer = later && iso(new Date()) >= addDays(w, 4) ? later : "";
  render(); poll();
}
function addDays(s, n) { const d = new Date(s + "T00:00:00"); d.setDate(d.getDate() + n); return iso(d); }
function showMsg(kind) {
  $("nav").hidden = true; const m = $("main"); m.textContent = "";
  const c = el("div", "center"), b = el("div", "box2"); c.appendChild(b); m.appendChild(c);
  if (kind === "offline") { add(b, el("h2", null, "Jsi offline"), el("p", "muted", "Data se ještě nenačetla. Připoj se k internetu a zkus to znovu.")); const r = el("button", "btn", "Zkusit znovu"); r.onclick = start; b.appendChild(r); return; }
  if (kind === "noapi") { add(b, el("h2", null, "Appka ještě není nastavená"), el("p", "muted", "V souboru config.js chybí adresa Apps Scriptu (api).")); return; }
  if (kind === "empty") { add(b, el("h2", null, "Zatím tu nic není"), el("p", "muted", "Jídelníček se objeví po sobotním běhu.")); return; }
  // zadání klíče
  add(b, el("h2", null, kind === "keybad" ? "Klíč nesedí" : "Vítej"), el("p", "muted", "Otevři appku přes odkaz od Tomáše, nebo sem vlož přístupový klíč."));
  const i = el("input", "search"); i.placeholder = "Přístupový klíč"; i.autocapitalize = "off"; i.autocomplete = "off"; i.spellcheck = false;
  const ok = el("button", "btn", "Pokračovat"); ok.onclick = () => { const v = i.value.trim().replace(/^.*[?#&]k=/, "").replace(/[&#].*$/, ""); if (v) { key = v; LS.set("key", v); start(); } };
  add(b, i, ok);
}
function askWho() {
  $("nav").hidden = true; const m = $("main"); m.textContent = "";
  const c = el("div", "center"), b = el("div", "box2"); c.appendChild(b); m.appendChild(c);
  add(b, el("h2", null, "Čí jídelníček chceš vidět?"), el("p", "muted", "Dá se kdykoli přepnout tlačítkem nahoře."));
  [["p", "Petra"], ["t", "Tomáš"]].forEach(([k, l]) => { const x = el("button", "btn" + (k === "t" ? " alt" : ""), l); x.onclick = () => { who = k; LS.set("who", k); start(); }; b.appendChild(x); });
}
async function start() {
  if (!API) return showMsg("noapi");
  if (!key) return showMsg("key");
  if (!who) return askWho();
  const last = LS.get("lastWeek", "");
  if (last && LS.get("data-" + last, null) && !D) useData(last, LS.get("data-" + last));
  try { weeks = (await apiGet({ a: "weeks" })).weeks || []; LS.set("weeks", weeks); }
  catch (e) { if (e.message === "klic") return showMsg("keybad"); if (!D) return showMsg("offline"); return; }
  if (!weeks.length) return showMsg("empty");
  const w = (D && weeks.includes(wk) && todayIdx(wk) >= 0) ? wk : pickWeek(weeks);
  await loadWeek(w);
}

$("whoBtn").onclick = () => { who = who === "p" ? "t" : "p"; LS.set("who", who); render(); };
addEventListener("hashchange", () => {
  sessionStorage.setItem("nav", "1");
  const h = location.hash.replace(/^#/, "").split("/"), key2 = h[0] + "/" + (h[1] === "m" ? "" : (h[1] || ""));
  if (h[1] === "m" && key2 === render.last) return route();
  const sameTab = render.last && render.last.split("/")[0] === h[0];
  render.last = key2; render(); if (!sameTab) window.scrollTo(0, 0);
});
addEventListener("keydown", e => { if (e.key === "Escape" && !$("sheet").hidden) location.hash = "#" + tab(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) { poll(); } });
addEventListener("online", flush);
pollT = setInterval(poll, 15000);
render.last = "";
start();
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
})();
