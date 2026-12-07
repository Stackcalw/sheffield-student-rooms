/* Sheffield Student Rooms: static front end. No backend, no tracking. */
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const gbp = (n, dp) => (n == null ? "–" : "£" + Number(n).toLocaleString("en-GB", { minimumFractionDigits: dp || 0, maximumFractionDigits: dp || 0 }));
  const safeUrl = (u) => (/^https:\/\//.test(u || "") ? u : "#");
  const KIND_LABEL = { pbsa: "Private halls", university: "University halls", private: "Houses & flats" };
  const PAGE = 30;

  let ROOMS = [], META = {}, byId = {};
  const state = { campus: null, budget: 400, walk: 60, types: new Set(), kinds: new Set(), weeks: "", operator: "", year: "", bills: false, avail: true, sort: "score", shown: PAGE, compare: [] };
  let map, layer, filtered = [];

  Promise.all([fetch("data/rooms.json").then((r) => r.json()), fetch("data/meta.json").then((r) => r.json())])
    .then(([rooms, meta]) => { ROOMS = rooms; META = meta; ROOMS.forEach((r) => (byId[r.id] = r)); init(); })
    .catch((e) => { $("#standfirst").textContent = "The price data could not be loaded (" + e.message + "). Try reloading."; });

  function init() {
    state.campus = META.default_campus;
    const c = META.counts;
    const years = Object.keys(c.by_year).filter(Boolean).map((y) => y + " (" + c.by_year[y] + " rows)").join(", ");
    $("#standfirst").innerHTML = esc(c.pbsa_and_university_rows) + " room prices across " + esc(c.buildings) + " halls from " + esc(c.operators) +
      " operators, plus " + esc(c.private_listings) + " private houses and flats. Academic year: " + esc(years) +
      ". Last collected " + esc(fmtDate(META.generated_at)) + ". Pick your campus; the walk times and the value ranking follow it.";

    const cs = $("#campus");
    Object.keys(META.campuses).forEach((id) => cs.add(new Option(META.campuses[id].label, id, false, id === state.campus)));
    cs.onchange = () => { state.campus = cs.value; state.shown = PAGE; render(); renderMethod(); };

    chips("#f-types", Object.keys(META.room_type_labels).filter((t) => c.by_type[t]), (t) => META.room_type_labels[t], state.types);
    chips("#f-kinds", ["pbsa", "university", "private"], (k) => KIND_LABEL[k], state.kinds);
    const ops = {};
    ROOMS.forEach((r) => { if (r.kind !== "private") ops[r.operator] = (ops[r.operator] || 0) + 1; });
    Object.keys(ops).sort().forEach((o) => $("#f-operator").add(new Option(o + " (" + ops[o] + ")", o)));
    Object.keys(c.by_year).filter(Boolean).forEach((y) => $("#f-year").add(new Option(y, y)));
    const maxP = Math.ceil(Math.max.apply(null, ROOMS.map((r) => r.weekly_incl_bills)) / 5) * 5;
    $("#f-budget").max = maxP; $("#f-budget").value = maxP; state.budget = maxP;

    bind("#f-budget", "input", (e) => (state.budget = +e.target.value));
    bind("#f-walk", "input", (e) => (state.walk = +e.target.value));
    bind("#f-weeks", "change", (e) => (state.weeks = e.target.value));
    bind("#f-operator", "change", (e) => (state.operator = e.target.value));
    bind("#f-year", "change", (e) => (state.year = e.target.value));
    bind("#f-bills", "change", (e) => (state.bills = e.target.checked));
    bind("#f-avail", "change", (e) => (state.avail = e.target.checked));
    bind("#sort", "change", (e) => (state.sort = e.target.value));
    $("#f-reset").onclick = resetFilters;
    $("#more").onclick = () => { state.shown += PAGE; renderList(); };
    $("#v-list").onclick = () => setView("list");
    $("#v-map").onclick = () => setView("map");
    $("#compare-open").onclick = () => { const b = $("#compare-body"); b.hidden = !b.hidden; $("#compare-open").textContent = b.hidden ? "Open" : "Close"; };
    $("#compare-clear").onclick = () => { state.compare = []; renderCompare(); renderList(); };
    $("#list").addEventListener("change", (e) => { if (e.target.matches("input[data-cmp]")) toggleCompare(e.target.dataset.cmp, e.target); });

    if (window.matchMedia("(min-width: 720px)").matches) $("#filters").open = true;
    initMap();
    setView("list");
    render();
    renderCheapest(); renderTraps(); renderMethod(); renderSources();
  }

  function bind(sel, ev, fn) { $(sel).addEventListener(ev, (e) => { fn(e); state.shown = PAGE; render(); }); }
  function chips(sel, keys, label, set) {
    const el = $(sel);
    keys.forEach((k) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = label(k); b.setAttribute("aria-pressed", "false");
      b.onclick = () => { set.has(k) ? set.delete(k) : set.add(k); b.setAttribute("aria-pressed", String(set.has(k))); state.shown = PAGE; render(); };
      el.appendChild(b);
    });
  }
  function resetFilters() {
    Object.assign(state, { budget: +$("#f-budget").max, walk: 60, weeks: "", operator: "", year: "", bills: false, avail: true, shown: PAGE });
    state.types.clear(); state.kinds.clear();
    $("#f-budget").value = state.budget; $("#f-walk").value = 60; $("#f-weeks").value = ""; $("#f-operator").value = ""; $("#f-year").value = "";
    $("#f-bills").checked = false; $("#f-avail").checked = true;
    document.querySelectorAll(".chips button").forEach((b) => b.setAttribute("aria-pressed", "false"));
    render();
  }
  let fitted = false;
  function fitMap() {
    // the halls cluster between the two universities; a fixed city-centre view reads better than
    // fitting every pin (Endcliffe and Ranmoor would shrink the centre to a blob)
    map.setView([53.3790, -1.4770], 14, { animate: false });
  }
  function setView(v) {
    document.body.dataset.view = v;
    if (map) setTimeout(() => {
      map.invalidateSize({ animate: false, pan: false });
      const el = document.getElementById("map");
      if (!fitted && el.offsetHeight > 50) { fitMap(); fitted = true; }   // only once the map is really on screen
    }, 80);
    $("#v-list").setAttribute("aria-selected", String(v === "list"));
    $("#v-map").setAttribute("aria-selected", String(v === "map"));
  }
  function fmtDate(iso) {
    if (!iso) return "date not recorded";
    const d = new Date(iso);
    return isNaN(d) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }

  /* ---------- filtering and sorting ---------- */
  const walk = (r) => (r.walk_min || {})[state.campus];
  const score = (r) => (r.score || {})[state.campus];
  function passes(r) {
    if (r.weekly_incl_bills > state.budget) return false;
    const w = walk(r);
    if (state.walk < 60 && (w == null || w > state.walk)) return false;
    if (state.types.size && !state.types.has(r.room_type)) return false;
    if (state.kinds.size && !state.kinds.has(r.kind)) return false;
    if (state.weeks === "short" && r.contract_weeks > 44) return false;
    if (state.weeks === "mid" && (r.contract_weeks < 45 || r.contract_weeks > 50)) return false;
    if (state.weeks === "long" && r.contract_weeks < 51) return false;
    if (state.operator && r.operator !== state.operator) return false;
    if (state.year && r.academic_year !== state.year) return false;
    if (state.bills && r.bills_status !== "all") return false;
    if (state.avail && r.sold_out) return false;
    return true;
  }
  const big = 1e9;
  const SORTS = {
    // rows flagged "check price" sink to the bottom of the value ranking
    score: (a, b) => (score(b) == null || b.suspect ? -big : score(b)) - (score(a) == null || a.suspect ? -big : score(a)),
    price: (a, b) => a.weekly_incl_bills - b.weekly_incl_bills,
    total: (a, b) => a.total_incl_bills - b.total_incl_bills,
    walk: (a, b) => (walk(a) == null ? big : walk(a)) - (walk(b) == null ? big : walk(b)),
    adj: (a, b) => ((a.commute_adj || {})[state.campus] || big) - ((b.commute_adj || {})[state.campus] || big),
    m2: (a, b) => (a.ppw_per_m2 || big) - (b.ppw_per_m2 || big),
  };

  function render() {
    $("#o-budget").textContent = state.budget >= +$("#f-budget").max ? "Any" : "≤ " + gbp(state.budget);
    $("#o-walk").textContent = state.walk >= 60 ? "Any" : "≤ " + state.walk + " min";
    filtered = ROOMS.filter(passes).sort(SORTS[state.sort]);
    const n = [state.budget < +$("#f-budget").max, state.walk < 60, state.types.size, state.kinds.size, state.weeks, state.operator, state.year, state.bills, !state.avail].filter(Boolean).length;
    $("#filter-count").textContent = n ? "(" + n + " on)" : "";
    const b = new Set(filtered.filter((r) => r.kind !== "private").map((r) => r.building)).size;
    $("#result-line").textContent = filtered.length + " of " + ROOMS.length + " rows match, in " + b + " halls. Walk times to " + META.campuses[state.campus].label + ".";
    renderList(); renderMap(); renderCompare();
  }

  function scoreBadge(r) {
    const s = score(r);
    if (s == null) return "";
    const cls = s >= 5 ? "good" : s <= -5 ? "bad" : "";
    const txt = s >= 0 ? gbp(Math.round(s)) + "/wk under typical" : gbp(Math.round(-s)) + "/wk over typical";
    return '<span class="badge ' + cls + '" title="Value score: predicted minus actual weekly price">' + txt + "</span>";
  }
  function billsText(r) {
    if (r.bills_status === "all") return "Bills included";
    if (r.bills_status === "some") return "Some bills included (" + esc(r.bills_included.join(", ") || "not listed") + "); +" + gbp(r.bills_addon_ppw, 2) + "/wk estimated for the rest";
    return "Bills not included; +" + gbp(r.bills_addon_ppw, 2) + "/wk estimate added";
  }
  function card(r) {
    const w = walk(r), cy = (r.cycle_min || {})[state.campus], adj = (r.commute_adj || {})[state.campus];
    const title = r.kind === "private" ? esc(r.room_name) + ", " + esc(r.building) : esc(r.building);
    const sub = (r.kind === "private" ? "" : esc(r.room_name) + " · ") + esc(META.room_type_labels[r.room_type]) + " · " + esc(r.operator);
    const facts = [
      ["Advertised rent", gbp(r.weekly_rent, r.weekly_rent % 1 ? 2 : 0) + "/wk"],
      ["Contract", r.contract_weeks + " weeks" + (r.contract_weeks_assumed ? " (assumed)" : "")],
      ["Total incl. bills", gbp(r.total_incl_bills)],
      ["Walk", w == null ? "–" : Math.round(w) + " min"],
      ["Cycle", cy == null ? "–" : Math.round(cy) + " min"],
      ["Incl. walking time", adj == null ? "–" : gbp(adj) + "/wk"],
      ["Size", r.size_m2 ? r.size_m2 + " m²" : "not stated"],
      ["£ per m²", r.ppw_per_m2 ? gbp(r.ppw_per_m2, 2) + "/wk" : "–"],
      ["Kitchen shared by", r.kitchen_share ? r.kitchen_share : r.room_type === "studio" || r.room_type === "1-bed" ? "own kitchen" : "not stated"],
      ["Deposit", r.deposit != null ? gbp(r.deposit) : "not stated"],
      ["Supermarket", r.grocery ? esc(r.grocery.name) + ", " + Math.round(r.grocery.walk_min) + " min" : "–"],
      ["Gym", (r.amenities || {}).gym ? "on site" : r.gym ? esc(r.gym.name) + ", " + Math.round(r.gym.walk_min) + " min" : "–"],
    ];
    const am = r.amenities || {};
    const extras = [am.cinema && "cinema room", am.study && "study space", r.floor && esc(r.floor)].filter(Boolean);
    return '<li class="card' + (r.sold_out ? " sold" : "") + '" id="c-' + esc(r.id) + '">' +
      '<div class="card-top"><div><h3>' + title + '</h3><p class="op">' + sub + "</p></div>" +
      '<div class="price"><b>' + gbp(r.weekly_incl_bills, r.weekly_incl_bills % 1 ? 2 : 0) + "</b><small>per week incl. bills</small></div></div>" +
      '<div class="badges">' + scoreBadge(r) +
      '<span class="badge">' + esc(r.academic_year || "year not stated") + "</span>" +
      '<span class="badge' + (r.bills_status === "all" ? "" : " warn") + '">' + (r.bills_status === "all" ? "Bills included" : "Bills extra") + "</span>" +
      (r.sold_out ? '<span class="badge bad">Sold out</span>' : "") +
      (r.suspect ? '<span class="badge warn">Check price</span>' : "") +
      extras.map((x) => '<span class="badge">' + x + "</span>").join("") + "</div>" +
      '<dl class="facts">' + facts.map((f) => "<div><dt>" + f[0] + "</dt><dd>" + f[1] + "</dd></div>").join("") + "</dl>" +
      (r.bills_status === "all" ? "" : '<p class="note">' + billsText(r) + ".</p>") +
      (r.notes ? '<p class="note">' + esc(r.notes) + "</p>" : "") +
      '<div class="card-foot"><span><a href="' + esc(safeUrl(r.source_url)) + '" target="_blank" rel="noopener noreferrer">Source: ' + esc(r.source_label) + "</a> · last checked " + esc(fmtDate(r.fetched_at)) + "</span>" +
      '<label><input type="checkbox" data-cmp="' + esc(r.id) + '"' + (state.compare.includes(r.id) ? " checked" : "") + "> Compare</label></div></li>";
  }
  function renderList() {
    const slice = filtered.slice(0, state.shown);
    $("#list").innerHTML = slice.length ? slice.map(card).join("") : '<li class="card">No rooms match these filters. Try a higher budget or a longer walk.</li>';
    $("#more").hidden = filtered.length <= state.shown;
    $("#more").textContent = "Show more (" + (filtered.length - state.shown) + " left)";
  }

  /* ---------- map ---------- */
  function initMap() {
    map = L.map("map", { scrollWheelZoom: false }).setView([53.3795, -1.478], 14);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
    layer = L.layerGroup().addTo(map);
    map.on("click", () => map.scrollWheelZoom.enable());
    window.addEventListener("resize", () => map.invalidateSize());
  }
  function renderMap() {
    layer.clearLayers();
    const groups = {};
    filtered.forEach((r) => { const k = r.lat + "," + r.lon; (groups[k] = groups[k] || []).push(r); });
    Object.keys(META.campuses).forEach((id) => {
      const c = META.campuses[id];
      L.circleMarker([c.lat, c.lon], { radius: id === state.campus ? 10 : 6, color: "#0b5d4e", weight: 2, fillColor: id === state.campus ? "#0b5d4e" : "#fff", fillOpacity: 1 })
        .bindTooltip(c.label).addTo(layer);
    });
    Object.keys(groups).forEach((k) => {
      const rs = groups[k];
      const cheapest = rs.reduce((a, b) => (b.weekly_incl_bills < a.weekly_incl_bills ? b : a));
      const bestScore = Math.max.apply(null, rs.map((r) => (score(r) == null ? -big : score(r))));
      const cls = bestScore >= 5 ? "good" : bestScore <= -5 ? "bad" : "";
      const names = Array.from(new Set(rs.map((r) => r.building)));
      const top = rs.slice(0, 6);
      const html = "<h3>" + esc(names.slice(0, 2).join(" / ")) + "</h3>" + esc(cheapest.kind === "private" ? "Private let · " + cheapest.operator : cheapest.operator) +
        "<ul>" + top.map((r) => "<li><b>" + gbp(r.weekly_incl_bills) + "</b>/wk · " + esc(r.room_name) + " · " + r.contract_weeks + " wks" +
          (score(r) != null ? " · " + (score(r) >= 0 ? "+" : "−") + gbp(Math.abs(Math.round(score(r)))) + " value" : "") +
          ' · <a href="' + esc(safeUrl(r.source_url)) + '" target="_blank" rel="noopener noreferrer">source</a></li>').join("") + "</ul>" +
        (rs.length > top.length ? "<small>+" + (rs.length - top.length) + " more in the list</small>" : "");
      let m;
      if (cheapest.kind === "private") {
        // houses and flats: small dots, so the hall price pins stay readable
        m = L.circleMarker([cheapest.lat, cheapest.lon], { radius: 5, color: "#fff", weight: 1, fillColor: bestScore >= 5 ? "#0b6b3a" : "#4a4740", fillOpacity: 0.85 })
          .bindTooltip(gbp(Math.round(cheapest.weekly_incl_bills)) + "/wk · " + esc(names[0]));
      } else {
        const icon = L.divIcon({ className: "", html: '<span class="pin ' + cls + '">' + gbp(Math.round(cheapest.weekly_incl_bills)) + "</span>", iconSize: [0, 0] });
        m = L.marker([cheapest.lat, cheapest.lon], { icon: icon, zIndexOffset: 500 });
      }
      m.bindPopup(html, { maxWidth: 300 }).addTo(layer);
    });
  }

  /* ---------- compare ---------- */
  function toggleCompare(id, box) {
    const i = state.compare.indexOf(id);
    if (i >= 0) state.compare.splice(i, 1);
    else if (state.compare.length >= 4) { box.checked = false; alert("You can compare up to 4 rooms. Untick one first."); return; }
    else state.compare.push(id);
    renderCompare();
  }
  function renderCompare() {
    const rs = state.compare.map((id) => byId[id]).filter(Boolean);
    $("#compare").hidden = !rs.length;
    $("#compare-n").textContent = "(" + rs.length + " of 4)";
    if (!rs.length) { $("#compare-body").hidden = true; $("#compare-open").textContent = "Open"; return; }
    const rows = [
      ["Room", (r) => esc(r.room_name), null],
      ["Type", (r) => esc(META.room_type_labels[r.room_type]), null],
      ["Operator", (r) => esc(r.operator), null],
      ["£/week incl. bills", (r) => gbp(r.weekly_incl_bills, 2), (r) => -r.weekly_incl_bills],
      ["Advertised rent", (r) => gbp(r.weekly_rent, 2), null],
      ["Bills", (r) => (r.bills_status === "all" ? "included" : "+" + gbp(r.bills_addon_ppw, 2) + " est."), null],
      ["Contract", (r) => r.contract_weeks + " weeks" + (r.contract_weeks_assumed ? " (assumed)" : ""), null],
      ["Total incl. bills", (r) => gbp(r.total_incl_bills), (r) => -r.total_incl_bills],
      ["Value score", (r) => (score(r) == null ? "–" : (score(r) >= 0 ? "+" : "−") + gbp(Math.abs(score(r)), 0) + "/wk"), (r) => (score(r) == null ? -big : score(r))],
      ["Walk", (r) => (walk(r) == null ? "–" : Math.round(walk(r)) + " min"), (r) => (walk(r) == null ? -big : -walk(r))],
      ["Incl. walking time", (r) => gbp((r.commute_adj || {})[state.campus]) + "/wk", (r) => -((r.commute_adj || {})[state.campus] || big)],
      ["Size", (r) => (r.size_m2 ? r.size_m2 + " m²" : "not stated"), (r) => r.size_m2 || -big],
      ["£ per m²", (r) => (r.ppw_per_m2 ? gbp(r.ppw_per_m2, 2) : "–"), (r) => (r.ppw_per_m2 ? -r.ppw_per_m2 : -big)],
      ["Kitchen shared by", (r) => r.kitchen_share || "–", null],
      ["Deposit", (r) => (r.deposit != null ? gbp(r.deposit) : "not stated"), null],
      ["Year", (r) => esc(r.academic_year || "–"), null],
      ["Source", (r) => '<a href="' + esc(safeUrl(r.source_url)) + '" target="_blank" rel="noopener noreferrer">' + esc(r.source_label) + "</a>", null],
    ];
    let h = "<table><thead><tr><th></th>" + rs.map((r) => "<th>" + esc(r.building) + "</th>").join("") + "</tr></thead><tbody>";
    rows.forEach((row) => {
      let best = null;
      if (row[2] && rs.length > 1) { const v = rs.map(row[2]); const m = Math.max.apply(null, v); if (m > -big && v.filter((x) => x === m).length === 1) best = v.indexOf(m); }
      h += "<tr><td>" + row[0] + "</td>" + rs.map((r, i) => '<td class="' + (i === best ? "best" : "") + '">' + row[1](r) + "</td>").join("") + "</tr>";
    });
    $("#compare-body").innerHTML = h + "</tbody></table>";
  }

  /* ---------- static sections ---------- */
  function jump(id) {
    const r = byId[id];
    if (!r) return;
    resetFilters();
    if (r.sold_out) { state.avail = false; $("#f-avail").checked = false; }
    state.sort = "price"; $("#sort").value = "price";
    state.types.add(r.room_type);
    document.querySelectorAll("#f-types button").forEach((b) => b.setAttribute("aria-pressed", String(b.textContent === META.room_type_labels[r.room_type])));
    render();
    state.shown = Math.max(PAGE, filtered.findIndex((x) => x.id === id) + 1);
    renderList(); setView("list");
    const el = document.getElementById("c-" + id);
    if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.style.outline = "2px solid #0b5d4e"; }
  }
  function renderCheapest() {
    const rows = META.cheapest_by_type_area.filter((x) => !/^Other/.test(x.area));
    let h = "<thead><tr><th>Area</th><th>Type</th><th>Cheapest</th><th class=num>£/wk incl. bills</th><th class=num>Weeks</th><th class=num>Total</th></tr></thead><tbody>";
    let last = "";
    rows.forEach((x) => {
      h += '<tr class="click" data-id="' + esc(x.id) + '"><td>' + (x.area === last ? "" : "<b>" + esc(x.area) + "</b>") + "</td><td>" + esc(META.room_type_labels[x.room_type]) +
        "</td><td>" + esc(x.building) + (byId[x.id] && byId[x.id].kind !== "private" ? ", " + esc(x.room_name) : "") + '</td><td class="num">' + gbp(x.weekly_incl_bills, 2) + '</td><td class="num">' + x.contract_weeks +
        '</td><td class="num">' + gbp(x.total_incl_bills) + "</td></tr>";
      last = x.area;
    });
    $("#cheapest-table").innerHTML = h + "</tbody>";
    $("#cheapest-table").onclick = (e) => { const tr = e.target.closest("tr[data-id]"); if (tr) jump(tr.dataset.id); };
  }
  function renderTraps() {
    const t = META.contract_traps;
    const looks = t.filter((x) => x.weekly_looks_cheaper);
    const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
    $("#traps-intro").innerHTML = "A longer contract often shows a lower weekly price and still costs more in total. Of " + t.length +
      " rooms offered at two lengths, " + looks.length + " advertise a cheaper week on the longer contract; the longer contract costs a median " +
      gbp(med(t.map((x) => x.extra_total))) + " more overall. If you go home for the summer, compare totals, not weekly prices. " +
      "Private houses are usually 52 weeks, so their weekly rent is paid for about 8 more weeks than a 44-week hall room.";
    let h = "<thead><tr><th>Building</th><th>Room</th><th class=num>Short</th><th class=num>Long</th><th class=num>Extra weeks</th><th class=num>Extra cost</th><th class=num>Per extra week</th></tr></thead><tbody>";
    t.slice(0, 25).forEach((x) => {
      h += '<tr class="click" data-id="' + esc(x.long_id) + '"><td>' + esc(x.building) + "</td><td>" + esc(x.room_name) + '</td><td class="num">' + x.short_weeks + " wks @ " + gbp(x.short_ppw) +
        " = " + gbp(x.short_total) + '</td><td class="num">' + x.long_weeks + " wks @ " + gbp(x.long_ppw) + " = " + gbp(x.long_total) + '</td><td class="num">' + x.extra_weeks +
        '</td><td class="num">' + gbp(x.extra_total) + '</td><td class="num">' + gbp(x.cost_per_extra_week) + "</td></tr>";
    });
    $("#traps-table").innerHTML = h + "</tbody>";
    $("#traps-table").onclick = (e) => { const tr = e.target.closest("tr[data-id]"); if (tr) jump(tr.dataset.id); };
  }
  function renderMethod() {
    const m = META.models[state.campus] || {}, co = m.coefficients || {}, b = META.bills_estimate_ppw, src = META.bills_estimate_source;
    const billsTotal = (b.energy + b.water + b.internet).toFixed(2);
    const f = (k, unit) => (co[k] == null ? "n/a" : (co[k] >= 0 ? "+" : "−") + "£" + Math.abs(co[k]).toFixed(2) + (unit || ""));
    $("#method-body").innerHTML =
      "<h3>1. Make prices comparable</h3><p>Every price is shown as <b>£ per week including bills</b>. Where a listing does not include bills, an estimate is added and flagged: " +
      "energy £" + b.energy.toFixed(2) + ", water £" + b.water.toFixed(2) + ", broadband £" + b.internet.toFixed(2) + " per person per week (£" + billsTotal +
      ' in all), from <a href="' + esc(safeUrl(src.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(src.name) + "</a>. " + esc(src.detail) +
      " The <b>total</b> is that weekly figure times the contract weeks. Private houses that do not state a contract length are assumed to be " + META.private_house_default_weeks + " weeks, and say so.</p>" +
      "<h3>2. Measure the walk</h3><p>Walk and cycle times are routed along real paths (OpenStreetMap data, OSRM foot and bike profiles) from each building to the campus you pick. They are estimates: hills, crossings and your pace are not modelled.</p>" +
      "<h3>3. Value score</h3><p>The score asks: <i>given what this room is, what do rooms like it usually cost?</i> A regression is fitted across all " + (m.n || 0) +
      " rows on room type, whether it is a University of Sheffield residence, which year's price list it is from, walk time to your campus, contract length, size, how many share the kitchen, whether bills are included, and on-site gym, cinema and study space. " +
      "<b>Score = predicted price − actual price</b>, in £ per week. Positive means cheaper than its features predict. Negative means you pay a premium for something the model cannot see (newer building, better finish, brand) or it is simply dear.</p>" +
      "<p>For " + esc(META.campuses[state.campus].label) + " the model explains " + (m.r2 == null ? "n/a" : Math.round(m.r2 * 100) + "%") + " of the price differences, with a typical miss of £" + (m.rmse || 0).toFixed(0) +
      "/week, so treat scores within about ±£" + Math.round((m.rmse || 0) / 2) + " as noise. What the market charges per week, measured against an en-suite of typical size in a 5-person flat on a 44-week contract: studio " + f("type:studio") +
      "; shared bathroom " + f("type:shared-bath") + "; room in a shared house " + f("type:house-room") + "; each extra minute of walk " + f("walk_min") + "; each m² above typical " + f("size_vs_typical_m2") +
      "; each extra person sharing the kitchen " + f("kitchen_share_over_5") + "; on-site gym " + f("amenity:gym") + "; each contract week beyond 44 " + f("contract_weeks_over_44") +
      "; a University of Sheffield residence " + f("uos_residence") + "; a 2026/27 price list rather than 2027/28 " + f("year_2026_27") +
      ". Where a listing does not state size or flat size, the room is treated as typical, so a missing fact neither helps nor hurts it.</p>" +
      "<h3>4. Two simpler yardsticks</h3><p><b>£ per m²</b> is the weekly price divided by room size, where the provider states a size (" + META.counts.rows_with_size + " rows do). " +
      "<b>£ per week including walking time</b> adds the value of your time: " + META.campus_round_trips_per_week + " return trips a week at £" + META.value_of_time_gbp_per_hour +
      " an hour. A 15-minute walk costs 5 × 2 × 15 ÷ 60 = 2.5 hours, so £" + (2.5 * META.value_of_time_gbp_per_hour).toFixed(0) + " a week.</p>" +
      "<h3>What is missing</h3><p>Building age is not published consistently, so it is not in the model. Room size is missing for most rooms; they are treated as typical for their type. " +
      "Unite Students, iQ and Vita buildings are not in the data because their terms rule out automated collection. University of Sheffield and Sheffield Hallam prices are for 2026/27 until the 2027/28 lists are published. Deals such as cashback are ignored.</p>";
  }
  function renderSources() {
    const label = { collected: "Collected", "via-afs": "Via AFS listing", "link-out": "Link only", "no-sheffield": "No Sheffield building", infrastructure: "Supporting data" };
    let h = "<thead><tr><th>Source</th><th>Status</th><th>What it covers</th><th>Why</th></tr></thead><tbody>";
    META.sources.forEach((s) => {
      h += '<tr><td><a href="' + esc(safeUrl(s.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(s.name) + '</a></td><td><span class="status ' + esc(s.status) + '">' + esc(label[s.status] || s.status) +
        "</span></td><td>" + esc(s.covers) + "</td><td>" + esc(s.decision) + "</td></tr>";
    });
    $("#sources-table").innerHTML = h + "</tbody>";
    $("#footer-sources").innerHTML = "Prices from: " + META.sources.filter((s) => s.status === "collected").map((s) => '<a href="' + esc(safeUrl(s.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(s.name) + "</a>").join(", ") +
      ". Sources checked " + esc(fmtDate(META.sources_checked)) + ".";
  }
})();
