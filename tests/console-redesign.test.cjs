const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = file => fs.readFileSync(require.resolve("../"+file),"utf8");
function fragment(file,first,end){
  const s=read(file), start=s.indexOf(first), stop=s.indexOf(end,start);
  assert.ok(start >= 0 && stop > start);
  return s.slice(start,stop);
}
const monthAdd = vm.runInNewContext(fragment("app.js","const monthAdd = (m, n)", "\n")+"\nmonthAdd");
const series = vm.runInNewContext(fragment("ux.js","function collectionSeries","function collectionPanel")+"\ncollectionSeries",{PMCore:{monthAdd}});
const props=[{id:"a"},{id:"b"}];
test("six calendar months span a year boundary and preserve missing records",()=>{
  const list=series(props,"2027-02",()=>null,()=>assert.fail());
  assert.equal(list.length,6);
  assert.equal(list[0].m,"2026-09");
  assert.equal(list[5].m,"2027-02");
  assert.ok(list.every(d=>d.count===0));
});
test("zero collection is a record, detail-only entries do not inflate due",()=>{
  const list=series(props,"2026-12",(m,id)=>id==="a"?{dueC:100,recv:0}:{detailOnly:true,dueC:800,recv:800},r=>r);
  assert.deepEqual({...list[5]},{m:"2026-12",count:1,collected:0,due:100});
});
test("multi-property rollups retain cents and signed credits without changing source rows",()=>{
  const records=Object.freeze({a:Object.freeze({dueC:11001,recv:8001}),b:Object.freeze({dueC:4999,recv:-100})});
  const list=series(props,"2026-12",(m,id)=>records[id],r=>r);
  assert.deepEqual({...list[5]},{m:"2026-12",count:2,collected:7901,due:16000});
});
const analytics=read("analytics.js");
test("owner payout calculations never imply payment in analytics or its three CSV headers",()=>{
  assert.doesNotMatch(analytics,/paid out/i);
  assert.equal(analytics.split("\n").filter(line=>line.includes("anCsv(")&&line.includes('"Calculated owner payout"')).length,3);
});
test("expense presentation handles zero and refunds, keeping owner payouts separate from PHD net",()=>{
  const fn=vm.runInNewContext(fragment("analytics.js","function anData","function otherAdd")+"\nanData",{
    pmMonthRows:()=>[],pmMonthRoll:m=>({deductC:m,netC:1000+m,payoutC:99999})
  });
  const {months}=fn([0,-300,200]);
  assert.deepEqual(Array.from(months,x=>x.exp.deductC),[0,300,-200]);
  assert.deepEqual(Array.from(months,x=>x.netC),[1000,700,1200]);
  assert.ok(months.every(x=>x.owner.payoutC===99999));
});
