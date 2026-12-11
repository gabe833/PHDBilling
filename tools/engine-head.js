// Browser stand-ins the copied functions use on the server (no screen, no saving: the function saves the state itself).
let S = null, TODAY = "";
let _mdxCache = null, _mdLines = null;
const pmState = () => S.pm;
const pmRow = (m, pid) => S.pm.rows[m + "|" + pid];
const pmProp = id => (S.pm.properties || []).find(p => p.id === id) || null;
const todayISO = () => TODAY;
const cents = PMCore.cents, usd = PMCore.usd, monthLabel = PMCore.monthLabel;
const fdateS = iso => PMCore.shortDate(String(iso).slice(0, 10));
const monthShort = m => PMCore.monthLabel(m).slice(0, 3) + " " + m.slice(2, 4);
const pmCalc = (row, p) => PMCore.calc(row, p, TODAY);
const uid = () => Math.random().toString(36).slice(2, 10);
const OWNER_FIELDS = ["name","company","email","phone","address","city","state","zip","method","terms","notes","cc","stmtTo"];
const blankOwner = () => { const o = {}; OWNER_FIELDS.forEach(k => o[k] = ""); return o; };
function cleanOwner(o){ OWNER_FIELDS.forEach(k => { if(typeof o[k] !== "string") o[k] = o[k] == null ? "" : String(o[k]); }); if(!o.id) o.id = uid(); return o; }
function pmTouch(r){ r.updatedAt = new Date().toISOString(); r.updatedBy = "MagicDoor sync"; }
const commit = () => {}, toast = () => {};
const Cloud = undefined;   // no browser login on the server: code that checks typeof Cloud skips its browser-only part
let _strayIdx = null;   // strayCopyOf's index
