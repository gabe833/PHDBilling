const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const src=fs.readFileSync(require.resolve('../rental-insights.js'),'utf8');
function setup(extra={}){
  const ctx={window:{},console,usd:n=>'$'+(n/100).toFixed(2),cents:n=>Math.round(Number(n)*100),
    pmProp:id=>({id,name:id==='p'?'Bay Road':'Harbor St'}),pmCalc:()=>({recv:120000,dueC:120000}),...extra};
  vm.runInNewContext(src,ctx);
  return ctx.window.rentalInsights;
}
const day='2026-12-22';
const parts=Object.freeze({transitC:500,depBackC:50,offlineC:150,owedC:3000,heldC:1000,
  incomeC:500,payabliC:50,billsC:0,depInC:150,prepaidC:1000});
const ri=Object.freeze({day,month:'2026-12',parts,balC:5000,leftC:0});
test('cash check follows the saved daily equation, including held and prepaid funds',()=>{
  const c=setup().cashCheck(ri,day);
  assert.equal(c.reserved,5700);assert.equal(c.incoming,700);assert.equal(c.gap,0);
  assert.equal(c.state,'Balances agree');
});
test('missing, stale, fractional or inconsistent values cannot show as balanced',()=>{
  const {cashCheck}=setup();
  for(const x of [null,{...ri,parts:{}},{...ri,balC:0.1},{...ri,leftC:1}])
    assert.equal(cashCheck(x,day).gap,undefined);
  assert.equal(cashCheck(ri,'2026-12-23').historical,true);
  assert.equal(cashCheck({...ri,month:'2026-11'},day).historical,true);
  assert.equal(cashCheck({...ri,balC:4999,leftC:-1},day).gap,-1);
});
test('management figures inherit the existing month roll and never add tenant receipts',()=>{
  const {incomeSummary}=setup({pmMonthRows:m=>m==='a'?[{row:{}}]:[],
    pmMonthRoll:()=>({phdC:1000,deductC:-200,netC:800,recv:500000})});
  assert.equal(incomeSummary('a').net,800);assert.equal(incomeSummary('b'),null);
});
test('assignment list excludes other people, completed, unassigned and deleted records',()=>{
  const {tasks}=setup(),t={assignee:'user@example.com',due:'2026-12-21'};
  const data=[{...t,due:''},{...t,status:'done'},t,{...t,deleted:true},{...t,assignee:'other'},{...t,assignee:''}];
  const items=tasks(data,'USER@example.com',day);
  assert.equal(items.length,2);assert.equal(items[0].tag,'Overdue');assert.equal(tasks(data,'',day).length,0);
});
const bill=Object.freeze({id:'b',vendor:'Example Plumbing',billNo:'ABC-7',amount:1350.50,propertyId:'p',date:day,status:'paid',pay:{date:day}});
const row=Object.freeze({propertyId:'p',month:'2026-12',paidOut:{ref:'OWN-WEST',date:day},repairItems:[{amount:10,date:day}]});
const invoice=Object.freeze({id:'i',no:'INV-3',status:'sent',date:day,lines:[
  {propertyId:'p',amount:10,fee:1},{propertyId:'q',amount:500,fee:2}]});
test('timeline isolates property share, ignores removed records and does not invent payment amounts',()=>{
  const events=setup().timelineData('p',[row,{...row,deleted:true},{...row,propertyId:'q'}],
    [bill,{...bill,status:'void'},{...bill,movedTo:'project'}],[invoice],{'2026-12':{drafts:{p:{state:'sent',at:day}}}});
  assert.equal(events.length,7);
  assert.equal(events.find(e=>e.title.includes('invoice')).amount,1100);
  assert.equal(events.find(e=>e.title.startsWith('Payout')).amount,null);
  assert.equal(events.filter(e=>e.title==='Vendor bill').length,1);
  assert.equal(events.at(-1).date,'2026-12');
});
test('rental searches combine text, property, payout reference, invoice and exact currency',()=>{
  const S={ui:{mode:'pm'}};
  const {search}=setup({S,billList:()=>[bill],invList:()=>[invoice],invTotals:()=>({totalC:51300}),
    ownerLabel:()=> 'Example Owner',ownerById:()=>({}),pmState:()=>({rows:{r:row}})});
  function find(q){const out=[];search(q,(...a)=>out.push(a));return out;}
  assert.equal(find('bay plumbing $1,350.50')[0][2],bill.vendor);
  assert.equal(find('$1,350.51').length,0);
  assert.equal(find('inv-3 harbor')[0][2],'INV-3');
  assert.equal(find('own-west')[0][4],'—');
  S.ui.mode='office';assert.equal(find('plumbing').length,0);
});
class Stub{
  constructor(tag,cls){this.value='';this.tag=tag;this.cls=cls;this.children=[];}
  append(...xs){this.children.push(...xs);}
  replaceChildren(){this.children=[];}
  get lastElementChild(){return this.children.at(-1);}
  setAttribute(){}
  flat(){return [this,...this.children.flatMap(n=>n.flat())];}
}
const elm=(tag,cls)=>new Stub(tag,cls);
test('cash panel separates deposits and operating balances without adding protected accounts',()=>{
  const ledger=Object.freeze({at:new Date().toISOString(),balances:[
    {name:'PM Operating',balanceC:20000},{name:'Rental Income',balanceC:900000},
    {name:'Security Deposits',balanceC:400000},{name:'PM Operating Escrow',balanceC:200000}]});
  const v=elm('main');
  setup({S:{health:{ri},ledger},elm,todayISO:()=>day,pmMonthRows:()=>[]}).cash(v);
  const fields=v.flat().map(n=>n.textContent);
  assert.ok(fields.includes('$200.00'));
  for(const other of ['$9000.00','$4000.00','$2000.00'])assert.ok(!fields.includes(other));
  assert.ok(fields.includes('Prepaid rent'));
});
test('timeline opens existing month only and never creates a missing record',()=>{
  const S={ui:{mode:'pm'}}, v=elm('main'),calls=[];
  let current=row;
  const api=setup({S,elm,pmState:()=>({rows:{r:row},meta:{}}),billList:()=>[],invList:()=>[],
    pmRow:()=>current,toast:()=>calls.push('missing'),pmOpenProperty:id=>calls.push(id)});
  api.timeline(v,{id:'p',name:'Test'});
  const panel=v.children[0];panel.open=true;panel.ontoggle();
  const item=v.flat().find(n=>n.cls==='ri-event');
  item.onclick();assert.equal(S.ui.pmPropM,'2026-12');current=null;item.onclick();
  assert.deepEqual(calls,['p','missing']);
});
