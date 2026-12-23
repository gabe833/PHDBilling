const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'), fs=require('node:fs');
const env={window:{},usd:n=>String(n/100)};
vm.runInNewContext(fs.readFileSync(require.resolve('../rental-review.js'),'utf8'),env);
const {expenses,closeReasons}=env.window.rentalReview;
const bill=Object.freeze({id:'b',propertyId:'p',recover:'deduct',status:'paid',amount:100});
const item=Object.freeze({billId:'b',amount:100});
const row=Object.freeze({propertyId:'p',month:'2026-12',paidOut:{date:'2026-12-15'},repairItems:Object.freeze([item])});
const ctx={cents:n=>Math.round(n*100),invoice:id=>id==='bad'?null:{status:id,lines:[{billId:'b',propertyId:'p',amount:100}]},calc:()=>({recv:50000,payoutC:40000})};
const check=(b={},rs=[row])=>expenses([{...bill,...b}],rs,ctx)[0];
test('read-only recovery excludes unpaid, company costs, moved and void items',()=>{
  const list=[bill,...[{status:'open'},{status:'paying'},{status:'void'},{recover:'phd'},{movedTo:'project'},{deleted:true}].map(x=>({...bill,...x}))];
  const before=JSON.stringify(list);
  assert.equal(expenses(list,[row],ctx).length,1);
  assert.equal(JSON.stringify(list),before);
  assert.equal(check().rank,2);
});
test('missing, duplicate, mismatched and deleted deductions require a check',()=>{
  for(const rows of [[],[row,row],[{...row,deleted:true}],[{...row,propertyId:'q'}],[{...row,repairItems:[{...item,amount:99}]}]])
    assert.equal(check({},rows).rank,0);
  assert.equal(check({deduct:{month:'2026-11'}}).rank,0);
  assert.equal(check({invoiceId:'paid'}).rank,0);
});
test('pending, scheduled, carried and uncovered costs never show as checked',()=>{
  for(const paidOut of [null,{pending:true},{scheduled:true}])assert.equal(check({},[{...row,paidOut}]).rank,1);
  assert.equal(check({},[{...row,adjustments:[{carryOut:true}]}]).rank,0);
  assert.equal(expenses([bill],[row],{...ctx,calc:()=>({recv:0})})[0].rank,0);
});
test('separate draft, paid, missing and void invoices from direct charges',()=>{
  for(const [invoiceId,rank] of [['paid',2],['draft',1],['sent',1],['bad',0],['void',0]])
    assert.equal(check({recover:'invoice',invoiceId},[]).rank,rank);
  assert.equal(check({charged:{month:'2026-11'}},[]).rank,2);
});
test('tenant ledger posting is distinct from applied credit',()=>{
  for(const [how,rank] of [['credit',2],['charge',1]])
    assert.equal(check({recover:'tenant'},[{...row,repairItems:[{...item,payer:'tenant',tenantCharge:{how}}]}]).rank,rank);
  assert.equal(check({recover:'tenant'}).rank,0);
});
test('month checks keep held, pending, overdue and stale reasons separate',()=>{
  const calc={flags:[{level:'info',text:'not a warning'}],dueNowC:20000,recv:10000,payoutC:-500};
  const reasons=closeReasons(calc,{k:'held'},'Verify recipients');
  assert.equal(reasons.length,4);
  assert.ok(reasons.includes('Payout held'));
  assert.ok(closeReasons(calc,{k:'sched'}).includes('Payout pending'));
  assert.equal(closeReasons({flags:[]},{k:'paid'},'').length,0);
});
test('paid invoice with missing or inconsistent lines still needs review',()=>{
  for(const lines of [[],[{billId:'b',propertyId:'p',amount:99}],[{billId:'b',propertyId:'q',amount:100}]]){
    const result=expenses([{...bill,recover:'invoice',invoiceId:'i'}],[],{...ctx,invoice:()=>({status:'paid',lines})});
    assert.equal(result[0].rank,0);
  }
});
test('review tabs, paging, search and drill-down operate on temporary state',()=>{
  class Element {
    children=[]; fields=new Map(); parentElement={};
    append(child){ this.children.push(child); }
    replaceChildren(){ this.children=[]; }
    dataset={};style={};
    querySelector(k){if(!this.fields.has(k))this.fields.set(k,new Element());return this.fields.get(k);}
    setAttribute(k,v){this[k]=v;}
  }
  const view=new Element(), opened=[];
  Object.assign(env,{document:{createElement:()=>new Element()},finExceptions:()=>[],
    billList:()=>Array.from({length:12},(_,i)=>({...bill,id:String(i),vendor:'Vendor '+i})),
    invById:()=>null,pmProp:()=>({name:'Test'}),pmState:()=>({rows:{},meta:{}}),
    stmtCandidates:()=>[],pmMonthRows:()=>[],monthLabel:String,cents:ctx.cents,billSheet:id=>opened.push(id)});
  assert.equal(env.window.rentalReview.mount(view,'2026-12'),true);
  const q=k=>view.children[0].querySelector(k);
  q('.rr-tabs').children[1].onclick();
  assert.equal(q('.rr-list').children.length,5);
  q('.rr-foot button').onclick();
  assert.equal(q('.rr-list').children.length,12);
  q('[type="search"]').value='vendor 11';q('[type="search"]').oninput();
  assert.equal(q('.rr-list').children.length,1);
  q('.rr-list').children[0].querySelector('button').onclick();
  assert.deepEqual(opened,['11']);
  q('.rr-tabs').children[2].onclick();
  assert.equal(q('.rr-list').children.length,0);
});
