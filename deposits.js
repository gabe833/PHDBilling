/* =====================================================================
   SECURITY DEPOSITS — one ledger for every deposit PHD holds
   ---------------------------------------------------------------------
   Built to replace the Master Tracker / "Security Deposit Reconciliation"
   workbook. One record per deposit (not per rental), kept inside each
   rental's pm_deposit doc as `records`; deposits that aren't a rental's
   (the Reed & Welt reserve, the Judy portfolio, unidentified receipts,
   rentals not in the console) live in the "_other" doc, which also keeps
   the escrow check.

   Each record:
     names · received · amount (incl. any pet fee) · pet (non-refundable,
     goes to the owner) · account (escrow / income / split) ·
     stage (future → held → moveout → settled) · moveOut · deductions[] ·
     refund {amount, date, how, ref} · keptMoved (date the kept part went
     escrow → operating) · petPaid (date the pet fee went to the owner) ·
     check (matches / mismatch / missing) · notes · history[]
   Still held = amount − returned − kept − pet already paid to the owner.

   What the page does:
     · the ledger, filterable, with what each record still holds
     · transfers that are owed: kept deductions escrow → operating,
       deposits that landed in Rental Income → escrow, pet fees → owners
       (recorded here when done; nothing moves money)
     · the escrow check: balance − deposits held in escrow − interest −
       kept not yet moved = unexplained
     · move-out → deductions (move-out inspection findings and MagicDoor's
       unpaid balance one click away) → refund → itemized SC notice (PDF)
     · import the workbook's Deposit Ledger tab (CSV), safely re-runnable
   The old current / future / former fields are kept in step so alerts and
   the rental pages keep working.
   ===================================================================== */
