const {test}=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm");
const src=require("node:fs").readFileSync(require.resolve("../app.js"),"utf8");
function span(a,b){
  const start=src.indexOf(a),end=src.indexOf(b,start+1);
  assert.ok(start>=0 && end>start);
  return src.slice(start,end);
}
const m="2026-01";
function fixture(){
  const state={meta:{}}, x={p:{id:"p",ownerId:"o",name:"Test"},row:{repairItems:[{memo:"sink",amount:20}]},toList:["a@example.com"],cc:[]};
  const ctx={pmState:()=>state,pmCalc:r=>({recv:100,payoutC:r.payoutC??80}),
    stmtComposeGroup:(month,[r])=>({to:r.toList.join(","),cc:r.cc.join(","),subject:"Test",body:"Test"}),
    stmtCompose:(month,r)=>ctx.stmtComposeGroup(month,[r]),
    stmtAttachOn:()=>true,snapshot:()=>{},commit:()=>{},stmtGroups:list=>[list],stmtCandidates:()=>[x],
    stmtGroupFor:(month,r)=>[r],stmtConn:()=>({version:5}),stmtInvoiceFiles:async()=>[],
    stmtSplit:s=>s.split(",").filter(Boolean),stmtEmailOk:()=>true,stmtBodyOut:()=>({}),
    stmtRegreet:String,stmtFileName:()=>"test.pdf",pmStatementPdfHTML:()=>"",stmtDrafted:()=>({}),
    calls:[],stmtCall:async payload=>{ctx.calls.push(payload);return {results:[]}}};
  vm.runInNewContext(span("const stmtGroupKey =","const stmtRevTag =")+span("async function stmtMakeDrafts(","\n}\n")+"\n}",ctx);
  ctx.stmtSetReview(m,[x],true);
  return {ctx,state,x};
}
test("recipient, copy, owner, memo and amount changes require review",()=>{
  for(const edit of [x=>x.toList[0]="b@example.com",x=>x.cc.push("c@example.com"),x=>x.p.ownerId="other",x=>x.row.repairItems[0].memo="door",x=>x.row.payoutC=81]){
    const {ctx,x}=fixture();assert.equal(ctx.stmtReview(m,[x]).stale,false);edit(x);
    assert.equal(ctx.stmtReview(m,[x]).stale,true);
    assert.equal(ctx.stmtReview(m,[x],true).stale,x.row.payoutC===81);
  }
});
test("legacy unsent review pauses email only and preserves history",()=>{
  const {ctx,state,x}=fixture();delete state.meta[m].reviewed["p:p"].deliveryKey;
  const before=JSON.stringify(state);
  assert.equal(ctx.stmtReview(m,[x]).stale,true);
  assert.equal(ctx.stmtReview(m,[x],true).stale,false);
  x.done={state:"sent"};assert.equal(ctx.stmtReview(m,[x]).stale,false);
  assert.equal(JSON.stringify(state),before);
});
test("automatic delivery checks again after attachments are prepared",async()=>{
  for(const change of [false,true]){
    const {ctx,x}=fixture();
    if(change)ctx.stmtInvoiceFiles=async()=>{x.toList=["new@example.com"];return []};
    const result=await ctx.stmtMakeDrafts(m,[x],{send:true,requireCurrentReview:true});
    assert.equal(ctx.calls.length,change?0:1);
    assert.equal(result.failed.length,change?1:0);
  }
});
test("only open dated bills due within seven days or overdue qualify",()=>{
  const ctx={PMCore:{dayNum:s=>Date.parse(s)/86400000},todayISO:()=>"2026-01-10"};
  vm.runInNewContext(span("const billDays =","\n}\n")+"\n}",ctx);
  for(const [due,status,want] of [["","open",false],["2026-01-01","open",true],["2026-01-17","open",true],["2026-01-18","open",false],["2026-01-10","paid",false]]){
    assert.equal(ctx.billDueSoon({due,status,date:"2026-01-01"}),want);
  }
});
