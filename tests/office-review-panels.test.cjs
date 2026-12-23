const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'), fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../office-review.js'),'utf8');
const app=fs.readFileSync(require.resolve('../app.js'),'utf8');
const today='2026-12-22';
const usd=n=>'$'+(n/100).toFixed(2);
const ctx={window:{},cents:x=>Math.round(x*100),usd};
vm.runInNewContext(source,ctx);
const api=ctx.window.officeReview;
const bill=Object.freeze({id:'b',vendorId:'a',vendor:'Test',propertyId:'p',category:'Service',amount:100,status:'paid',pay:{date:today}});
const history=['2026-09-05','2026-10-05','2026-11-05'].map((date,i)=>Object.freeze({...bill,id:String(i),date}));
test('new, earlier, open and processing amounts are distinct across report boundaries',()=>{
  const paid=date=>({...bill,pay:{date}});
  const r=api.vendorStats([bill,paid('2026-11-23'),paid('2026-11-22'),paid('2026-10-23'),
    {...bill,status:'open',due:'2026-12-20'},{...bill,status:'paying'},
    {...bill,status:'void'},{...bill,deleted:true},{...bill,movedTo:'z'},paid(''),paid('2026-12-23')],today,30);
  assert.equal(r.start,'2026-11-23');assert.equal(r.missing,2);
  const x=r.rows[0];assert.equal(x.paid,20000);assert.equal(x.previous,10000);
  assert.equal(x.processing,10000);assert.equal(x.open,10000);assert.equal(x.late,1);
});
test('separate vendor identifiers are never merged by name',()=>{
  const r=api.vendorStats([bill,{...bill,vendorId:'b'}],today,30);
  assert.equal(r.rows.length,2);
});
test('three consecutive stable observations plus grace period required',()=>{
  assert.equal(api.recurring(history,'2026-12-07').length,0);
  assert.equal(api.recurring(history,'2026-12-08').length,1);
  assert.equal(api.recurring(history.slice(1),today).length,0);
  assert.equal(api.recurring([...history,history[1]],today).length,0);
  assert.equal(api.recurring([history[0],history[1],{...history[2],propertyId:'q'}],today).length,0);
  assert.equal(api.recurring([history[0],history[1],{...history[2],amount:150}],today).length,0);
});
test('current open bills suppress missing alerts and exactly 20 percent triggers comparison',()=>{
  const run=amount=>api.recurring([...history,{...bill,amount,date:'2026-12-06',status:'open'}],today);
  assert.equal(run(119.99).length,0);assert.equal(run(120)[0].type,'Higher than usual');
});
test('date matching spans year boundaries and respects shorter months',()=>{
  const series=['2026-10-06','2026-11-08','2026-12-07'].map(date=>({...bill,date}));
  assert.equal(api.recurring(series,'2027-01-11')[0].expected,'2027-01-08');
  assert.equal(api.recurring(['2026-11-30','2026-12-31','2027-01-31'].map(date=>({...bill,date})),'2027-02-28').length,0);
});
const card=Object.freeze({id:'first',createdAt:'2026-12-18T12:00:00Z',status:'open',items:[
  {billId:'a',state:'nickel-approval',amountC:4000,due:'2026-12-20'},
  {billId:'b',state:'approving',amountC:5000},{billId:'c',state:'paid',amountC:6000}]});
test('approval worklist flags repeated references while ignoring expired and completed cards',()=>{
  const out=api.approvals([card,{...card,id:'two',items:[card.items[0]]},{...card,expired:true},{...card,status:'done'}],today);
  assert.equal(out.length,3);assert.equal(out.filter(x=>x.duplicate).length,2);
  assert.equal(out[0].age,4);assert.equal(out[0].late,true);assert.equal(out[2].label,'Processing');
});
test('actual approval header includes Nickel decisions separately from processing',()=>{
  const nodes={}, view={appendChild(){},insertAdjacentHTML(){},querySelectorAll(){return []}};
  const env={window:{},APV:{list:[card]},$:s=>s==='#view'?view:(nodes[s]??={}),usd,unpaidAll:()=>[],actions(){},
    apvRefresh(){},elm(){},esc:String,apvWho:String,fdateS:String};
  vm.runInNewContext(app.slice(app.indexOf('function pgApprovals(){'),app.indexOf('window.PAGE_EXT = Object.assign(window.PAGE_EXT || {}, {approvals:pgApprovals}')),env);
  env.pgApprovals();
  assert.match(nodes['#pgSub'].textContent,/1 awaiting action \(\$40\.00\).*1 processing \(\$50\.00\)/);
});
test('project scenario separates missing, past, near and future dates without changing records',()=>{
  const sent=Object.freeze({p:{id:'p'},reg:{dateSent:'2026-12-15'},inv:{no:1,totalC:10000},unit:{name:'A'}});
  const due=d=>({kind:'txn',pid:'p',amountC:1000,due:d});
  const bills=[due(''),due('2026-12-21'),due('2026-12-28'),due('2027-01-20'),due('2027-01-21'),{...due(today),kind:'bill'},{...due(today),paying:true}];
  const r=api.forecast([sent,{...sent,reg:{...sent.reg,paid:true}}],bills,today,14);
  assert.equal(r.length,6);assert.equal(r[0].band,'Before today');assert.equal(r[1].band,'Next 7 days');
  assert.equal(r[2].band,'Days 8–30');assert.equal(r[2].amount,10000);assert.equal(r[3].amount,-1000);
  assert.equal(r[4].band,'Later');assert.equal(r[5].band,'No due date');
});
test('partially collected invoices use the outstanding amount and settled invoices disappear',()=>{
  const mk=n=>({p:{id:'p'},reg:{dateSent:today,nickel:{outstandingC:n}},inv:{no:1,totalC:50000},unit:{name:'A'}});
  const rows=api.forecast([mk(0),mk(12345)],[],today,30);
  assert.equal(rows.length,1);assert.equal(rows[0].amount,12345);
});
class Node {
  constructor(tag){this.tag=tag;this.children=[];this.value='';this.classList={add(){}};}
  append(...kids){this.children.push(...kids);if(this.tag==='select')this.value=this.children[0].value;}
  setAttribute(k,v){this[k]=v;}
  replaceChildren(){this.children=[];}
  get firstElementChild(){return this.children[0];}
  querySelectorAll(){return this.children.filter(n=>n['aria-pressed']);}
  flat(){return [this,...this.children.flatMap(n=>n.flat())];}
}
test('Today opens reports inline and never sends or saves during review',()=>{
  const v=new Node('main'), data=Object.freeze(history);
  Object.assign(ctx,{document:{createElement:t=>new Node(t)},todayISO:()=>today,billList:()=>data,
    pmProp:()=>({name:'Rental'}),bizUnpaid:()=>[],unpaidAll:()=>[]});
  api.show('quick',v,'pm');
  const [bar,slot]=v.children[0].children;
  bar.children[0].onclick();assert.equal(slot.firstElementChild.open,true);
  assert.ok(slot.flat().some(n=>n.textContent?.includes('Check for missing bill')));
  bar.children[1].onclick();assert.equal(slot.children.length,1);
  assert.ok(slot.flat().some(n=>n.textContent?.includes('vendors')));
  bar.children[1].onclick();assert.equal(slot.children.length,0);
  api.show('quick',v,'projects');
  v.children[1].children[0].children[0].onclick();
  assert.ok(v.flat().some(n=>n.textContent?.includes('Next 30 days')));
});