(function(){
if(typeof render !== "function" || typeof pmState !== "function") return;

const DED = {cleaning:"Cleaning", damage:"Damage / repairs", rent:"Unpaid rent", fees:"Unpaid fees", utilities:"Utilities", keys:"Keys / locks", pet:"Pet damage", other:"Other"};
const HOW = {check:"Check", ach:"ACH / bank transfer", nickel:"Nickel", applied:"Applied to what they owe (nothing returned)", other:"Other"};
const ACCT = {escrow:"Escrow", income:"Rental Income", split:"Escrow + Rental Income", "":"Not recorded"};
const STAGE = {future:"Future tenant", held:"Held", moveout:"Moved out — to settle", settled:"Settled"};
const CHECK = {matches:["Matches", "green"], mismatch:["Mismatch", "gold"], missing:["Missing info", "gold"], "":["Not checked", "grey"]};
const OTHER = "_other";
const me = () => (typeof Cloud !== "undefined" && Cloud.email) || "This browser";
const dDays = () => Number((pmSettings() || {}).depositDays) || 30;
const C = x => x == null || x === "" ? 0 : cents(x);
const today = () => todayISO();
const plusDays = (iso, n) => PMCore.isoOf(PMCore.dayNum(iso) + n);
const daysTo = iso => PMCore.dayNum(iso) - PMCore.dayNum(today());
const DEPS = () => pmState().deposits;
const fY = iso => { if(!iso) return ""; const d = new Date(String(iso).slice(0, 10) + "T12:00:00"); return isNaN(d) ? iso : d.toLocaleDateString("en-US", {month:"short", day:"numeric", year:"numeric"}); };

/* ---------- money on one record ---------- */
const keptC = r => (r.deductions || []).reduce((a, x) => a + C(x.amount), 0);
const petC = r => C(r.pet);
const returnedC = r => r.refund && r.refund.amount != null && r.refund.amount !== "" ? C(r.refund.amount) : r.stage === "settled" ? Math.max(0, C(r.amount) - petC(r) - keptC(r)) : 0;
const dueBackC = r => Math.max(0, C(r.amount) - petC(r) - keptC(r));
const owesC = r => Math.max(0, keptC(r) - (C(r.amount) - petC(r)));
// a credit PHD gives the tenant at move-out (paid from operating, billed to the owner) — on top of the deposit back
const creditC = r => C(r.credit && r.credit.amount);
function heldC(r){
  const paidPet = r.petPaid ? petC(r) : 0;
  if(r.stage === "settled") return Math.max(0, C(r.amount) - returnedC(r) - keptC(r) - paidPet);
  return Math.max(0, C(r.amount) - paidPet);
}
// the kept part still sitting in escrow, waiting to go to operating
const keptWaitingC = r => r.stage === "settled" && !r.keptMoved && !r.keptNa && (r.account === "escrow" || r.account === "split") ? keptC(r) : 0;
function rState(r){
  if(r.stage !== "moveout") return {k:r.stage || "held"};
  if(!r.moveOut) return {k:"nodate"};
  const due = plusDays(r.moveOut, dDays()), left = daysTo(due);
  return {k:left < 0 ? "overdue" : "open", due, left};
}

/* ---------- records: stored ones, or read from the old current / future / former fields ---------- */
const legacyDone = f => /^(yes|returned|done|refund|sent|paid|mailed|applied)/i.test(String(f.returned || "").trim());
function fromLegacy(d){
  const out = [], mk = (x, stage, extra) => x && (x.names || x.amount || x.moveOut) ? out.push(Object.assign({id:"lg_" + stage, names:x.names || "", amount:x.amount ?? null, received:x.collectedOn || "", account:"", stage, check:"",
    notes:[x.notes, x.amountText && !x.amount ? `Amount noted as "${x.amountText}"` : ""].filter(Boolean).join(" · "), deductions:x.deductions || [], refund:x.refund || {}, moveOut:x.moveOut || "", legacy:true}, extra || {})) : 0;
  mk(d.current, "held"); mk(d.future, "future");
  if(d.former) mk(d.former, legacyDone(d.former) || d.former.settledOn ? "settled" : "moveout", {returnedNote:d.former.returned || "", settledOn:d.former.settledOn || ""});
  return out;
}
const recsOf = id => { const d = DEPS()[id]; return !d ? [] : Array.isArray(d.records) ? d.records : fromLegacy(d); };
// keep the old fields in step, so the alerts, the property list and the property page still read the right thing
function syncLegacy(d){
  const R = d.records || [], pick = st => R.filter(r => r.stage === st);
  const join = rs => ({names:rs.map(r => r.names).filter(Boolean).join(" · "), amount:rs.length ? rs.reduce((a, r) => a + heldC(r), 0) / 100 : null});
  d.current = pick("held").length ? join(pick("held")) : {};
  d.future = pick("future").length ? join(pick("future")) : {};
  const mo = pick("moveout").sort((a, b) => String(a.moveOut).localeCompare(b.moveOut))[0];
  const st = R.filter(r => r.stage === "settled").sort((a, b) => String(b.settledOn || "").localeCompare(a.settledOn || ""))[0];
  d.former = mo ? {names:mo.names, amount:C(mo.amount) / 100, moveOut:mo.moveOut || "", returned:""} : st ? {names:st.names, amount:C(st.amount) / 100, moveOut:st.moveOut || "", returned:st.returnedNote || `Settled ${st.settledOn || ""}`} : {};
}
function hist(r, what){ r.history = (r.history || []).concat([{at:new Date().toISOString(), by:me(), what:String(what).slice(0, 240)}]).slice(-80); }
function saveRecs(id, recs, log){
  const d = JSON.parse(JSON.stringify(DEPS()[id] || {propertyId:id === OTHER ? null : id}));
  if(!Array.isArray(d.records) && !d.legacy) d.legacy = {current:d.current || null, future:d.future || null, former:d.former || null};
  d.records = recs.map(r => { const x = Object.assign({}, r); if(x.legacy){ delete x.legacy; x.id = "dp_" + uid(); } return x; });
  if(id !== OTHER) syncLegacy(d);
  snapshot(); DEPS()[id] = d; commit();
  if(log) actLog("deposits", log, {side:"pm", pid:id === OTHER ? undefined : id});
}
const otherDoc = () => DEPS()[OTHER] || {};

/* ---------- MagicDoor's view ---------- */
function mdDep(pid){
  try{ const x = typeof mdFor === "function" && mdFor(pid); if(!x) return null;
    const L = x.lease, E = x.endedLease;
    return {paidC:L ? C(L.depositPaid) : null, dueC:L ? C(L.depositDue) : 0, names:L && typeof mdTenants === "function" ? mdTenants(L) : "", endedBal:E ? C(E.balance) : 0, endedEnd:E ? E.end : null,
      endedNames:E ? (E.tenants || []).map(t => t.name).filter(Boolean).join(" / ") : ""}; }catch(e){ return null; }
}

/* ---------- the ledger against MagicDoor's current lease (names and deposit paid, as MagicDoor's API documents them) ---------- */
const lastNames = s => new Set(String(s || "").split(/\s*(?:\/|,|&|·|\band\b)\s*/i).map(x => x.trim().split(/\s+/).pop().toLowerCase().replace(/[^a-z]/g, "")).filter(x => x.length > 1));
function mdLeaseFor(pid){ try{ const x = typeof mdFor === "function" && mdFor(pid); return x && x.lease && !x.lease.combined ? x.lease : null; }catch(e){ return null; } }
// what's different on one rental: the ledger's "held" names aren't MagicDoor's tenants, or MagicDoor has a deposit the ledger doesn't
function dMdDiff(p){
  const L = mdLeaseFor(p.id); if(!L || !(C(L.depositPaid) > 0)) return null;
  const live = (L.tenants || []).filter(t => !t.movedOut && t.name), mdNames = live.map(t => t.name).join(" / "), want = lastNames(mdNames);
  const held = recsOf(p.id).filter(r => r.stage === "held");
  if(!held.length) return {kind:"missing", p, L, mdNames, mdC:C(L.depositPaid)};
  const match = held.find(r => [...lastNames(r.names)].some(n => want.has(n)));
  if(match) return null;
  return {kind:"names", p, L, mdNames, mdC:C(L.depositPaid), rec:held[0]};
}
function dMdCard(v){
  const diffs = pmState().properties.filter(p => !p.deleted && p.status !== "inactive").map(dMdDiff).filter(Boolean);
  if(!diffs.length) return;
  const c = elm("div", "card"); c.style.marginTop = "14px";
  c.innerHTML = `<div class="card-h"><h3>MagicDoor check</h3><span class="tag gold">${diffs.length} to look at</span></div>
    <p class="help" style="padding:0 16px">The ledger compared with each rental's current lease in MagicDoor. Nothing changes until you pick an action.</p>
    <div class="tbl-wrap"><table class="tbl"><tbody>${diffs.map((d, i) => `<tr ${i >= 5 && !S.ui.dpMdAll ? 'hidden' : ""}><td><b>${esc(d.p.name)}</b><div class="item-s">MagicDoor: ${esc(d.mdNames || "—")} · ${usd(d.mdC)} paid · lease from ${esc(fdateS(d.L.start))}</div></td>
      <td>${d.kind === "missing" ? `<span class="muted">No deposit held here in the ledger</span>` : `Ledger says <b>${esc(d.rec.names || "—")}</b> · ${usd(C(d.rec.amount))}`}</td>
      <td class="r nw">${d.kind === "missing" ? `<button class="btn sm" data-mdadd="${i}">Add ${usd(d.mdC)} from MagicDoor</button>` : `<button class="btn sm" data-mdnm="${i}" title="The ledger's names are an earlier tenant's typo or old import">Use MagicDoor's names</button> <button class="btn sm ghost" data-mdold="${i}" title="Those tenants moved out: start their move-out and add the new lease's deposit">They moved out</button>`}</td></tr>`).join("")}</tbody></table></div>${diffs.length > 5 ? `<div style="padding:10px 20px;border-top:1px solid var(--ds-line-2)"><a href="#" id="dpMdMore">${S.ui.dpMdAll ? "Show fewer" : `Show all ${diffs.length}`}</a></div>` : ""}`;
  v.appendChild(c);
  const more = c.querySelector("#dpMdMore"); if(more) more.onclick = e => { e.preventDefault(); S.ui.dpMdAll = !S.ui.dpMdAll; render(); };
  const nm = s => String(s || "").replace(/,\s*/g, " / ");
  c.querySelectorAll("[data-mdadd]").forEach(b => b.onclick = () => { const d = diffs[+b.dataset.mdadd];
    if(!confirm(`Add ${usd(d.mdC)} held for ${d.mdNames} at ${d.p.name} (MagicDoor's lease from ${fdateS(d.L.start)})?`)) return;
    saveRecs(d.p.id, recsOf(d.p.id).concat([{id:"dp_" + uid(), names:nm(d.mdNames), amount:d.mdC / 100, received:d.L.start || "", account:"escrow", stage:"held", check:"matches", notes:"From MagicDoor's lease " + d.L.id, history:[{at:new Date().toISOString(), by:me(), what:"Added from MagicDoor's current lease"}]}]), `Deposit added from MagicDoor · ${d.p.name} · ${d.mdNames} ${usd(d.mdC)}`); });
  c.querySelectorAll("[data-mdnm]").forEach(b => b.onclick = () => { const d = diffs[+b.dataset.mdnm];
    if(!confirm(`Change the ledger's names at ${d.p.name} from "${d.rec.names}" to "${d.mdNames}"?`)) return;
    const recs = recsOf(d.p.id).map(r => r.id === d.rec.id ? Object.assign({}, r, {names:nm(d.mdNames)}) : r); const x = recs.find(r => r.id === d.rec.id || (d.rec.legacy && r.legacy)); if(x) hist(x, `Names changed from "${d.rec.names}" to MagicDoor's`);
    saveRecs(d.p.id, recs, `Deposit names from MagicDoor · ${d.p.name} · ${d.rec.names} → ${d.mdNames}`); });
  c.querySelectorAll("[data-mdold]").forEach(b => b.onclick = () => { const d = diffs[+b.dataset.mdold];
    if(!confirm(`${d.rec.names} moved out of ${d.p.name}: start their deposit's move-out (the 30-day clock), and add ${usd(d.mdC)} held for ${d.mdNames}?`)) return;
    const E = (() => { try{ const x = mdFor(d.p.id); return x && x.endedLease; }catch(e){ return null; } })();
    const mo = prompt(`Move-out date for ${d.rec.names} (YYYY-MM-DD)`, (E && (E.moveOut || E.end)) || (d.L.start ? plusDays(d.L.start, -1) : today())); if(!mo || !/^\d{4}-\d{2}-\d{2}$/.test(mo)) return;
    const recs = recsOf(d.p.id).map(r => r.id === d.rec.id ? Object.assign({}, r, {stage:"moveout", moveOut:mo}) : r);
    recs.push({id:"dp_" + uid(), names:nm(d.mdNames), amount:d.mdC / 100, received:d.L.start || "", account:"escrow", stage:"held", check:"matches", notes:"From MagicDoor's lease " + d.L.id, history:[{at:new Date().toISOString(), by:me(), what:"Added from MagicDoor's current lease"}]});
    saveRecs(d.p.id, recs, `Deposit: ${d.rec.names} moved out ${mo}; ${d.mdNames} ${usd(d.mdC)} added from MagicDoor · ${d.p.name}`); });
}

/* ---------- everything, flattened ---------- */
function dAll(){
  const P2 = pmState(), out = [];
  P2.properties.filter(p => !p.deleted).forEach(p => recsOf(p.id).forEach(r => out.push({r, p, docId:p.id, place:p.name})));
  recsOf(OTHER).forEach(r => out.push({r, p:null, docId:OTHER, place:r.place || "Other"}));
  out.forEach(x => { const r = x.r, s = rState(r), iss = [];
    if(s.k === "overdue") iss.push(`Return ${-s.left} day${s.left === -1 ? "" : "s"} overdue`);
    else if(s.k === "open" && s.left <= 10) iss.push(`Return due in ${s.left} day${s.left === 1 ? "" : "s"}`);
    if(s.k === "nodate") iss.push("Move-out date missing");
    if(r.check === "mismatch") iss.push("Sources disagree");
    // MagicDoor has a move-out date on this lease (notice given): the deposit's 30-day clock starts then
    if(r.stage === "held" && x.p){ const L = mdLeaseFor(x.p.id); if(L && L.moveOut) iss.push(`Moving out ${fdateS(L.moveOut)} per MagicDoor — start the move-out`); }
    if(r.check === "missing") iss.push("Missing information");
    if(r.stage !== "settled" && !C(r.amount)) iss.push("No amount");
    if(r.account === "income" && heldC(r) > 0) iss.push("Sitting in Rental Income");
    if(keptWaitingC(r)) iss.push(`${usd(keptWaitingC(r))} kept, not moved to operating`);
    if(petC(r) && !r.petPaid && r.stage === "settled") iss.push(`${usd(petC(r))} pet fee owed to the owner`);
    x.s = s; x.issues = iss; x.held = heldC(r); });
  return out;
}
function dTotals(all){
  const t = {heldC:0, escrowC:0, incomeC:0, splitC:0, futC:0, moveN:0, moveC:0, overdueN:0, keptWaitC:0, petOwedC:0, incomeHeldC:0, n:{matches:0, mismatch:0, missing:0, "":0}};
  all.forEach(({r, s, held}) => { t.heldC += held; if(r.account === "escrow") t.escrowC += held; else if(r.account === "income") t.incomeC += held; else if(r.account === "split") t.splitC += held;
    if(r.stage === "future") t.futC += held;
    if(r.stage === "moveout"){ t.moveN++; t.moveC += held; if(s.k === "overdue") t.overdueN++; }
    t.keptWaitC += keptWaitingC(r); if(petC(r) && !r.petPaid) t.petOwedC += petC(r); if(r.account === "income" && held > 0) t.incomeHeldC += held;
    t.n[r.check || ""] = (t.n[r.check || ""] || 0) + 1; });
  return t;
}
function bankBal(){
  try{ if(typeof window.brTx !== "function") return null;
    const tx = window.brTx("fcb-8191").filter(t => t.balC != null), last = tx[tx.length - 1];
    return last ? {c:last.balC, date:last.date, src:"First Citizens 8191 statement (Bank reconciliation)"} : null; }catch(e){ return null; }
}

/* ---------- the page ---------- */
function pgDeposits(){
  const P2 = pmState(); if(!P2.properties.length) return pmEmpty();
  const ui = S.ui, all = dAll(), T = dTotals(all), v = $("#view"), rc = otherDoc().recon || {}, bb = bankBal();
  actions([["Import tracker", () => dImportSheet()], ["Add a deposit", () => dRecordSheet(null, null)], ["Download CSV", () => dCsv(all)]]);
  const tab = ui.dpTab || "ledger";
  const hero = elm("div", "card dp-hero");
  hero.innerHTML = `<div class="dp-k main"><span>Deposits PHD holds</span><b>${usd(T.heldC)}</b><em>${all.filter(x => x.held > 0).length} deposits · ${usd(T.escrowC)} in escrow${T.incomeC ? ` · ${usd(T.incomeC)} in Rental Income` : ""}${T.splitC ? ` · ${usd(T.splitC)} split` : ""}</em></div>
    <div class="dp-k ${T.overdueN ? "bad" : T.moveN ? "warn" : ""}"><span>Move-outs to settle</span><b>${T.moveN}${T.moveC ? " · " + usd(T.moveC) : ""}</b><em>${T.overdueN ? `${T.overdueN} past the ${dDays()}-day deadline` : `${dDays()} days from move-out (South Carolina)`}</em></div>
    <div class="dp-k ${T.keptWaitC || T.incomeHeldC || T.petOwedC ? "warn" : "ok"}"><span>Transfers owed</span><b>${usd(T.keptWaitC + T.incomeHeldC + T.petOwedC)}</b><em>${[T.keptWaitC && `${usd(T.keptWaitC)} kept → operating`, T.incomeHeldC && `${usd(T.incomeHeldC)} income → escrow`, T.petOwedC && `${usd(T.petOwedC)} pet fees → owners`].filter(Boolean).join(" · ") || "Nothing to move"}</em></div>
    <div class="dp-k ${T.n.mismatch || T.n.missing ? "warn" : ""}"><span>Checked against the books</span><b>${T.n.matches || 0} match</b><em>${T.n.mismatch || 0} mismatch · ${T.n.missing || 0} missing info${T.n[""] ? ` · ${T.n[""]} not checked` : ""}</em></div>`;
  v.appendChild(hero);
  const bar = elm("div", "card dp-bar");
  const tabs = [["ledger", "Ledger"], ["transfers", "Transfers owed"], ["escrow", "Escrow check"]];
  bar.innerHTML = `<div class="sc-seg">${tabs.map(([k, l]) => `<button data-dpt="${k}" class="${tab === k ? "on" : ""}">${l}</button>`).join("")}</div>`;
  v.appendChild(bar);
  bar.querySelectorAll("[data-dpt]").forEach(b => b.onclick = () => { ui.dpTab = b.dataset.dpt; persistUi(); render(); });
  if(tab === "transfers") return dTransfers(v, all);
  if(tab === "escrow") return dEscrow(v, all, T, rc, bb);

  try{ if(typeof pmDepOpenCard === "function") pmDepOpenCard(v); }catch(e){ console.error("deposits not fully paid:", e); }   // app.js: what MagicDoor says is still owed
  try{ dMdCard(v); }catch(e){ console.error("deposits MagicDoor check:", e); }
  const F = ui.dpF || "held", q = String(ui.dpQ || "").toLowerCase();
  const filt = {held:["Held now", x => x.held > 0], attn:["Needs a look", x => x.issues.length], move:["Move-outs", x => x.r.stage === "moveout"], fut:["Future tenants", x => x.r.stage === "future"], settled:["Settled", x => x.r.stage === "settled"], all:["All", () => true]};
  const fb = elm("div", "dp-fb");
  fb.innerHTML = `<div class="sc-seg">${Object.entries(filt).map(([k, [l, fn]]) => `<button data-dpf="${k}" class="${F === k ? "on" : ""}">${l} · ${all.filter(fn).length}</button>`).join("")}</div><input type="search" id="dpQ" placeholder="Search rentals, tenants or notes" value="${esc(ui.dpQ || "")}">`;
  bar.appendChild(fb);
  fb.querySelectorAll("[data-dpf]").forEach(b => b.onclick = () => { ui.dpF = b.dataset.dpf; persistUi(); render(); });
  fb.querySelector("#dpQ").oninput = e => { ui.dpQ = e.target.value; clearTimeout(pgDeposits.t); pgDeposits.t = setTimeout(() => { render(); const i = $("#dpQ"); if(i){ i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); };
  const list = all.filter(filt[F] ? filt[F][1] : () => true).filter(x => !q || [x.place, x.r.names, x.r.notes].join(" ").toLowerCase().includes(q))
    .sort((a, b) => a.place.localeCompare(b.place, undefined, {numeric:true}) || String(a.r.received || "").localeCompare(b.r.received || ""));
  const stageTag = x => { const s = x.s, r = x.r;
    if(s.k === "overdue") return `<span class="tag red">Overdue ${-s.left}d</span>`;
    if(s.k === "open") return `<span class="tag ${s.left <= 10 ? "gold" : "grey"}">Return by ${esc(fdateS(s.due))}</span>`;
    if(s.k === "nodate") return `<span class="tag gold">Moved out · no date</span>`;
    if(r.stage === "settled") return `<span class="tag green">Settled${r.settledOn ? " " + esc(fY(r.settledOn)) : ""}</span>`;
    if(r.stage === "future") return `<span class="tag grey">Future tenant</span>`;
    return `<span class="tag">Held</span>`; };
  const c = elm("div", "card");
  const sum = k => list.reduce((a, x) => a + k(x), 0);
  c.innerHTML = list.length ? `<div class="tbl-wrap"><table class="tbl dp-tbl"><thead><tr><th>Rental</th><th>Tenants</th><th>Received</th><th class="r">Deposit</th><th>Account</th><th class="r">Returned</th><th class="r">Kept</th><th class="r">Still held</th><th>Status</th><th></th></tr></thead>
    <tbody>${list.map((x, i) => { const r = x.r, md = x.p ? mdDep(x.p.id) : null; return `<tr data-dpi="${i}" class="tk-r">
      <td><div class="item-t">${esc(x.place)}</div>${x.r.unitNote ? `<div class="item-s muted">${esc(x.r.unitNote)}</div>` : ""}${!x.p ? `<div class="item-s muted">${r.kind === "reserve" ? "Owner reserve" : r.kind === "unidentified" ? "Not identified yet" : "Not a console rental"}</div>` : ""}</td>
      <td>${esc(r.names || "—")}${petC(r) ? `<div class="item-s">incl. ${usd(petC(r))} pet fee${r.petPaid ? " (paid to owner)" : ""}</div>` : ""}</td>
      <td>${r.received ? esc(fY(r.received)) : `<span class="muted">—</span>`}</td>
      <td class="r num">${C(r.amount) ? usd(C(r.amount)) : `<span class="muted">—</span>`}</td>
      <td>${r.account ? esc(ACCT[r.account]) : `<span class="muted">—</span>`}</td>
      <td class="r num">${returnedC(r) ? usd(returnedC(r)) : ""}</td><td class="r num">${keptC(r) ? usd(keptC(r)) : ""}</td>
      <td class="r num"><b>${x.held ? usd(x.held) : "—"}</b></td>
      <td>${stageTag(x)} ${r.check ? `<span class="tag ${CHECK[r.check][1]}">${CHECK[r.check][0]}</span>` : ""}${x.issues.filter(t => !/^Return|Sources|Missing information/.test(t)).map(t => `<div class="dp-i">${esc(t)}</div>`).join("")}${md && md.paidC != null && r.stage === "held" && Math.abs(md.paidC - C(r.amount)) > 100 && recsOf(x.p.id).filter(y => y.stage === "held").length === 1 ? `<div class="dp-i">MagicDoor shows ${usd(md.paidC)}</div>` : ""}</td>
      <td class="act"><span class="sc-go">›</span></td></tr>`; }).join("")}</tbody>
    <tfoot><tr><td colspan="3"><b>${list.length} deposit${list.length === 1 ? "" : "s"}</b></td><td class="r num"><b>${usd(sum(x => C(x.r.amount)))}</b></td><td></td><td class="r num"><b>${usd(sum(x => returnedC(x.r)))}</b></td><td class="r num"><b>${usd(sum(x => keptC(x.r)))}</b></td><td class="r num"><b>${usd(sum(x => x.held))}</b></td><td colspan="2"></td></tr></tfoot></table></div>`
    : `<div class="empty"><b>${all.length ? "Nothing here" : "No deposits yet"}</b><p>${all.length ? "Try another filter." : "Import the tracker (its Deposit Ledger tab, saved as CSV) or add deposits one by one."}</p></div>`;
  v.appendChild(c);
  c.querySelectorAll("[data-dpi]").forEach(tr => tr.onclick = () => { const x = list[+tr.dataset.dpi]; dRecordSheet(x.docId, x.r.id); });
}

/* what has to move between accounts — recorded here when done */
function dTransfers(v, all){
  const kept = all.filter(x => keptWaitingC(x.r)), inc = all.filter(x => x.r.account === "income" && x.held > 0), split = all.filter(x => x.r.account === "split" && x.held > 0), pet = all.filter(x => petC(x.r) && !x.r.petPaid);
  const sec = (title, help, rows, amt, btn, fn) => { const c = elm("div", "card");
    c.innerHTML = `<div class="card-h"><h3>${title} · ${usd(rows.reduce((a, x) => a + amt(x), 0))}</h3></div><p class="help" style="padding:0 16px">${help}</p>
      ${rows.length ? `<div class="tbl-wrap"><table class="tbl"><tbody>${rows.map((x, i) => `<tr><td><b>${esc(x.place)}</b><div class="item-s">${esc(x.r.names || "")}</div></td><td>${esc(fn ? fn(x) : "")}</td><td class="r num"><b>${usd(amt(x))}</b></td><td class="r">${btn ? `<button class="btn sm" data-tr="${i}">${btn}</button>` : ""}<a href="#" data-to="${i}" style="margin-left:8px;font-size:12.5px">Open</a></td></tr>`).join("")}</tbody></table></div>` : `<p class="muted" style="padding:0 16px 12px">Nothing to move.</p>`}`;
    v.appendChild(c); return c; };
  const wire = (c, rows, on) => { c.querySelectorAll("[data-to]").forEach(a => a.onclick = e => { e.preventDefault(); const x = rows[+a.dataset.to]; dRecordSheet(x.docId, x.r.id); });
    c.querySelectorAll("[data-tr]").forEach(b => b.onclick = () => on(rows[+b.dataset.tr])); };
  const mark = (x, what, apply) => { const when = prompt(`${what}\n\nDate it was done (YYYY-MM-DD). This only records it — no money moves from here.`, today()); if(!when) return;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(when)) return toast("Use YYYY-MM-DD");
    const recs = recsOf(x.docId).map(r => r.id === x.r.id ? Object.assign({}, r) : r), r = recs.find(y => y.id === x.r.id); apply(r, when); hist(r, `${what} — done ${when}`);
    saveRecs(x.docId, recs, `Deposit transfer recorded · ${x.place} · ${what}`); toast("Recorded", true); };
  wire(sec("Kept deductions: escrow → operating", "What was kept at move-out is PHD's or the owner's, not the tenant's — it leaves escrow once the refund has gone.", kept, x => keptWaitingC(x.r), "Mark moved", x => `${x.r.refund && x.r.refund.date ? "Refund sent " + fdateS(x.r.refund.date) : "Settled"}${x.r.keptMemo ? " · " + x.r.keptMemo : ""}`), kept,
    x => mark(x, `${usd(keptWaitingC(x.r))} kept moved escrow → operating`, (r, w) => { r.keptMoved = w; }));
  wire(sec("Received into Rental Income: → escrow", "Deposits paid into the Rental Income account belong in escrow while they're held.", inc, x => x.held, "Mark moved", x => x.r.received ? "Received " + fdateS(x.r.received) : ""), inc,
    x => mark(x, `${usd(x.held)} moved Rental Income → escrow`, r => { r.account = "escrow"; }));
  if(split.length) wire(sec("Split between escrow and Rental Income", "The split isn't recorded — check the bank, then set the account on the deposit.", split, x => x.held, null, () => ""), split, () => {});
  wire(sec("Pet fees owed to owners", "Pet fees are non-refundable and go to the owner (Peter, Nov 12, 2026).", pet, x => petC(x.r), "Mark paid to owner", x => x.r.stage === "settled" ? "Tenant moved out — release now" : "Tenant still in place"), pet,
    x => mark(x, `${usd(petC(x.r))} pet fee paid to the owner`, (r, w) => { r.petPaid = w; }));
}

/* the escrow account against what it should hold */
function dEscrow(v, all, T, rc, bb){
  const escrowHeld = all.filter(x => x.r.account === "escrow").reduce((a, x) => a + x.held, 0);
  const balC = rc.balance != null && rc.balance !== "" ? C(rc.balance) : bb ? bb.c : null, intC = C(rc.interest), unexpl = balC == null ? null : balC - escrowHeld - intC - T.keptWaitC;
  const c = elm("div", "card dp-esc");
  c.innerHTML = `<div class="card-h"><h3>Escrow check</h3></div>
    <div class="dp-escg">
      <div class="dp-escf"><label class="fld"><span>Escrow balance</span><input type="number" step="0.01" id="esB" value="${rc.balance ?? ""}" placeholder="${bb ? (bb.c / 100).toFixed(2) : ""}"></label>
        <label class="fld"><span>As of</span><input type="date" id="esD" value="${esc(rc.asOf || (bb ? bb.date : ""))}"></label>
        <label class="fld"><span>From</span><input type="text" id="esS" value="${esc(rc.source || (bb ? bb.src : ""))}" placeholder="e.g. QuickBooks SD Escrow, bank statement"></label>
        <label class="fld"><span>Interest earned and left in escrow</span><input type="number" step="0.01" id="esI" value="${rc.interest ?? ""}"></label>
        <label class="fld"><span>Notes</span><textarea id="esN" rows="2">${esc(rc.notes || "")}</textarea></label>
        <button class="btn sm primary" id="esSave">Save</button></div>
      <table class="tbl dp-esct"><tbody>
        <tr><td>Escrow balance${rc.asOf ? ` · ${esc(fdateS(rc.asOf))}` : ""}</td><td class="r num">${balC == null ? "—" : usd(balC)}</td></tr>
        <tr><td>Less deposits held in escrow (${all.filter(x => x.r.account === "escrow" && x.held > 0).length})</td><td class="r num">−${usd(escrowHeld)}</td></tr>
        <tr><td>Less interest left in escrow</td><td class="r num">−${usd(intC)}</td></tr>
        <tr><td>Less kept deductions not yet moved to operating</td><td class="r num">−${usd(T.keptWaitC)}</td></tr>
        <tr class="tot"><td><b>Unexplained</b></td><td class="r num"><b class="${unexpl != null && Math.abs(unexpl) > 100 ? "tk-late" : ""}">${unexpl == null ? "—" : usd(unexpl)}</b></td></tr>
        <tr><td class="muted">Held in Rental Income (not in escrow)</td><td class="r num muted">${usd(T.incomeC)}</td></tr>
        <tr><td class="muted">Held, account split or not recorded</td><td class="r num muted">${usd(T.splitC + all.filter(x => !x.r.account).reduce((a, x) => a + x.held, 0))}</td></tr>
      </tbody></table></div>
    <p class="help" style="padding:0 16px 14px">Unexplained is usually deposits or past returns that aren't in the ledger yet. ${bb ? `The First Citizens 8191 statement in Bank reconciliation shows ${usd(bb.c)} on ${esc(fdateS(bb.date))}.` : "Import the escrow account's bank statement in Bank reconciliation to fill the balance from the bank."}</p>`;
  v.appendChild(c);
  c.querySelector("#esSave").onclick = () => {
    const d = JSON.parse(JSON.stringify(otherDoc())); d.records = recsOf(OTHER);
    const was = d.recon || {};
    d.recon = {balance:$("#esB").value === "" ? null : Number($("#esB").value), asOf:$("#esD").value, source:$("#esS").value.trim(), interest:$("#esI").value === "" ? null : Number($("#esI").value), notes:$("#esN").value.trim(), at:new Date().toISOString(), by:me()};
    d.reconHistory = (d.reconHistory || []).concat([was.at ? was : null].filter(Boolean)).slice(-24);
    snapshot(); DEPS()[OTHER] = d; commit(); actLog("deposits", `Escrow check saved: ${d.recon.balance != null ? usd(C(d.recon.balance)) : "no balance"} as of ${d.recon.asOf || "?"}`, {side:"pm"}); toast("Saved", true);
  };
}

/* ---------- one deposit ---------- */
function dRecordSheet(docId, rid, preset){
  const isNew = !rid, P2 = pmState();
  let recs = docId ? recsOf(docId).map(r => JSON.parse(JSON.stringify(r))) : [];
  let r = rid ? recs.find(x => x.id === rid) : Object.assign({id:"dp_" + uid(), names:"", amount:null, received:today(), account:"escrow", stage:"held", check:"", deductions:[], refund:{}, notes:""}, preset || {});
  if(!r) return toast("That deposit isn't there any more");
  r.deductions = r.deductions || []; r.refund = r.refund || {};
  let pid = docId && docId !== OTHER ? docId : (preset && preset.pid) || "";
  const sh = $("#sheet"); let dirty = false;
  const read = () => {
    const g = id => sh.querySelector(id);
    if(g("#drP")) pid = g("#drP").value;
    sh.querySelectorAll("[data-f]").forEach(el => { const f = el.dataset.f; r[f] = el.type === "number" ? (el.value === "" ? null : Number(el.value)) : el.value.trim(); });
    sh.querySelectorAll("[data-dd]").forEach(el => { const x = r.deductions[+el.dataset.dd]; if(!x) return; x.kind = el.querySelector("[data-k]").value; x.label = el.querySelector("[data-l]").value.trim(); x.amount = el.querySelector("[data-a]").value === "" ? null : Number(el.querySelector("[data-a]").value); });
    ["date", "how", "ref"].forEach(k => { const el = sh.querySelector(`[data-rf="${k}"]`); if(el) r.refund[k] = el.value.trim(); });
    const ra = sh.querySelector('[data-rf="amount"]'); if(ra) r.refund.amount = ra.value === "" ? null : Number(ra.value);
    const ca = sh.querySelector("#drCrA"), cw = sh.querySelector("#drCrW");
    if(ca){ const v = ca.value === "" ? null : Number(ca.value); r.credit = Object.assign({}, r.credit || {}, {amount:v, why:cw ? cw.value.trim() : ""}); if(!(v > 0) && !(r.credit && r.credit.sent)) delete r.credit; }
  };
  const draw = () => {
    const p = pid ? pmProp(pid) : null, md = p ? mdDep(p.id) : null, s = rState(r), done = r.stage === "settled";
    const insp = p ? Object.values(S.insp || {}).filter(x => x && x.pid === p.id && x.kind === "move_out").sort((a, b) => String(b.date).localeCompare(a.date))[0] : null;
    const findings = insp && typeof inFindings === "function" ? inFindings(insp) : [];
    const f = (k, label, type, extra) => `<label class="fld"><span>${label}</span><input type="${type || "text"}" ${type === "number" ? 'step="0.01"' : ""} data-f="${k}" value="${esc(r[k] ?? "")}" ${extra || ""}></label>`;
    const sel = (k, label, opts) => `<label class="fld"><span>${label}</span><select data-f="${k}">${Object.entries(opts).map(([v, l]) => `<option value="${v}" ${(r[k] || "") === v ? "selected" : ""}>${Array.isArray(l) ? l[0] : l}</option>`).join("")}</select></label>`;
    sh.innerHTML = `<div class="sheet-h"><div><h3>${isNew ? "Add a deposit" : esc(r.names || "Deposit")}</h3><div class="muted" style="font-size:12.5px;margin-top:3px">${p ? esc(p.name) : esc(r.place || "Not a console rental")}${md && md.paidC != null ? ` · MagicDoor: ${usd(md.paidC)} paid${md.names ? " by " + esc(md.names) : ""}${md.dueC ? `, ${usd(md.dueC)} still owed` : ""}` : ""}</div></div><button class="btn ghost sm" id="shClose" style="margin-left:auto">✕</button></div>
    <div class="sheet-b dp-sheet">
      <section class="dp-sec">
        <label class="fld"><span>Rental</span><select id="drP"><option value="">Not a console rental (or not a tenant's)</option>${P2.properties.filter(x => !x.deleted).sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric:true})).map(x => `<option value="${esc(x.id)}" ${x.id === pid ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
        ${!pid ? `<div class="f2">${f("place", "Rental or what it is")}${sel("kind", "Kind", {tenant:"A tenant's deposit", reserve:"Owner reserve", unidentified:"Not identified yet", other:"Other"})}</div>` : ""}
        <div class="f2">${f("names", "Tenants")}${f("received", "Received", "date")}</div>
        <div class="f2">${f("amount", "Deposit (incl. any pet fee)", "number")}${f("pet", "Of which pet fee (goes to the owner)", "number")}</div>
        <div class="f2">${sel("account", "Account it's in", ACCT)}${sel("stage", "Stage", STAGE)}</div>
        ${md && md.paidC != null && r.stage === "held" && Math.abs(md.paidC - C(r.amount)) > 100 ? `<p class="dp-warn">MagicDoor shows ${usd(md.paidC)} paid for this rental's current lease.</p>` : ""}
        ${r.stage === "held" && !isNew ? `<button class="btn sm" id="drMove" type="button">Start move-out</button>` : ""}${r.stage === "future" && !isNew ? `<button class="btn sm" id="drIn" type="button">Moved in — now held</button>` : ""}
      </section>
      ${r.stage === "moveout" || r.stage === "settled" ? `<section class="dp-sec ${s.k === "overdue" ? "bad" : ""}"><div class="dp-sh"><h4>Move-out</h4>${s.k === "overdue" ? `<span class="tag red">Return ${-s.left} day${s.left === -1 ? "" : "s"} overdue</span>` : s.k === "open" ? `<span class="tag ${s.left <= 10 ? "gold" : "grey"}">Return by ${esc(fdateS(s.due))} · ${s.left} day${s.left === 1 ? "" : "s"}</span>` : done ? `<span class="tag green">Settled${r.settledOn ? " " + esc(fdateS(r.settledOn)) : ""}</span>` : ""}</div>
        <div class="f2">${f("moveOut", "Moved out", "date")}${f("forwarding", "Forwarding address")}</div>
        <p class="help" style="margin-top:-4px">South Carolina: the deposit, less an itemized list of what was kept, goes back within ${dDays()} days of move-out. ${petC(r) ? `The ${usd(petC(r))} pet fee isn't refunded — it goes to the owner.` : ""}</p>
        <div class="dp-sub">Kept</div>
        <div class="dp-ded">${r.deductions.map((x, i) => `<div class="dp-dr" data-dd="${i}"><select data-k>${Object.entries(DED).map(([k, l]) => `<option value="${k}" ${k === x.kind ? "selected" : ""}>${l}</option>`).join("")}</select>
            <input type="text" data-l placeholder="What it was for" value="${esc(x.label || "")}"><input type="number" step="0.01" data-a placeholder="0.00" value="${x.amount ?? ""}"><a href="#" data-ddx="${i}" class="muted">✕</a>${x.src ? `<div class="dp-src">${esc(x.src)}</div>` : ""}</div>`).join("") || `<p class="muted" style="margin:0 0 6px">Nothing kept so far.</p>`}
          <div class="dp-add"><button class="btn sm ghost" id="drAddD" type="button">Add a deduction</button>
            ${findings.length ? `<button class="btn sm ghost" id="drInsp" type="button">Add ${findings.length} finding${findings.length === 1 ? "" : "s"} from the ${esc(fdateS(insp.date))} move-out inspection</button>` : ""}
            ${md && md.endedBal > 0 ? `<button class="btn sm ghost" id="drBal" type="button">Add ${usd(md.endedBal)} unpaid (MagicDoor)</button>` : ""}</div></div>
        <div class="dp-sub">Credit from PHD <span class="muted" style="font-weight:400">· paid from PM Operating, billed to the owner</span></div>
        <div class="f2"><label class="fld"><span>Amount</span><input type="number" step="0.01" id="drCrA" placeholder="0.00" value="${r.credit && r.credit.amount != null ? esc(r.credit.amount) : ""}" ${r.credit && r.credit.sent ? "disabled" : ""}></label>
          <label class="fld"><span>What it's for</span><input type="text" id="drCrW" placeholder="e.g. agreed credit for the move-out" value="${esc((r.credit || {}).why || "")}" ${r.credit && r.credit.sent ? "disabled" : ""}></label></div>
        ${creditC(r) ? `<p class="help" style="margin-top:-4px">${r.credit.billed ? `Billed to the owner on ${esc(monthLabel(r.credit.billed))} (a repair line, no admin fee).` : "Saving adds it to the owner's statement as a repair line (no admin fee), so PHD gets it back."}${r.credit.sent ? ` Sent ${esc(fdateS(r.credit.sent))}${r.credit.ref ? " · " + esc(r.credit.ref) : ""}.` : ""}</p>` : ""}
        <div class="dp-sum" ${creditC(r) ? 'style="grid-template-columns:repeat(4,1fr)"' : ""}><div><span>Deposit${petC(r) ? " less pet fee" : ""}</span><b class="num">${usd(C(r.amount) - petC(r))}</b></div><div><span>Kept</span><b class="num">−${usd(keptC(r))}</b></div>${creditC(r) ? `<div><span>Credit from PHD</span><b class="num">+${usd(creditC(r))}</b></div>` : ""}<div class="${owesC(r) ? "bad" : ""}"><span>${owesC(r) ? "Tenant still owes" : "Back to the tenant"}</span><b class="num">${usd(owesC(r) ? Math.max(0, owesC(r) - creditC(r)) : dueBackC(r) + creditC(r))}</b></div></div>
        <div class="dp-sub">Refund</div>
        <div class="f2"><label class="fld"><span>How</span><select data-rf="how"><option value="">—</option>${Object.entries(HOW).map(([k, l]) => `<option value="${k}" ${r.refund.how === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
          <label class="fld"><span>Date sent</span><input type="date" data-rf="date" value="${esc(r.refund.date || "")}"></label></div>
        <div class="f2"><label class="fld"><span>Amount sent (if not ${usd(dueBackC(r))})</span><input type="number" step="0.01" data-rf="amount" value="${r.refund.amount ?? ""}"></label>
          <label class="fld"><span>Check # / reference</span><input type="text" data-rf="ref" value="${esc(r.refund.ref || "")}"></label></div>
        <div class="f2">${f("noticeSent", "Itemized notice sent", "date")}${f("keptMoved", "Kept part moved to operating", "date")}</div>
        ${r.returnedNote ? `<p class="help">Earlier note: ${esc(r.returnedNote)}</p>` : ""}
        ${!isNew && !done ? `<div id="drNk" class="of-nk" style="margin:10px 0"></div>` : ""}
        <div class="dp-act"><button class="btn sm" id="drPdf" type="button">Itemized notice (PDF)</button>${done ? "" : `<button class="btn sm primary" id="drSettle" type="button">Mark settled</button>`}</div>
      </section>` : ""}
      <section class="dp-sec"><div class="f2">${sel("check", "Checked against the books", CHECK)}${petC(r) ? f("petPaid", "Pet fee paid to the owner", "date") : "<span></span>"}</div>
        <label class="fld"><span>Notes</span><textarea rows="3" data-f="notes">${esc(r.notes || "")}</textarea></label></section>
      ${(r.history || []).length ? `<details class="tk-h"><summary>History · ${r.history.length}</summary>${r.history.slice().reverse().map(h => `<div>${esc(fdateS(String(h.at).slice(0, 10)))} · ${esc(String(h.by).split("@")[0])} — ${esc(h.what)}</div>`).join("")}</details>` : ""}
    </div>
    <div class="sheet-f">${isNew ? "" : `<button class="btn ghost sm" id="drDel">Delete</button>`}<span style="flex:1"></span><button class="btn" id="drCancel">Cancel</button><button class="btn primary" id="drSave">${isNew ? "Add" : "Save"}</button></div>`;
    wire();
  };
  const wire = () => {
    const g = id => sh.querySelector(id);
    sh.querySelectorAll("input,select,textarea").forEach(el => el.addEventListener("input", () => { dirty = true; }));
    $("#shClose").onclick = $("#drCancel").onclick = () => { if(dirty && !confirm("Close without saving?")) return; closeSheet(); };
    g("#drP").onchange = () => { read(); dirty = true; draw(); };
    sh.querySelector('[data-f="stage"]').onchange = () => { read(); dirty = true; draw(); };
    if(g("#drMove")) g("#drMove").onclick = () => { read(); const w = prompt(`Move-out date for ${r.names || "the tenants"} (YYYY-MM-DD)`, today()); if(!w) return; if(!/^\d{4}-\d{2}-\d{2}$/.test(w)) return toast("Use YYYY-MM-DD");
      r.stage = "moveout"; r.moveOut = w; r._log = (r._log || []).concat([`Move-out started (${w})`]); dirty = true; draw(); };
    if(g("#drIn")) g("#drIn").onclick = () => { read(); r.stage = "held"; r._log = (r._log || []).concat(["Moved in"]); dirty = true; draw(); };
    [g("#drCrA")].filter(Boolean).forEach(el => el.addEventListener("change", () => { read(); dirty = true; draw(); }));
    if(g("#drNk")) dNkPanel(g("#drNk"), pid, r, () => dirty, () => { closeSheet(); dRecordSheet(pid, r.id); }, d => {
      // fill the deposit in from the SD notice (nothing saved until Save)
      read();
      const pp = pid ? pmProp(pid) : null, np = String(d.property || "").toLowerCase().replace(/[^a-z0-9]/g, ""), pn = pp ? String(pp.name).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
      if(pp && np && !np.startsWith(pn.slice(0, 8)) && !confirm(`The notice is for "${d.property}", but this deposit is ${pp.name}. Fill it in anyway?`)) return;
      if(d.names) r.names = d.names.replace(/,\s*/g, " / "); if(d.moveOut){ r.moveOut = d.moveOut; if(r.stage === "held") r.stage = "moveout"; } if(d.deposit != null) r.amount = d.deposit;
      r.credit = d.credit ? Object.assign({}, r.credit || {}, {amount:d.credit, why:(r.credit || {}).why || d.notes || "Credit from PHD"}) : r.credit;
      r.deductions = d.deductions.map(x => ({id:uid(), kind:/clean/i.test(x.label) ? "cleaning" : /rent/i.test(x.label) ? "rent" : /key|lock/i.test(x.label) ? "keys" : /pet/i.test(x.label) ? "pet" : /util|water|power|electric/i.test(x.label) ? "utilities" : /fee/i.test(x.label) ? "fees" : /damage|repair|paint|wall|carpet/i.test(x.label) ? "damage" : "other", label:x.label, amount:x.amount, src:"SD notice"}));
      r.forwarding = r.forwarding || "ACH";
      dirty = true; draw();
      const back = dueBackC(r) + creditC(r);
      toast(d.balance != null && Math.round(d.balance * 100) !== back ? `Filled in — but the notice says ${usd(Math.round(d.balance * 100))} to the tenants and this works out ${usd(back)}. Check it, then Save.` : "Filled in from the notice — check it, then Save", !(d.balance != null && Math.round(d.balance * 100) !== back));
    });
    if(g("#drAddD")) g("#drAddD").onclick = () => { read(); r.deductions.push({id:uid(), kind:"cleaning", label:"", amount:null}); dirty = true; draw(); };
    sh.querySelectorAll("[data-ddx]").forEach(a => a.onclick = e => { e.preventDefault(); read(); r.deductions.splice(+a.dataset.ddx, 1); dirty = true; draw(); });
    if(g("#drInsp")) g("#drInsp").onclick = () => { read(); const insp = Object.values(S.insp || {}).filter(x => x && x.pid === pid && x.kind === "move_out").sort((a, b) => String(b.date).localeCompare(a.date))[0];
      inFindings(insp).forEach(({r:room, it}) => { const key = insp.id + "|" + it.id; if(r.deductions.some(x => x.key === key)) return;
        r.deductions.push({id:uid(), key, kind:"damage", label:`${room.name} · ${it.name}${it.note ? " — " + it.note : ""}`, amount:null, src:`Move-out inspection ${fdateS(insp.date)}`}); });
      dirty = true; draw(); };
    if(g("#drBal")) g("#drBal").onclick = () => { read(); const md = mdDep(pid); r.deductions.push({id:uid(), kind:"rent", label:`Unpaid balance${md.endedNames ? " — " + md.endedNames : ""}`, amount:md.endedBal / 100, src:`MagicDoor ledger${md.endedEnd ? ", lease ended " + fdateS(md.endedEnd) : ""}`}); dirty = true; draw(); };
    if(g("#drPdf")) g("#drPdf").onclick = () => { read(); dNotice(pid ? pmProp(pid) : {name:r.place || "Rental", address:r.place}, r); };
    if(g("#drSettle")) g("#drSettle").onclick = () => { read();
      if(!r.moveOut) return toast("Add the move-out date first");
      if(r.deductions.some(x => !(C(x.amount) > 0))) return toast("Every deduction needs an amount (remove the empty ones)");
      const back = r.refund.amount != null && r.refund.amount !== "" ? C(r.refund.amount) : dueBackC(r);
      if(back > 0 && (!r.refund.how || !r.refund.date)) return toast("Say how and when the refund went back");
      if(creditC(r) && !r.credit.sent && !confirm(`The ${usd(creditC(r))} credit from PHD isn't recorded as sent. Settle anyway?`)) return;
      if(!confirm(`Mark settled?\n\nDeposit ${usd(C(r.amount))}${petC(r) ? ` (incl. ${usd(petC(r))} pet fee for the owner)` : ""} · kept ${usd(keptC(r))} · ${owesC(r) ? `tenant still owes ${usd(owesC(r))}` : `back to the tenant ${usd(back)}`}.\n\nThis records it; it doesn't send any money.`)) return;
      r.stage = "settled"; r.settledOn = r.refund.date || today(); r.settledBy = me();
      r.returnedNote = `${back ? `Returned ${usd(back)}` : "Nothing returned"}${keptC(r) ? `, kept ${usd(keptC(r))}` : ""}${r.refund.how ? ` · ${HOW[r.refund.how]}` : ""}${r.refund.ref ? " #" + r.refund.ref : ""} · ${fdateS(r.settledOn)}`;
      r._log = (r._log || []).concat([`Settled: ${r.returnedNote}`]); save(); };
    if(g("#drDel")) g("#drDel").onclick = () => { if(!confirm(`Delete this deposit record (${r.names || "no names"}, ${usd(C(r.amount))})? Its history goes with it.`)) return;
      saveRecs(docId, recs.filter(x => x.id !== r.id), `Deposit record deleted · ${(pmProp(docId) || {}).name || r.place || ""} · ${r.names || ""} ${usd(C(r.amount))}`); closeSheet(); };
    $("#drSave").onclick = () => { read(); save(); };
  };
  const save = () => {
    if(!pid && !r.place) return toast("Pick the rental, or say what this deposit is for");
    const target = pid || OTHER;
    const old = docId ? recsOf(docId).find(x => x.id === r.id) : null, ch = [];
    if(!old) ch.push(`Added: ${r.names || "—"} ${usd(C(r.amount))}`);
    else { [["names", "tenants"], ["amount", "deposit"], ["pet", "pet fee"], ["account", "account"], ["stage", "stage"], ["moveOut", "moved out"], ["check", "check"], ["keptMoved", "kept moved"], ["petPaid", "pet fee paid"]].forEach(([k, l]) => { if(String(old[k] ?? "") !== String(r[k] ?? "")) ch.push(`${l}: ${r[k] ?? "—"}`); });
      if(keptC(old) !== keptC(r)) ch.push(`kept ${usd(keptC(r))}`); if(JSON.stringify(old.refund || {}) !== JSON.stringify(r.refund || {})) ch.push("refund details"); }
    if(pid) { const msg = dBillCredit(pid, r); if(msg) ch.push(msg); }
    (r._log || []).forEach(x => hist(r, x)); delete r._log; if(ch.length) hist(r, ch.join(" · "));
    if(target !== OTHER) delete r.place;
    if(docId && docId !== target){ saveRecs(docId, recs.filter(x => x.id !== r.id)); recs = recsOf(target).slice(); }
    else if(!docId) recs = recsOf(target).slice();
    const i = recs.findIndex(x => x.id === r.id); if(i >= 0) recs[i] = r; else recs.push(r);
    saveRecs(target, recs, `Deposit ${old ? "updated" : "added"} · ${(pmProp(target) || {}).name || r.place || ""} · ${r.names || ""}${ch.length ? " — " + ch.join(" · ") : ""}`);
    dirty = false; closeSheet(); toast("Saved", true);
  };
  draw(); openPanel();
}
/* The credit is billed to the owner as a repair line on the rental's month (no admin fee): PHD pays it out of operating,
   and the month's repairs transfer brings it back. It goes on the current month, or the next one if that's paid out. */
function dBillCredit(pid, r){
  const amt = creditC(r), rows = pmState().rows, on = Object.values(rows).find(x => !x.deleted && x.propertyId === pid && (x.repairItems || []).some(i => i.depCredit === r.id));
  const it = on && on.repairItems.find(i => i.depCredit === r.id);
  if(it && (on.paidOut || on.locked)) return "";                                   // already on a paid statement: leave it
  if(!amt){ if(it){ on.repairItems = on.repairItems.filter(i => i !== it); if(r.credit) delete r.credit.billed; return "credit taken off the owner's statement"; } return ""; }
  const memo = `Credit to tenant at move-out${r.names ? " (" + r.names + ")" : ""}${r.credit.why ? " — " + r.credit.why : ""} · paid by PHD`;
  if(it){ if(Number(it.amount) === Number(r.credit.amount) && it.memo === memo) return ""; it.amount = Number(r.credit.amount); it.memo = memo; return `credit on the owner's statement now ${usd(amt)}`; }
  let m = todayISO().slice(0, 7); for(let i = 0; i < 3; i++){ const x = rows[pmKey(m, pid)]; if(!(x && (x.paidOut || x.locked))) break; m = PMCore.isoOf(PMCore.dayNum(m + "-28") + 7).slice(0, 7); }
  const row = pmEnsureRow(m, pid); row.repairItems = row.repairItems || [];
  row.repairItems.push({id:uid(), date:todayISO(), vendor:r.names || "Tenant", memo, amount:Number(r.credit.amount), feeMode:"none", depCredit:r.id, source:"Deposit credit"});
  r.credit.billed = m; return `credit ${usd(amt)} billed to the owner on ${monthLabel(m)}`;
}
/* Send the deposit (from the deposits account) and the credit (from operating) to the tenant in Nickel.
   The tenant's bank goes into Nickel by Nickel's own form (or by hand in Nickel) — never through the console. */
let DNK = {};
/* ---------- reading the office's SD paperwork (in the browser only) ----------
   · SC "Notice of Security Deposit Disbursement" → tenants, move-out, deposit, credit, deductions, balance
   · PHD "ACH/Direct Deposit Authorization Form" (one per tenant) → name, account holder, bank, checking/savings,
     routing and account number. The numbers are checked (routing check digit, account length), shown next to the
     form's own image to compare, sent once to Nickel, and never saved in the console. */
async function dPdfRead(file){
  const pdfjs = await import("./vendor/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "./vendor/pdf.worker.min.mjs";
  const doc = await pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise;
  const pages = [];
  for(let i = 1; i <= Math.min(doc.numPages, 4); i++){
    const pg = await doc.getPage(i), tc = await pg.getTextContent(), vp = pg.getViewport({scale:1});
    const items = tc.items.filter(t => String(t.str).trim()).map(t => ({str:String(t.str).replace(/\s+/g, " ").trim(), x:t.transform[4], y:t.transform[5], w:t.width || 0}));
    let annots = []; try{ annots = (await pg.getAnnotations()).map(a => ({type:a.fieldType, radio:!!a.radioButton, check:!!a.checkBox, name:a.fieldName || "", value:a.fieldValue, on:a.buttonValue != null ? a.buttonValue : a.exportValue, rect:a.rect, str:typeof a.fieldValue === "string" ? a.fieldValue : ""})); }catch(e){}
    // form fields filled in (text widgets) count as text too
    annots.filter(a => a.type === "Tx" && a.str && a.rect).forEach(a => items.push({str:String(a.str).replace(/\s+/g, " ").trim(), x:a.rect[0], y:a.rect[1] + 2, w:a.rect[2] - a.rect[0], field:true}));
    const sc = Math.min(2, 900 / vp.width), v2 = pg.getViewport({scale:sc}), cv = document.createElement("canvas"); cv.width = v2.width; cv.height = v2.height;
    await pg.render({canvasContext:cv.getContext("2d"), viewport:v2}).promise;
    const text0 = items.map(t => t.str).join(" ");
    // Authentisign stamps what was typed into the form as pictures, not text: read those pictures (ACH forms only)
    if(/Direct Deposit Authorization/i.test(text0)){
      const pics = await dPdfPics(pdfjs, pg);
      pics.filter(p => p.w >= 8 && p.w <= 25 && Math.abs(p.w - p.h) < 3).forEach(p => annots.push({radio:true, value:"on", on:"on", rect:[p.x, p.y, p.x + p.w, p.y + p.h], mark:true}));
      const fields = pics.filter(p => p.h >= 12 && p.h <= 28 && p.w >= 30 && p.w <= 260);
      for(const p of fields){
        const lab = items.filter(t => !t.ocr && Math.abs(t.y - p.y - 2) <= 8 && t.x < p.x).sort((a, b) => b.x - a.x)[0];
        const digits = !!lab && /Routing Number|Account Number/i.test(lab.str);
        const c = dPicCanvas(pg, p, cv, sc); if(!c) continue;
        let r = await dOcr(c, digits, "7");
        // a name that wrapped onto two lines reads better as a block
        if(!digits && r.conf < 75){ const r2 = await dOcr(c, false, "6"); if(r2.conf > r.conf) r = r2; }
        const str = (digits ? r.text.replace(/\D/g, "") : r.text.replace(/\s+/g, " ")).trim();
        if(str) items.push({str, x:p.x, y:p.y + 2, w:p.w, ocr:true, conf:r.conf, snip:c.toDataURL("image/png")});
      }
    }
    pages.push({items, annots, img:cv.toDataURL("image/jpeg", .85), text:items.slice().sort((a, b) => b.y - a.y || a.x - b.x).map(t => t.str).join(" ")});
  }
  return pages;
}
// where each picture sits on the page (PDF points, bottom-left origin)
async function dPdfPics(pdfjs, pg){
  const ol = await pg.getOperatorList(), O = pdfjs.OPS, out = [];
  const mul = (m, n) => [m[0]*n[0] + m[2]*n[1], m[1]*n[0] + m[3]*n[1], m[0]*n[2] + m[2]*n[3], m[1]*n[2] + m[3]*n[3], m[0]*n[4] + m[2]*n[5] + m[4], m[1]*n[4] + m[3]*n[5] + m[5]];
  let ctm = [1, 0, 0, 1, 0, 0]; const st = [];
  ol.fnArray.forEach((fn, i) => { const a = ol.argsArray[i];
    if(fn === O.save) st.push(ctm); else if(fn === O.restore) ctm = st.pop() || ctm; else if(fn === O.transform) ctm = mul(ctm, a);
    else if(fn === O.paintFormXObjectBegin){ st.push(ctm); if(a && a[0]) ctm = mul(ctm, a[0]); } else if(fn === O.paintFormXObjectEnd) ctm = st.pop() || ctm;
    else if(fn === O.paintImageXObject){ const xs = [ctm[4], ctm[4] + ctm[0] + ctm[2]], ys = [ctm[5], ctm[5] + ctm[1] + ctm[3]];
      out.push({id:a[0], x:Math.min(...xs), y:Math.min(...ys), w:Math.abs(ctm[0] + ctm[2]), h:Math.abs(ctm[1] + ctm[3])}); } });
  return out;
}
// the picture itself on white (falls back to cutting it out of the page render)
function dPicCanvas(pg, p, page, sc){
  const pad = 24; let o = null;
  try{ o = pg.objs.has(p.id) ? pg.objs.get(p.id) : null; }catch(e){ o = null; }
  const c = document.createElement("canvas"), x = c.getContext("2d");
  if(o && o.bitmap){ c.width = o.width + pad * 2; c.height = o.height + pad * 2; x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(o.bitmap, pad, pad); return c; }
  if(o && o.data && o.width && o.kind === 3){ const t = document.createElement("canvas"); t.width = o.width; t.height = o.height; t.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(o.data), o.width, o.height), 0, 0);
    c.width = o.width + pad * 2; c.height = o.height + pad * 2; x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(t, pad, pad); return c; }
  // cut out of the rendered page (top-left origin there)
  const H = page.height / sc, k = 3, sx = p.x * sc, sy = (H - p.y - p.h) * sc, sw = p.w * sc, sh = p.h * sc * .88;
  c.width = sw * k + pad * 2; c.height = sh * k + pad * 2; x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = "high";
  x.drawImage(page, sx, sy, sw, sh, pad, pad, sw * k, sh * k); return c;
}
// text recognition, done in this browser (nothing is uploaded anywhere)
let D_OCR = null;
async function dOcr(canvas, digits, psm){
  if(!D_OCR) D_OCR = (async () => {
    if(!window.Tesseract) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "./vendor/tesseract/tesseract.min.js"; s.onload = ok; s.onerror = () => no(new Error("Couldn't load the reader")); document.head.appendChild(s); });
    const base = new URL("./vendor/tesseract/", location.href).href;
    return window.Tesseract.createWorker("eng", 1, {workerPath:base + "worker.min.js", corePath:base, langPath:base.replace(/\/$/, ""), gzip:true, workerBlobURL:false, cacheMethod:"none"});
  })();
  const w = await D_OCR;
  await w.setParameters({tessedit_pageseg_mode:psm || "7", tessedit_char_whitelist:digits ? "0123456789" : ""});
  const r = await w.recognize(canvas);
  return {text:String(r.data.text || ""), conf:Math.round(r.data.confidence || 0)};
}
const dMoney = s => { const m = String(s || "").replace(/[$\s]/g, "").match(/^-?[\d,]*\d(\.\d{1,2})?$/); return m ? Number(String(s).replace(/[$,\s]/g, "")) : null; };
function dLabel(items, re){ const t = items.find(x => re.test(x.str)); return t ? Object.assign({}, t, {re}) : null; }
// what's written on a form line: text to the right of its label, on the label's line or just above it (where it's typed)
function dAfter(items, lab, opts){
  if(!lab) return "";
  const o = Object.assign({up:20, down:8, gap:-4, maxX:9999, not:null}, opts || {});
  // a label printed with its blank line ("Name: ______") ends where the label's words end
  const lm = lab.re && lab.str.match(lab.re), blank = lm && /^[\s:$]*_{3,}[\s_]*$/.test(lab.str.slice(lm[0].length));
  const right = (blank ? lab.x + lab.w * lm[0].length / lab.str.length : lab.x + lab.w) + o.gap;
  // text after the label in the same piece ("TOTAL DEDUCTIONS $ 300.00"), when the form keeps them together
  const m = lab.re ? lab.str.replace(lab.re, "").replace(/^[\s:$_]+/, "").trim() : "";
  const hits = items.filter(t => t !== lab && t.x >= right && t.x < o.maxX && t.y - lab.y <= o.up && lab.y - t.y <= o.down && !(o.not && o.not.test(t.str)) && !/^_+$/.test(t.str));
  const txt = hits.sort((a, b) => b.y - a.y || a.x - b.x).map(t => t.str.replace(/_+/g, " ").trim()).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  return (m && !/^_+$/.test(m) ? m.replace(/_+/g, " ").trim() + (txt ? " " + txt : "") : txt).trim();
}
const ABA = r => /^\d{9}$/.test(r) && r !== "000000000" && [3, 7, 1, 3, 7, 1, 3, 7, 1].reduce((a, w, i) => a + w * Number(r[i]), 0) % 10 === 0;
function dParseNotice(pg){
  const it = pg.items, L = re => dLabel(it, re), out = {kind:"notice", warn:[]};
  const lab = ["TO:", "FROM:", "PROPERTY:", "RENTAL DATES:", "VACANCY DATE:", "FORWARD ADDRESS:", "Notes:", "SECURITY DEPOSIT AMOUNT", "TOTAL DEDUCTIONS", "BALANCE TO TENANT", "Attached is check"].map(s => s.toLowerCase());
  const notLab = new RegExp("^(" + ["TO:", "FROM:", "PROPERTY:", "RENTAL DATES:", "VACANCY DATE:", "FORWARD ADDRESS:", "DATE:"].map(s => s.replace(/[:.]/g, "\\$&")).join("|") + ")", "i");
  out.names = dAfter(it, L(/^TO:/i), {not:notLab, up:8});
  out.property = dAfter(it, L(/^PROPERTY:/i), {not:notLab, up:8});
  const vac = dAfter(it, L(/^VACANCY DATE:/i), {not:notLab, up:8}), vd = new Date(vac + " 12:00");
  out.moveOut = isNaN(vd) ? "" : vd.toISOString().slice(0, 10);
  const amt = s => dMoney(String(s).replace(/^\$\s*/, "").split(/\s/)[0]);
  out.depositShown = amt(dAfter(it, L(/^SECURITY DEPOSIT AMOUNT/i), {up:8, down:6}).replace(/^\$\s*/, ""));
  out.totalDed = amt(dAfter(it, L(/^TOTAL DEDUCTIONS/i), {up:8, down:6}).replace(/^\$\s*/, ""));
  out.balance = amt(dAfter(it, L(/^BALANCE TO TENANT/i), {up:8, down:6}).replace(/^\$\s*/, ""));
  const notes = dAfter(it, L(/^Notes:/i), {up:8, down:4});
  const cr = notes.match(/\$\s*([\d,]+\.\d\d)\s*credit/i), base = notes.match(/added to\s*\$\s*([\d,]+\.\d\d)/i);
  out.credit = cr ? dMoney(cr[1]) : 0;
  out.deposit = base ? dMoney(base[1]) : out.depositShown != null ? out.depositShown - (out.credit || 0) : null;
  out.notes = notes.trim();
  // deductions: each amount between "LESS:" and "TOTAL DEDUCTIONS", with the words on its line
  const top = (L(/^LESS:/i) || {}).y, bot = (L(/^TOTAL DEDUCTIONS/i) || {}).y;
  out.deductions = [];
  if(top != null && bot != null) it.filter(t => t.y < top - 4 && t.y > bot + 6 && dMoney(t.str) != null && dMoney(t.str) > 0).forEach(m => {
    const words = it.filter(t => Math.abs(t.y - m.y) <= 6 && t.x > m.x + 10 && dMoney(t.str) == null && !/^\$$/.test(t.str)).sort((a, b) => a.x - b.x).map(t => t.str).join(" ").trim();
    out.deductions.push({amount:dMoney(m.str), label:words}); });
  const dedSum = out.deductions.reduce((a, x) => a + x.amount, 0);
  if(out.totalDed != null && Math.abs(dedSum - out.totalDed) > .005) out.warn.push(`The deductions read add up to ${usd(Math.round(dedSum * 100))}, the form says ${usd(Math.round(out.totalDed * 100))}`);
  if(out.balance != null && out.deposit != null && Math.abs(out.deposit + (out.credit || 0) - (out.totalDed ?? dedSum) - out.balance) > .005) out.warn.push(`Deposit + credit − deductions doesn't equal the form's balance (${usd(Math.round(out.balance * 100))})`);
  if(/\bcheck\s*#\s*\d/i.test(pg.text)) out.warn.push("The notice mentions a check number — deposits go back by bank transfer only");
  return out;
}
function dParseAch(pg){
  const it = pg.items, L = re => dLabel(it, re), out = {kind:"ach", warn:[]};
  const notLab = /^(Name:|Business Name|Name as it Appears|Bank Name|Checking Account|Savings Account|Routing Number|Account Number)/i;
  const nameLab = dLabel(it, /^Name:/i);
  out.name = dAfter(it, nameLab, {not:notLab, up:20, down:4});
  out.business = dAfter(it, L(/^Business Name/i), {not:notLab, up:20, down:6}).replace(/^N\/?A$/i, "");
  out.holder = dAfter(it, L(/^Name as it Appears on (the )?Bank Account/i), {not:notLab, up:20, down:6});
  out.bank = dAfter(it, L(/^Bank Name/i), {not:notLab, up:20, down:4});
  const digitsNear = re => { const lab = L(re); if(!lab) return ""; const v = dAfter(it, lab, {not:notLab, up:20, down:4}); return v.replace(/\D/g, ""); };
  out.routing = digitsNear(/^Routing Number/i); out.account = digitsNear(/^Account Number/i);
  // fallback: the one 9-digit number in the form that passes the routing check
  if(!ABA(out.routing)){ const c = [...new Set((pg.text.match(/\b\d{9}\b/g) || []))].filter(ABA); if(c.length === 1) out.routing = c[0]; }
  // checking or savings: the ticked radio on the "Checking Account: Yes" or "Savings Account: Yes" line
  out.type = "";
  const ck = L(/^Checking Account/i), sv = L(/^Savings Account/i), on = pg.annots.filter(a => (a.radio || a.check) && a.rect && a.value != null && a.value !== "Off" && a.value !== false && (a.on == null || String(a.value) === String(a.on)));
  // each word on a line with its rough position (a line can come out as one piece of text)
  const words = row => it.filter(t => Math.abs(t.y - row.y) <= 8).flatMap(t => { const out2 = [], re = /[A-Za-z]+/g; let mm; while((mm = re.exec(t.str))) out2.push({w:mm[0], x:t.x + t.w * (mm.index + mm[0].length) / Math.max(1, t.str.length)}); return out2; });
  const yesOn = row => row && on.some(a => { const cy = (a.rect[1] + a.rect[3]) / 2, cx = (a.rect[0] + a.rect[2]) / 2; if(Math.abs(cy - row.y - 4) > 14) return false;
    const left = words(row).filter(w => /^(Yes|No|Business|Personal)$/i.test(w.w) && w.x <= cx + 2).sort((p, q) => q.x - p.x)[0];
    return left && /^Yes$/i.test(left.w); });
  const c1 = yesOn(ck), s1 = yesOn(sv);
  if(c1 && !s1) out.type = "checking"; else if(s1 && !c1) out.type = "savings";
  // values read off pictures: keep each picture beside its field so every digit can be checked
  const pic = re => { const lab = L(re); return lab ? it.find(t => t.ocr && Math.abs(t.y - lab.y) <= 8 && t.x > lab.x) : null; };
  out.snips = {}; out.ocr = false;
  [["name", /^Name:/i], ["business", /^Business Name/i], ["holder", /^Name as it Appears/i], ["bank", /^Bank Name/i], ["routing", /^Routing Number/i], ["account", /^Account Number/i]].forEach(([k, re]) => { const p = pic(re); if(p){ out.snips[k] = p.snip; out.ocr = true; if((k === "routing" || k === "account") && p.conf < 85) out.warn.push(`The ${k} number was hard to read — check every digit`);
    if(k !== "routing" && k !== "account" && p.conf < 75) out.warn.push(`The ${{name:"name", business:"business name", holder:"name on the bank account", bank:"bank name"}[k]} was hard to read — type it from the picture`); } });
  if(!out.type) out.warn.push("Couldn't tell checking or savings from the form — pick it");
  if(!ABA(out.routing)) out.warn.push("No valid routing number found — type it from the form");
  if(!/^\d{4,17}$/.test(out.account)) out.warn.push("No account number found — type it from the form");
  return out;
}
async function dReadFiles(files){
  const out = [];
  for(const f of files){
    if(!/pdf$/i.test(f.type) && !/\.pdf$/i.test(f.name)){ out.push({kind:"skip", file:f.name, why:"Only the PDFs can be read — download them from Authentisign"}); continue; }
    let pages; try{ pages = await dPdfRead(f); }catch(e){ out.push({kind:"skip", file:f.name, why:"Couldn't open this PDF"}); continue; }
    pages.forEach(pg => {
      const t = pg.text;
      if(/SECURITY DEPOSIT DISBURSEMENT/i.test(t)) out.push(Object.assign(dParseNotice(pg), {file:f.name, img:pg.img}));
      else if(/Direct Deposit Authorization|ACH\s*\/\s*Direct Deposit/i.test(t)) out.push(Object.assign(dParseAch(pg), {file:f.name, img:pg.img}));
    });
    if(!pages.some(pg => /SECURITY DEPOSIT DISBURSEMENT|Direct Deposit Authorization/i.test(pg.text))) out.push({kind:"skip", file:f.name, why:"Not an SD notice or an ACH form"});
  }
  return out;
}
/* Send the deposit (from the deposits account) and the credit (from operating) to the tenants in Nickel.
   Bank transfer only — a payee whose Nickel payout is a paper check can't be picked. */
async function dNkPanel(box, pid, r, isDirty, reopen, applyNotice){
  const backC0 = dueBackC(r), crC0 = creditC(r), tot = backC0 + crC0, ns = r.nkSend;
  if(ns && ns.sent){ box.innerHTML = `<div class="of-nk-h"><b>Sent in Nickel</b><span class="muted">${esc(fdateS(String(ns.at).slice(0, 10)))}</span></div>${(ns.parts || []).map(x => `<div class="muted" style="font-size:12.5px">${esc(x.payee || ns.payee)} · ${x.kind === "deposit" ? "deposit" : "credit"} ${usd(x.amountC)} → ${esc(x.to || "bank")} · ${esc(x.ref)} · from ${esc(x.from)}</div>`).join("")}`; return; }
  if(typeof nickelOn !== "function" || !(nickelOn() || (typeof payOnline === "function" && payOnline()))){ box.innerHTML = `<p class="help" style="margin:0">Nickel isn't connected here — send it yourself, then fill in How and Date sent.</p>`; return; }
  box.innerHTML = `<p class="muted" style="margin:0">Loading Nickel…</p>`;
  let plan = null; try{ if(!nickelOn()) await payStatus(); plan = await payCall("nk.payoutPlan", {ownerIds:[]}, {noSave:true}); }catch(e){ box.innerHTML = `<p class="help" style="margin:0">Couldn't reach Nickel: ${esc(e.message || e)}</p>`; return; }
  const st = DNK[r.id] = DNK[r.id] || {payees:[], docs:[]};
  // what's kept can come off the credit instead: the whole deposit goes back from the deposits account, operating pays the credit less what's kept
  const kC = keptC(r), canNet = kC > 0 && crC0 >= kC; if(st.net == null) st.net = canNet;
  let backC = backC0, crC = crC0; const setNet = () => { const n = st.net && canNet; backC = n ? backC0 + kC : backC0; crC = n ? crC0 - kC : crC0; }; setNet();
  const achOf = v => ((v && v.payout) || []).filter(m => String(m.type || "").toUpperCase() === "ACH" || /^Bank/.test(m.label));
  const depOpts = plan.payFrom.filter(m => /deposit/i.test(m.label)), crOpts = plan.payFrom.filter(m => !/deposit|rental income/i.test(m.label));
  if(!st.depFrom) st.depFrom = (depOpts.find(m => /8191/.test(m.label)) || depOpts[0] || {}).id || "";
  if(!st.crFrom) st.crFrom = (crOpts.find(m => /pm operating/i.test(m.label) && /nickel/i.test(m.label)) || crOpts.find(m => /pm operating/i.test(m.label)) || crOpts[0] || {}).id || "";
  const even = () => { const n = st.payees.length || 1, each = Math.floor(tot / n); st.payees.forEach((p, i) => { p.amtC = each + (i === 0 ? tot - each * n : 0); }); };
  // the tenants already in Nickel with a bank account, matched by the names on the deposit
  if(!st.payees.length && !st.autoDone){ st.autoDone = true;
    const norm = s => String(s || "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
    const who = String(r.names || "").split(/\s*(?:\/|,|&|\band\b)\s*/i).map(norm).filter(s => s.split(" ").length >= 2);
    who.forEach(n => { const hits = ofNkVendors().filter(v => norm(v.name) === n && achOf(v).length);
      if(hits.length === 1 && !st.payees.some(p => p.vid === hits[0].id)) st.payees.push({vid:hits[0].id, pmid:achOf(hits[0])[0].id, amtC:0}); });
    if(st.payees.length) even();
  }
  if(!st.payees.length){ st.payees.push({vid:"", pmid:"", amtC:tot}); }
  // the amounts follow the deposit until someone changes the split by hand
  if(!st.splitTouched || st.payees.reduce((a, p) => a + (p.amtC || 0), 0) !== tot && st.lastTot !== tot) even();
  st.lastTot = tot;
  const draw = () => {
    const sum = st.payees.reduce((a, p) => a + (p.amtC || 0), 0);
    const okRows = st.payees.every(p => { const v = ofNkVendors().find(x => x.id === p.vid); return v && achOf(v).some(m => m.id === p.pmid) && p.amtC > 0; });
    const ready = tot > 0 && okRows && sum === tot && (!backC || st.depFrom) && (!crC || st.crFrom) && new Set(st.payees.map(p => p.vid)).size === st.payees.length;
    const opt = (list, cur) => list.map(m => `<option value="${esc(m.id)}" ${m.id === cur ? "selected" : ""}>${esc(m.label)}</option>`).join("");
    box.innerHTML = `<div class="of-nk-h"><b>Send in Nickel</b><span class="muted">bank transfer only${tot ? ` · ${backC ? `deposit ${usd(backC)} from the deposits account` : ""}${backC && crC ? " + " : ""}${crC ? `credit ${usd(crC)} from operating` : ""}` : ""}</span></div>
      <div class="dn-drop" id="dnDrop" tabindex="0"><b>Drop the SD notice and the tenants' ACH forms here</b><span class="muted">PDFs from Authentisign · or <a href="#" id="dnPick">choose files</a></span><input type="file" id="dnFile" accept="application/pdf,.pdf" multiple hidden></div>
      <div id="dnDocs">${st.docs.map((d, i) => dDocCard(d, i)).join("")}</div>
      ${tot > 0 ? `<div class="dp-sub" style="margin-top:10px">Who gets it</div>
      ${st.payees.map((p, i) => { const v = ofNkVendors().find(x => x.id === p.vid), banks = achOf(v), checkOnly = v && !banks.length && (v.payout || []).length;
        return `<div class="dn-pay"><select data-pv="${i}"><option value="">Pick the tenant in Nickel…</option>${ofNkVendors().slice().sort((a, b) => String(a.name).localeCompare(b.name)).map(x => `<option value="${esc(x.id)}" ${x.id === p.vid ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
          ${v ? (banks.length ? `<select data-pm="${i}">${opt(banks, p.pmid)}</select>` : `<span class="dn-bad">${checkOnly ? "Only a paper check on file — add their bank from the ACH form" : "No bank account in Nickel — drop their ACH form above"}</span>`) : "<span></span>"}
          <input type="number" step="0.01" data-pa="${i}" value="${(p.amtC / 100).toFixed(2)}">${st.payees.length > 1 ? `<a href="#" data-px="${i}" class="muted">✕</a>` : "<span></span>"}</div>`; }).join("")}
      <div class="dn-tot ${sum === tot ? "" : "bad"}"><a href="#" id="dnAddP">+ another tenant</a>${st.payees.length > 1 ? ` · <a href="#" id="dnEven">split evenly</a>` : ""}<span style="flex:1"></span>${usd(sum)} of ${usd(tot)}${sum === tot ? "" : ` — ${sum > tot ? "over" : "short"} by ${usd(Math.abs(tot - sum))}`}</div>
      <div class="f2">${backC ? `<label class="fld"><span>Deposit from</span><select id="dnDF">${opt(depOpts, st.depFrom) || `<option value="">No deposits account in Nickel</option>`}</select></label>` : "<span></span>"}
        ${crC ? `<label class="fld"><span>Credit from</span><select id="dnCF">${opt(crOpts, st.crFrom)}</select></label>` : "<span></span>"}</div>
      ${canNet ? `<label class="switchbox" style="margin:4px 0 8px"><input type="checkbox" id="dnNet" ${st.net ? "checked" : ""}> Take the ${usd(kC)} kept off the credit — the full ${usd(backC0 + kC)} deposit goes back from the deposits account and operating pays ${usd(crC0 - kC)}</label>` : ""}
      ${st.payees.length && tot > 0 ? `<p class="help" style="margin:0 0 6px">${st.payees.map(p => { const a = dnAlloc(st.payees, backC, tot).find(x => x.p === p) || {d:0, c:0}; const v = ofNkVendors().find(x => x.id === p.vid); return `${esc(v ? v.name : "Tenant")}: ${a.d ? usd(a.d) + " deposit" : ""}${a.d && a.c ? " + " : ""}${a.c ? usd(a.c) + " credit" : ""}`; }).join(" · ")}</p>` : ""}
      <label class="fld" style="max-width:240px"><span>Arrive on <span class="muted" style="font-weight:400">· optional</span></span><input type="date" id="dnW" value="${esc(st.when || "")}" min="${todayISO()}"></label>
      ${ns && !ns.sent ? `<p style="color:var(--red);font-size:12.5px;margin:4px 0">Last try: ${esc((ns.parts || []).filter(x => !x.sent).map(x => `${x.payee || ""} ${x.kind}: ${x.err}`).join(" · "))}</p>` : ""}
      ${plan.canPay ? `<button class="btn primary sm" id="dnGo" type="button" ${ready ? "" : "disabled"}>Send ${usd(tot)} by bank transfer</button>` : `<p class="help">You're not on the payments list — ${esc((plan.payers || []).join(", ") || "someone who is")} can send it.</p>`}
      <p class="help" style="margin-top:6px">Nickel shows its own confirmation first. When it's on its way the refund is recorded on this deposit — then send the notice and Mark settled.</p>` : `<p class="help">Nothing to send back yet — drop the SD notice, or fill in the deposit above.</p>`}`;
    wireP();
  };
  const g = id => box.querySelector(id);
  const wireP = () => {
    const drop = g("#dnDrop"), fi = g("#dnFile");
    g("#dnPick").onclick = e => { e.preventDefault(); fi.click(); };
    fi.onchange = () => take([...fi.files]);
    drop.ondragover = e => { e.preventDefault(); drop.classList.add("on"); }; drop.ondragleave = () => drop.classList.remove("on");
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove("on"); take([...(e.dataTransfer.files || [])]); };
    box.querySelectorAll("[data-pv]").forEach(s => s.onchange = () => { const p = st.payees[+s.dataset.pv], v = ofNkVendors().find(x => x.id === s.value); p.vid = s.value; p.pmid = (achOf(v)[0] || {}).id || ""; draw(); });
    box.querySelectorAll("[data-pm]").forEach(s => s.onchange = () => { st.payees[+s.dataset.pm].pmid = s.value; });
    box.querySelectorAll("[data-pa]").forEach(s => s.onchange = () => { st.payees[+s.dataset.pa].amtC = Math.round(Number(s.value || 0) * 100); st.splitTouched = true; draw(); });
    box.querySelectorAll("[data-px]").forEach(a => a.onclick = e => { e.preventDefault(); st.payees.splice(+a.dataset.px, 1); even(); draw(); });
    if(g("#dnAddP")) g("#dnAddP").onclick = e => { e.preventDefault(); st.payees.push({vid:"", pmid:"", amtC:0}); even(); draw(); };
    if(g("#dnEven")) g("#dnEven").onclick = e => { e.preventDefault(); even(); draw(); };
    if(g("#dnDF")) g("#dnDF").onchange = e => { st.depFrom = e.target.value; };
    if(g("#dnCF")) g("#dnCF").onchange = e => { st.crFrom = e.target.value; };
    if(g("#dnNet")) g("#dnNet").onchange = e => { st.net = e.target.checked; setNet(); draw(); };
    if(g("#dnW")) g("#dnW").onchange = e => { st.when = e.target.value; };
    wireDocs();
    const go = g("#dnGo"); if(go) go.onclick = send;
  };
  const take = async files => {
    if(!files.length) return;
    g("#dnDocs").innerHTML = `<p class="muted">Reading ${files.length} file${files.length === 1 ? "" : "s"}…</p>`;
    let got; try{ got = await dReadFiles(files); }catch(e){ toast("Couldn't read those files"); got = []; }
    got.forEach(d => { if(d.kind === "ach") d.email = ""; st.docs.push(d); });
    draw();
    // a dropped SD notice fills the deposit in straight away (still nothing saved until Save)
    const nt = got.find(d => d.kind === "notice"); if(nt){ nt.applied = true; applyNotice(nt); }
  };
  // one card per document read: what was found, next to the form itself
  const wireDocs = () => {
    box.querySelectorAll("[data-dimg]").forEach(a => a.onclick = e => { e.preventDefault(); const d = st.docs[+a.dataset.dimg]; const w = window.open("", "_blank"); if(w){ w.document.write(`<title>${esc(d.file)}</title><img src="${d.img}" style="max-width:100%">`); w.document.close(); } });
    box.querySelectorAll("[data-dx]").forEach(a => a.onclick = e => { e.preventDefault(); st.docs.splice(+a.dataset.dx, 1); draw(); });
    box.querySelectorAll("[data-napply]").forEach(b => b.onclick = () => { const d = st.docs[+b.dataset.napply]; d.applied = true; applyNotice(d); });
    box.querySelectorAll("[data-af]").forEach(el => el.oninput = el.onchange = () => { const d = st.docs[+el.dataset.ai]; d[el.dataset.af] = el.type === "checkbox" ? el.checked : el.value; if(["routing", "account"].includes(el.dataset.af)) d[el.dataset.af] = el.value.replace(/\D/g, "");
      const card = el.closest(".dn-doc"), ok = card && card.querySelector("[data-aadd]"); if(ok) ok.disabled = !achReady(d);
      const rv = card && card.querySelector(".dn-rv"); if(rv) rv.innerHTML = achChecks(d); });
    box.querySelectorAll("[data-aadd]").forEach(b => b.onclick = async () => { const i = +b.dataset.aadd, d = st.docs[i];
      if(!achReady(d)) return toast("Check every field against the form first");
      if(!confirm(`Add to Nickel?\n\n${d.name}\nAccount holder: ${d.holder || d.name}\n${d.bank || "Bank"} · ${d.type} · routing ${d.routing} · account ending ${d.account.slice(-4)}`)) return;
      b.disabled = true; b.textContent = "Adding…";
      let res; try{ res = await nkRun("payee.ach", {name:d.name.trim(), holder:(d.holder || "").trim(), email:(d.email || "").trim(), routing:d.routing, account:d.account, accountType:d.type}, "Tenant bank"); }
      catch(e){ toast(String(e.message || e)); b.disabled = false; b.textContent = "Add to Nickel"; return; }
      if(!res || !res.ok){ b.disabled = false; b.textContent = "Add to Nickel"; return; }
      // the numbers are dropped from the page now that Nickel has them
      d.account = ""; d.routing = ""; d.added = {id:res.nickelId, pmid:res.payoutMethodId, label:res.label};
      S.nk = S.nk || {}; S.nk.nickelVendors = (S.nk.nickelVendors || []).filter(x => x.id !== res.nickelId).concat([res.vendor]);
      const blank = st.payees.find(p => !p.vid); if(blank){ blank.vid = res.nickelId; blank.pmid = res.payoutMethodId; } else if(!st.payees.some(p => p.vid === res.nickelId)) st.payees.push({vid:res.nickelId, pmid:res.payoutMethodId, amtC:0});
      if(!st.splitTouched) even();
      toast(`${d.name} is in Nickel with ${res.label}`, true); draw(); });
  };
  const send = async () => {
    if(isDirty()) return toast("Save the deposit first, then send");
    const lab = id => (plan.payFrom.find(m => m.id === id) || {}).label || "";
    const payees = dnAlloc(st.payees, backC, tot).map(a => ({nickelVendorId:a.p.vid, payoutMethodId:a.p.pmid, depC:a.d, creditC:a.c}));
    const nm = id => (ofNkVendors().find(x => x.id === id) || {}).name || "";
    const bk = p => ((ofNkVendors().find(x => x.id === p.nickelVendorId) || {}).payout || []).find(m => m.id === p.payoutMethodId) || {};
    if(!confirm(`Send ${usd(tot)} by bank transfer${st.when ? ", arriving " + fdateS(st.when) : ""}?\n\n${payees.map(p => `${nm(p.nickelVendorId)} → ${bk(p).label || "bank"}: ${usd(p.depC + p.creditC)}${p.depC ? `\n   deposit ${usd(p.depC)} from ${lab(st.depFrom)}` : ""}${p.creditC ? `\n   credit ${usd(p.creditC)} from ${lab(st.crFrom)}` : ""}`).join("\n")}`)) return;
    const go = g("#dnGo"); go.disabled = true; go.textContent = "Sending…";
    let res; try{ res = await nkRun("deposit.send", {pid, rid:r.id, depC:backC, creditC:crC, net:!!(st.net && canNet), payees, depFrom:st.depFrom, creditFrom:st.crFrom, arrivalDate:st.when || ""}, "Deposit refund"); }
    catch(e){ toast(String(e.message || e)); go.disabled = false; go.textContent = `Send ${usd(tot)} by bank transfer`; return; }
    if(!res || !res.ok){ go.disabled = false; go.textContent = `Send ${usd(tot)} by bank transfer`; return; }
    const why = (res.results || []).filter(x => !x.ok).map(x => `${x.payee} ${x.kind}: ${x.why}`).join(" · ");
    toast(res.already ? "Already sent" : res.failed ? `${res.sent} sent, ${res.failed} not — ${why}` : "Sent — the refund is recorded on the deposit", !res.failed);
    delete DNK[r.id]; await cloudFetchDoc("pm_deposit", pid).catch(() => {}); reopen();
  };
  draw();
}
// each tenant's share of the deposit and of the credit, in proportion to what they get (the last one takes the rounding)
function dnAlloc(payees, depC, tot){
  let left = depC; const out = payees.map((p, i) => { const d = i === payees.length - 1 ? left : Math.min(left, Math.round(depC * (p.amtC || 0) / (tot || 1))); left -= d; return {p, d, c:(p.amtC || 0) - d}; });
  if(out.some(a => a.c < 0 || a.d < 0)){ left = depC; return payees.map(p => { const d = Math.min(left, p.amtC || 0); left -= d; return {p, d, c:(p.amtC || 0) - d}; }); }
  return out;
}
const achReady = d => !d.added && d.name && d.name.trim().length > 1 && ABA(d.routing || "") && /^\d{4,17}$/.test(d.account || "") && d.account !== d.routing && (d.type === "checking" || d.type === "savings") && d.checked;
const achChecks = d => [
  ABA(d.routing || "") ? `<span class="tag green">Routing number checks out</span>` : `<span class="tag red">Routing number isn't valid</span>`,
  /^\d{4,17}$/.test(d.account || "") ? `<span class="tag green">Account ${String(d.account).length} digits</span>` : `<span class="tag red">Account number missing</span>`,
  d.type ? "" : `<span class="tag gold">Pick checking or savings</span>`].join(" ");
function dDocCard(d, i){
  const img = d.img ? `<a href="#" data-dimg="${i}" title="Open the form"><img src="${d.img}" alt="" class="dn-img"></a>` : "";
  const x = `<a href="#" data-dx="${i}" class="muted" style="margin-left:auto">✕</a>`;
  if(d.kind === "skip") return `<div class="dn-doc"><div class="dn-dh"><b>${esc(d.file)}</b>${x}</div><p class="help" style="margin:0">${esc(d.why)}</p></div>`;
  if(d.kind === "notice") return `<div class="dn-doc">${img}<div class="dn-body"><div class="dn-dh"><b>SD notice</b><span class="muted">${esc(d.file)}</span>${x}</div>
    <div class="dn-kv"><span>Tenants</span><b>${esc(d.names || "—")}</b><span>Property</span><b>${esc(d.property || "—")}</b><span>Moved out</span><b>${d.moveOut ? esc(fdateS(d.moveOut)) : "—"}</b>
      <span>Deposit</span><b>${d.deposit != null ? usd(Math.round(d.deposit * 100)) : "—"}</b>${d.credit ? `<span>Credit</span><b>${usd(Math.round(d.credit * 100))}</b>` : ""}
      <span>Kept</span><b>${d.deductions.length ? d.deductions.map(x => `${esc(x.label || "Deduction")} ${usd(Math.round(x.amount * 100))}`).join(", ") : "nothing"}</b><span>To the tenants</span><b>${d.balance != null ? usd(Math.round(d.balance * 100)) : "—"}</b></div>
    ${d.warn.map(w => `<p class="dn-bad">${esc(w)}</p>`).join("")}
    ${d.applied ? `<p class="help" style="margin:0 0 6px">Filled in above from this notice — check it, then Save.</p>` : ""}<button class="btn sm" data-napply="${i}" type="button">${d.applied ? "Fill in again" : "Fill in this deposit from the notice"}</button></div></div>`;
  if(d.added) return `<div class="dn-doc">${img}<div class="dn-body"><div class="dn-dh"><b>${esc(d.name)}</b><span class="tag green">In Nickel · ${esc(d.added.label)}</span>${x}</div><p class="help" style="margin:0">The bank numbers were sent to Nickel and aren't kept here.</p></div></div>`;
  const sn = d.snips || {}, f = (k, label, extra) => `<label class="fld"><span>${label}</span>${sn[k] ? `<img src="${sn[k]}" alt="" class="dn-snip">` : ""}<input data-ai="${i}" data-af="${k}" value="${esc(d[k] || "")}" ${extra || ""}></label>`;
  return `<div class="dn-doc">${img}<div class="dn-body"><div class="dn-dh"><b>ACH form</b><span class="muted">${esc(d.file)}</span>${x}</div>
    <div class="f2">${f("name", "Payee name in Nickel")}${f("holder", "Name on the bank account")}</div>
    <div class="f2">${f("bank", "Bank")}<label class="fld"><span>Account type</span><select data-ai="${i}" data-af="type"><option value="">Pick…</option><option value="checking" ${d.type === "checking" ? "selected" : ""}>Checking</option><option value="savings" ${d.type === "savings" ? "selected" : ""}>Savings</option></select></label></div>
    <div class="f2">${f("routing", "Routing number", 'inputmode="numeric" autocomplete="off" spellcheck="false"')}${f("account", "Account number", 'inputmode="numeric" autocomplete="off" spellcheck="false"')}</div>
    ${f("email", "Their email (optional — Nickel emails a payment receipt)", 'type="email"')}
    ${d.ocr ? `<p class="help" style="margin:2px 0 6px">Read from the form's typed-in pictures (shown above each box). Check every digit against the picture.</p>` : ""}
    <div class="dn-rv">${achChecks(d)}</div>
    ${d.warn.map(w => `<p class="dn-bad">${esc(w)}</p>`).join("")}
    <label class="switchbox" style="margin:6px 0"><input type="checkbox" data-ai="${i}" data-af="checked" ${d.checked ? "checked" : ""}> I compared every number above with the form (click the picture to open it)</label>
    <button class="btn sm primary" data-aadd="${i}" type="button" ${achReady(d) ? "" : "disabled"}>Add to Nickel</button></div></div>`;
}
// a rental's deposits (the alerts and the rental page open this)
function dPropSheet(pid){
  const p = pmProp(pid); if(!p) return;
  const R = recsOf(pid), md = mdDep(pid), sh = $("#sheet");
  sh.innerHTML = `<div class="sheet-h"><div><h3>Deposits · ${esc(p.name)}</h3><div class="muted" style="font-size:12.5px;margin-top:3px">${md && md.paidC != null ? `MagicDoor: ${usd(md.paidC)} paid${md.names ? " by " + esc(md.names) : ""}` : "Not linked to a MagicDoor lease"}</div></div><button class="btn ghost sm" id="shClose" style="margin-left:auto">✕</button></div>
    <div class="sheet-b">${R.length ? R.slice().sort((a, b) => ["future", "held", "moveout", "settled"].indexOf(a.stage) - ["future", "held", "moveout", "settled"].indexOf(b.stage)).map(r => { const s = rState(r);
      return `<div class="dp-pr" data-r="${esc(r.id)}"><div><b>${esc(r.names || "—")}</b><div class="item-s">${esc(STAGE[r.stage] || r.stage)}${r.received ? " · received " + esc(fdateS(r.received)) : ""}${s.due ? ` · return by ${esc(fdateS(s.due))}` : ""}${r.account ? " · " + esc(ACCT[r.account]) : ""}</div></div><div class="r num"><b>${usd(heldC(r))}</b><div class="item-s">of ${usd(C(r.amount))}</div></div></div>`; }).join("")
      : `<p class="muted">No deposits recorded for this rental.</p>`}</div>
    <div class="sheet-f"><span style="flex:1"></span><button class="btn" id="dpsClose">Close</button><button class="btn primary" id="dpsAdd">Add a deposit</button></div>`;
  $("#shClose").onclick = $("#dpsClose").onclick = () => closeSheet();
  $("#dpsAdd").onclick = () => dRecordSheet(null, null, {pid, names:md && md.names || "", amount:md && md.paidC ? md.paidC / 100 : null});
  sh.querySelectorAll("[data-r]").forEach(el => el.onclick = () => dRecordSheet(pid, el.dataset.r));
  openPanel();
}

/* the itemized statement South Carolina asks for */
function dNotice(p, r){
  const o = p && p.ownerId ? ownerById(p.ownerId) : null, due = r.moveOut ? plusDays(r.moveOut, dDays()) : "", back = r.refund && r.refund.amount != null && r.refund.amount !== "" ? C(r.refund.amount) : dueBackC(r);
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Security deposit — ${esc(p.name)}</title><style>
    body{font:12px/1.55 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1d2420;margin:0} h1{font-size:18px;margin:0 0 4px} .m{color:#5d6863}
    table{width:100%;border-collapse:collapse;margin-top:14px} td{padding:6px 4px;border-bottom:1px solid #e3e6e2} td.r{text-align:right;font-variant-numeric:tabular-nums} tr.t td{border-top:1.5px solid #1d2420;font-weight:700;border-bottom:none}
    .box{margin-top:16px;border:1px solid #e3e6e2;border-radius:6px;padding:10px 12px} .sig{margin-top:36px;width:45%;border-top:1px solid #1d2420;padding-top:4px;color:#5d6863}</style></head><body>
    <h1>Itemized statement of security deposit</h1><div class="m">PHD Properties · ${esc(fdateS(today()))}</div>
    <div class="box"><b>Tenant${/\/|,| and /.test(r.names || "") ? "s" : ""}:</b> ${esc(r.names || "")}<br><b>Rental:</b> ${esc(p.address || p.name)}<br><b>Moved out:</b> ${r.moveOut ? esc(fdateS(r.moveOut)) : "—"}${r.forwarding ? `<br><b>Forwarding address:</b> ${esc(r.forwarding)}` : ""}${o ? `<br><b>Owner:</b> ${esc(ownerLabel(o))}` : ""}</div>
    <table><tr><td>Security deposit held</td><td class="r">${usd(C(r.amount) - petC(r))}</td></tr>
      ${(r.deductions || []).map(x => `<tr><td>Less: ${esc(DED[x.kind] || "Other")}${x.label ? " — " + esc(x.label) : ""}</td><td class="r">−${usd(C(x.amount))}</td></tr>`).join("")}
      ${creditC(r) ? `<tr><td>Plus: credit from PHD Properties${r.credit.why ? " — " + esc(r.credit.why) : ""}</td><td class="r">+${usd(creditC(r))}</td></tr>` : ""}
      <tr class="t"><td>${owesC(r) && owesC(r) > creditC(r) ? "Balance the tenant still owes" : "Amount paid to the tenant"}</td><td class="r">${usd(owesC(r) ? Math.max(0, owesC(r) - creditC(r)) : back + creditC(r))}</td></tr></table>
    ${petC(r) ? `<p class="m" style="margin-top:8px">A non-refundable pet fee of ${usd(petC(r))} was paid with the deposit and isn't included above.</p>` : ""}
    ${!owesC(r) && back ? `<p style="margin-top:14px">${r.refund && r.refund.how ? `Returned by ${esc(HOW[r.refund.how] || r.refund.how)}${r.refund.ref ? `, reference ${esc(r.refund.ref)}` : ""}${r.refund.date ? `, on ${esc(fdateS(r.refund.date))}` : ""}.` : "The amount above will be returned to the tenant."}</p>` : ""}
    ${owesC(r) ? `<p style="margin-top:14px">The deductions are more than the deposit. Please pay the balance above to PHD Properties.</p>` : ""}
    <p class="m" style="margin-top:14px">Provided under South Carolina law (S.C. Code § 27-40-410), within ${dDays()} days of the end of the tenancy${due ? ` (by ${esc(fdateS(due))})` : ""}.</p>
    <div class="sig">PHD Properties, property manager</div></body></html>`;
  if(typeof downloadPdf === "function") downloadPdf(html, `Security deposit - ${p.name} - ${(r.names || "tenant").replace(/[\\/:*?"<>|]/g, "-")}.pdf`);
}
function dCsv(all){
  const out = [["Rental", "Tenants", "Received", "Deposit", "Pet fee", "Account", "Stage", "Moved out", "Return due", "Returned", "Kept", "Still held", "Refund date", "Kept moved to operating", "Pet fee paid to owner", "Check", "Needs a look", "Notes"]];
  all.forEach(({r, place, s, held, issues}) => out.push([place, r.names || "", r.received || "", (C(r.amount) / 100).toFixed(2), (petC(r) / 100).toFixed(2), ACCT[r.account || ""], STAGE[r.stage] || r.stage, r.moveOut || "", s.due || "",
    (returnedC(r) / 100).toFixed(2), (keptC(r) / 100).toFixed(2), (held / 100).toFixed(2), (r.refund || {}).date || "", r.keptMoved || (r.keptNa ? "n/a" : ""), r.petPaid || "", CHECK[r.check || ""][0], issues.join("; "), r.notes || ""]));
  download(`Security deposits ${today()}.csv`, toCSV(out));
}

/* ---------- import the workbook's Deposit Ledger tab (saved as CSV) ---------- */
const normA = s => String(s || "").toLowerCase().replace(/\b(unit|suite|apt|#)\b/g, " ").replace(/[^a-z0-9 ]/g, " ").replace(/\b(street|st|road|rd|drive|dr|avenue|ave|circle|cir|boulevard|blvd|lane|ln|way|court|ct)\b/g, " ").replace(/\s+/g, " ").trim();
function matchProp(place){
  const props = pmState().properties.filter(p => !p.deleted), n = normA(place), toks = n.split(" "), num = toks[0], word = toks[1] || "", unit = toks.length > 2 ? toks[toks.length - 1] : "";
  const cand = props.filter(p => { const t = normA(p.name).split(" "); return t[0] === num && (t[1] || "") === word; });
  if(cand.length === 1 && (!unit || /^\d+$/.test(unit) && unit === num)) return cand[0];
  if(unit){ const u = cand.filter(p => { const t = normA(p.name).split(" "); return t[t.length - 1] === unit; }); if(u.length === 1) return u[0]; }
  return cand.length === 1 ? cand[0] : null;
}
const isoD = s => { s = String(s || "").trim(); if(/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10); const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/); if(m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`; return ""; };
const num = s => { const v = String(s ?? "").replace(/[$,\s]/g, ""); return v === "" || isNaN(Number(v)) ? null : Number(v); };
function dParseLedger(text){
  const rows = brCsvSafe(text); let hi = rows.findIndex(r => r.some(c => /^property$/i.test(String(c).trim())) && r.some(c => /tenant/i.test(c)));
  if(hi < 0) throw new Error("Couldn't find the header row (Property, Tenant(s), Date received, Deposit…)");
  const H = rows[hi].map(c => String(c).trim().toLowerCase()), col = re => H.findIndex(h => re.test(h));
  const ci = {place:col(/^property$/), names:col(/tenant/), rec:col(/date received/), amt:col(/^deposit$/), acct:col(/account/), ret:col(/^returned$/), kept:col(/^kept$/), held:col(/still held/), dret:col(/date returned/), moved:col(/moved to operating/), st:col(/^status$/), notes:col(/^notes$/)};
  const out = [];
  rows.slice(hi + 1).forEach(r => { const place = String(r[ci.place] || "").trim(); if(!place || /^(totals|count:|sd escrow|difference|of which|unexplained)/i.test(place)) return;
    const names = String(r[ci.names] || "").trim(), notes = String(r[ci.notes] || "").trim(), amount = num(r[ci.amt]), ret = num(r[ci.ret]), kept = num(r[ci.kept]), dret = isoD(r[ci.dret]), moved = String(r[ci.moved] || "").trim();
    const acctT = String(r[ci.acct] || "").toLowerCase(), account = /escrow/.test(acctT) && /income/.test(acctT) ? "split" : /escrow/.test(acctT) ? "escrow" : /income/.test(acctT) ? "income" : "";
    const petM = notes.match(/\$([\d,]+(?:\.\d+)?)\s*pet fee/i), stT = String(r[ci.st] || "").toLowerCase();
    const kind = /reserve/i.test(place) ? "reserve" : /unidentified/i.test(place) ? "unidentified" : /portfolio|takeover/i.test(place) ? "other" : "tenant";
    const settled = ret != null || kept != null || !!dret;
    const rec = {id:"imp_" + (typeof brHashSafe === "function" ? brHashSafe([place, names, isoD(r[ci.rec]), amount].join("|")) : uid()), names:names === "(not recorded)" ? "" : names, received:isoD(r[ci.rec]), amount, pet:petM ? num(petM[1]) : null, account, kind,
      stage:settled ? "settled" : "held", settledOn:settled ? dret : "", moveOut:settled ? dret : "", deductions:kept ? [{id:uid(), kind:"other", label:"Kept at move-out (from the tracker)", amount:kept}] : [],
      refund:ret != null ? {amount:ret, date:dret, how:"", ref:""} : {}, keptMoved:/^\d/.test(moved) || /\//.test(moved) ? isoD(moved) : "", keptNa:/^n\/?a$/i.test(moved),
      check:/match/.test(stT) && !/mis/.test(stT) ? "matches" : /mismatch/.test(stT) ? "mismatch" : /missing/.test(stT) ? "missing" : "", notes, src:"Imported from the tracker", heldInFile:num(r[ci.held])};
    const prop = kind === "tenant" ? matchProp(place) : null;
    if(prop && normA(place) !== normA(prop.name)) rec.unitNote = place;     // "120 Smith St, Unit A" on the one "120 Smith St" rental
    out.push({place, rec, prop}); });
  return out;
}
function brCsvSafe(text){ // the same CSV reader Bank reconciliation uses, or a plain one
  if(typeof window.brCsv === "function") return window.brCsv(text);
  const rows = []; let row = [], cur = "", q = false;
  for(let i = 0; i < text.length; i++){ const ch = text[i];
    if(q){ if(ch === '"' && text[i + 1] === '"'){ cur += '"'; i++; } else if(ch === '"') q = false; else cur += ch; }
    else if(ch === '"') q = true; else if(ch === ","){ row.push(cur); cur = ""; } else if(ch === "\n" || ch === "\r"){ if(ch === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; } else cur += ch; }
  if(cur || row.length){ row.push(cur); rows.push(row); } return rows;
}
function brHashSafe(s){ let h = 2166136261; for(let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
function dImportSheet(){
  const sh = $("#sheet");
  sh.innerHTML = `<div class="sheet-h"><h3>Import the deposit tracker</h3><button class="btn ghost sm" id="shClose" style="margin-left:auto">✕</button></div>
    <div class="sheet-b"><p class="help" style="margin-top:0">Open the reconciliation workbook, go to the <b>Deposit Ledger</b> tab and save it as CSV (File → Download → CSV). Each row becomes one deposit, matched to its rental by address. Rows that aren't a console rental (the Reed &amp; Welt reserve, the Judy portfolio, unidentified receipts) are kept under "Other". Running it again skips rows already imported.</p>
      <input type="file" id="diF" accept=".csv,text/csv"><div id="diOut" style="margin-top:12px"></div></div>
    <div class="sheet-f"><span style="flex:1"></span><button class="btn" id="diCancel">Cancel</button><button class="btn primary" id="diGo" disabled>Import</button></div>`;
  openPanel();
  let parsed = null;
  $("#shClose").onclick = $("#diCancel").onclick = () => closeSheet();
  $("#diF").onchange = async e => { const f = e.target.files[0]; if(!f) return;
    try{ parsed = dParseLedger(await f.text()); }catch(err){ $("#diOut").innerHTML = `<p class="dp-warn">${esc(err.message)}</p>`; return; }
    const have = new Set(dAll().map(x => x.r.id)), fresh = parsed.filter(x => !have.has(x.rec.id)), unm = fresh.filter(x => x.rec.kind === "tenant" && !x.prop);
    const heldSum = parsed.reduce((a, x) => a + heldC(x.rec), 0), fileHeld = parsed.reduce((a, x) => a + C(x.rec.heldInFile), 0);
    $("#diOut").innerHTML = `<p><b>${parsed.length}</b> deposits in the file · <b>${fresh.length}</b> new · ${parsed.length - fresh.length} already here</p>
      <p>Still held: <b>${usd(heldSum)}</b>${Math.abs(heldSum - fileHeld) > 100 ? ` <span class="dp-i">(the file's own column says ${usd(fileHeld)})</span>` : " — same as the file"}</p>
      ${unm.length ? `<p class="dp-warn">${unm.length} row${unm.length === 1 ? "" : "s"} didn't match a console rental and will go under "Other": ${unm.map(x => esc(x.place)).join(", ")}</p>` : ""}
      <p class="help">Rentals that already have deposits here get the imported rows added; rentals with only the old current / future / former fields get the imported rows instead (the old fields are kept on the record).</p>`;
    $("#diGo").disabled = !fresh.length; parsed = fresh; };
  $("#diGo").onclick = () => { if(!parsed || !parsed.length) return;
    const by = {}; parsed.forEach(x => { const id = x.prop ? x.prop.id : OTHER; (by[id] = by[id] || []).push(Object.assign(x.rec, x.prop ? {} : {place:x.place})); });
    Object.entries(by).forEach(([id, add]) => { const d = DEPS()[id], base = d && Array.isArray(d.records) ? d.records.slice() : [];
      add.forEach(r => { delete r.heldInFile; hist(r, "Imported from the tracker"); }); saveRecs(id, base.concat(add)); });
    actLog("deposits", `Deposit tracker imported: ${parsed.length} deposits`, {side:"pm"});
    toast(`${parsed.length} deposits imported`, true); closeSheet(); S.ui.dpF = "all"; render(); };
}

// take over the old page and sheet (the alerts and the rental page call these by name)
pgPmDeposits = pgDeposits;
pmDepositSheet = dPropSheet;
Object.assign(window, {dAll, dTotals, dParseLedger, dRecordSheet, dPropSheet, matchProp, heldC, dReadFiles});
})();
