// node --test tests/bankrec.test.cjs. Isolated browser globals; no network or live records.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const src = fs.readFileSync(require.resolve("../bankrec.js"), "utf8");
function setup(){
  const noop = () => {};
  const ctx = {S:{}, render:noop, snapshot:noop, commit:noop, actLog:noop, confirm:()=>false,
    fdateS:String, monthLabel:String, usd:String, cents:n=>Math.round(n*100), vendorKey:String,
    pmProp:()=>({}), pmState:()=>({properties:[],rows:{}}), billList:()=>[{id:"b",vendor:"Test",amount:125,status:"paid"}]};
  ctx.window=ctx;
  vm.runInNewContext(src.replace("window.brMonth = brMonth;", "window.testReport = brReportTab; window.brMonth = brMonth;"),ctx);
  ctx.add=(rows,key="a")=>ctx.brImport(key,"Date,Amount,Description,Reference,Payee,ID,Balance\n"+rows,"test.csv");
  ctx.month=()=>ctx.brMonth("a","2026-01");
  return ctx;
}
const debit="2026-01-01,-125,Bill payment,A,Test,1,875";
const second="2026-02-02,-125,Bill payment,B,Test,2,750";
test("vendor duplicates stay open across months, even with a note",()=>{
  const c=setup(); c.add(debit); assert.equal(c.month().M.get("1").st,"matched");
  c.add(second); c.S.bank.notes["a|1"]={note:"checked"};
  assert.equal(c.month().M.get("1").dup,true);
  assert.equal(c.brMonth("a","2026-02").ex.length,1);
});
test("cross-account conflict clears after reversal in correct account",()=>{
  const c=setup();c.add(debit);c.add(second,"b");
  assert.equal(c.month().ex.length,1);
  c.add("2026-03-01,125,Bill payment returned,B,Test,3,875","b");
  assert.equal(c.month().M.get("1").st,"matched");
  assert.equal(c.brMonth("b","2026-02").M.get("2").st,"reversed");
});
function group(){
  const c=setup();
  const rows=[400,600].map(amount=>({paidOut:{amount,group:{refs:["OWN-A","OWN-B"],totalC:100000}}}));
  c.finRefIndex=()=>new Map([["OWN-A",rows],["OWN-B",rows]]);
  c.add("2026-01-01,-800,Payout,OWN-A,,1,1200");
  return c;
}
test("group missing leg and $300 overpayment both require review",()=>{
  const c=group();assert.equal(c.month().ex.length,1);
  c.add("2026-01-02,-500,Payout,OWN-B,,2,700");
  assert.equal(c.month().ex.length,2);assert.match(c.month().M.get("1").why,/30000/);
});
test("exact group settles, later reversal flags surviving leg",()=>{
  const c=group();c.add("2026-01-02,-200,Payout,OWN-B,,2,1000");
  assert.equal(c.month().blocked,"");
  c.add("2026-02-02,200,Return,OWN-B,,3,1200");
  assert.equal(c.month().M.get("1").amt,true);
  assert.equal(c.month().M.get("2").st,"reversed");
});
test("repeat no-ID lines kept within file, repeat import is a no-op",()=>{
  const c=setup(),line='2026-01-01,"($1,250.75)"',csv="Date,Amount\n"+line+"\n"+line;
  assert.equal(c.brImport("a",csv).added,2);
  const before=JSON.stringify(c.S.bank);
  assert.equal(c.brImport("a",csv).added,0);
  assert.equal(JSON.stringify(c.S.bank),before);
  assert.equal(c.month().netC,-250150);
  assert.ok(c.month().blocked);
});
test("abort malformed import or conflicting ID without a partial save",()=>{
  const c=setup(); c.add(debit);
  const before=JSON.stringify(c.S.bank);
  for(const row of [debit.replace("-125","bad"),debit.replace("01-01","02-31"),debit.replace("-125","-126"),debit.replace("875",'"875')])
    assert.throws(()=>c.add(second+"\n"+row));
  assert.equal(JSON.stringify(c.S.bank),before);
});
test("cancelled preview creates no account or history",()=>{
  const c=setup();assert.equal(c.brImport("a","Date,Debit,Credit\n01/03/2026,12.00,","test",true),null);
  assert.equal(c.S.bank.accts.a,undefined);
});
test("single cent gap blocks sign-off",()=>{
  const c=setup();c.add(debit+"\n2026-01-02,1,Interest,,,2,876.01");
  assert.equal(c.month().gapC,1); assert.ok(c.month().blocked);
});
test("a bad intermediate running balance cannot hide behind an exact closing balance",()=>{
  const c=setup();c.add(debit+"\n2026-01-02,1,Interest,,,2,877\n2026-01-03,1,Interest,,,3,877");
  assert.equal(c.month().gapC,0);assert.ok(c.month().blocked);
});
test("legacy close is preserved, conflicting later data triggers review",()=>{
  const c=setup();c.add(debit);
  const rec={status:"final",openC:100000,closeC:87500,history:[{what:"original"}]};
  c.S.bank.recs["a|2026-01"]=rec;
  assert.equal(c.month().stale,false);
  assert.throws(()=>c.add("2026-01-02,1,Interest,,,2,876"),/Reopen/);
  assert.equal(c.add(debit).added,0);
  c.add(second);assert.equal(c.month().stale,true);
  assert.equal(rec.status,"final");assert.equal(rec.history.length,1);
});
test("opening must agree with the prior finalized closing balance",()=>{
  const c=setup();c.add(debit);
  c.S.bank.recs["a|2025-12"]={status:"final",closeC:100001};
  assert.match(c.month().blocked,/prior/);
});
function report(c){
  const controls={"#brFin":{},"#brCsvOut":{}};
  const card={querySelector:id=>controls[id]};
  Object.assign(c,{elm:()=>card,esc:String,billWho:()=>"tester",toast:()=>{},confirm:()=>true});
  c.testReport({appendChild(){}},c.month());
  return controls["#brFin"].onclick;
}
test("finalization rechecks live records even after report has rendered",()=>{
  const c=setup();c.add(debit);
  const click=report(c);c.add(second);click();
  assert.equal(c.month().rec,null);
});
test("confirmed finalization records sign-off and keeps history",()=>{
  const c=setup();c.add(debit);
  c.S.bank.recs["a|2026-01"]={history:[{what:"earlier"}],status:"open"};
  report(c)();
  assert.equal(c.month().rec.history.length,2);
  assert.equal(c.month().rec.status,"final");
  assert.equal(c.month().stale,false);
});
