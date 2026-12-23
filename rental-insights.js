// These views use the saved snapshots and existing record screens only.
window.rentalInsights = (() => {
  "use strict";
  const inKeys=["transitC","depBackC","offlineC"];
  const outKeys=["owedC","heldC","incomeC","payabliC","billsC","depInC","prepaidC"];
  function cashCheck(ri,day){
    const p=ri?.parts;
    if(!p || ![ri.balC,ri.leftC,...inKeys.concat(outKeys).map(k=>p[k])].every(Number.isSafeInteger))
      return {state:"Incomplete snapshot"};
    const incoming=inKeys.reduce((n,k)=>n+p[k],0);
    const reserved=outKeys.reduce((n,k)=>n+p[k],0);
    const gap=ri.balC+incoming-reserved;
    if(![incoming,reserved,gap].every(Number.isSafeInteger) || gap!==ri.leftC)
      return {state:"Totals disagree"};
    const historical=ri.day!==day || ri.month!==day.slice(0,7);
    return {state:historical?"Prior snapshot":gap?"Difference to review":"Balances agree",
      incoming,reserved,gap,historical};
  }
  const money=n=>Number.isSafeInteger(n)?(n<0?"−":"")+usd(Math.abs(n)):"—";
  function incomeSummary(m){
    if(!pmMonthRows(m).some(x=>!x.row.detailOnly))return null;
    const r=pmMonthRoll(m);
    return {revenue:r.phdC,expenses:r.deductC,net:r.netC};
  }
  function cash(v){
    try{
      const ri=S.health?.ri, today=todayISO(), check=cashCheck(ri,today);
      const node=elm("details","card ri-cash");
      const head=elm("summary",""), body=elm("div","ri-body");
      node.append(head,body);
      function text(el,tag,label,cls=""){
        const child=elm(tag,cls);child.textContent=label;el.append(child);return child;
      }
      text(head,"strong","Rental Income check");
      text(head,"span",ri ? [ri.day,ri.month && "Period "+ri.month].filter(Boolean).join(" · ") : "No daily check saved");
      const state=ri?check.state:"Unavailable";
      text(head,"b",state+(check.gap!=null?" · "+money(check.gap):""),state==="Balances agree"?"ri-ok":"ri-check");
      function group(label){
        const box=elm("div","ri-group");text(box,"h4",label);body.append(box);
        return (title,n)=>{const line=elm("div","ri-line");text(line,"span",title);text(line,"b",money(n),"num");box.append(line);};
      }
      if(check.gap!=null){
        const p=ri.parts, cashLine=group("Rental Income · daily snapshot");
        cashLine("Bank balance",ri.balC);
        cashLine("In transit",p.transitC);
        cashLine("Deposit reimbursements",p.depBackC);
        cashLine("Offline collections",p.offlineC);
        cashLine("Balance with expected inflows",ri.balC+check.incoming);
        const due=group("Expected uses and reserves");
        due("Owner payouts",p.owedC);due("Held for owners",p.heldC);due("Prepaid rent",p.prepaidC);
        due("Security deposits to move",p.depInC);due("Operating transfer incl. repairs",p.incomeC);
        due("Payabli",p.payabliC);due("Other bills",p.billsC);due("Total",check.reserved);
      }
      const ledger=S.ledger, at=Date.parse(ledger?.at), age=Date.now()-at;
      const fresh=Number.isFinite(age) && age>=0 && age<=150*60000;
      const operating=group("Nickel · operating balances");
      const accounts=(ledger?.balances||[]).filter(b=>/^(pm operating|real estate operating|real estate)$/i.test(String(b.name).trim()));
      if(!accounts.length) operating("No recognized operating accounts",null);
      for(const b of accounts) operating(b.name,b.balanceC);
      const when=Number.isFinite(at)?new Date(at).toLocaleString("en-US",{timeZone:"America/New_York"})+" ET":"unknown";
      text(body.lastElementChild,"p",(fresh?"Last sync: ":"Stale or missing sync: ")+when);
      const current=today.slice(0,7), income=incomeSummary(current);
      if(income){
        const lines=group("PHD management · "+current);
        lines("Management revenue",income.revenue);
        lines("Recorded adjustments to income",income.expenses);
        lines("Net after recorded adjustments",income.net);
        const prior=incomeSummary(PMCore.monthAdd(current,-1));
        if(prior)lines("Prior month net",prior.net);
        text(body.lastElementChild,"p","Month records may still be open. These figures exclude unrecorded operating costs.");
      }
      text(body,"p","A difference is an amount to investigate. Operating balances are separate snapshots and may include pending commitments. No spendable total is inferred.","ri-note");
      v.append(node);
    }catch(err){console.warn("Rental cash check unavailable",err);}
  }

  function tasks(records,email,day){
    const user=String(email||"").trim().toLowerCase();
    if(!user) return [];
    return Object.values(records || {}).filter(t=>t && !t.deleted && t.status!=="done" &&
      String(t.assignee||"").trim().toLowerCase()===user)
      .sort((a,b)=>(a.due||"9999").localeCompare(b.due||"9999"))
      .map(t=>({title:t.title||"Task",detail:[t.link?.label,t.due&&"Due "+t.due].filter(Boolean).join(" · "),
        tag:!t.due?"No date":t.due<day?"Overdue":t.due===day?"Today":"Upcoming",
        rank:t.due && t.due<day?0:1,action:"View task",open:()=>tkSheet(t.id)}));
  }

  function invoiceOpen(id){
    if(!invById(id) || invById(id).deleted) return toast("Invoice no longer available");
    S.ui.mode="pm"; S.ui.invOpen=id; S.ui.invF="all";go("pmInvoices");
  }
  function billOpen(id){
    const b=billById(id);
    if(!b || b.deleted) return toast("Bill no longer available");
    billSheet(id);
  }
  function monthOpen(id,m){
    const row=pmRow(m,id);
    if(!row || row.deleted || !pmProp(id)) return toast("Month no longer available");
    S.ui.mode="pm";S.ui.pmPropMFor=id;S.ui.pmPropM=m;pmOpenProperty(id);
  }
  function timelineData(id,rows,bills,invoices,meta){
    const events=[];
    function add(date,title,detail,amount,open){
      events.push({date:date||"",title,detail,amount,open});
    }
    for(const r of rows){
      if(r.deleted || r.detailOnly || r.propertyId!==id) continue;
      const m=r.month, open=()=>monthOpen(id,m), p=pmProp(id);
      const c=pmCalc(r,p);
      add(m,"Rent received",m+" statement · "+money(c.dueC)+" due",c.recv,open);
      const po=r.paidOut;
      if(po) add(po.date||m,po.pending||po.scheduled?"Payout pending":"Payout recorded",
        [m,po.method,po.ref].filter(Boolean).join(" · "),po.amount==null || po.amount==="" ? null : cents(po.amount),open);
      for(const it of r.repairItems||[]){
        if(it.deleted)continue;
        add(it.date||m,it.payer==="tenant"?"Tenant repair":"Repair entry",
          [m,it.vendor,it.memo].filter(Boolean).join(" · "),cents(it.amount),open);
      }
      const sent=meta[m]?.drafts?.[id];
      if(sent?.state==="sent")add(String(sent.sentAt||sent.at||m).slice(0,10),"Statement sent",m,null,open);
    }
    for(const b of bills){
      if(b.deleted || b.propertyId!==id || b.status==="void" || b.movedTo)continue;
      const open=()=>billOpen(b.id);
      add(b.date,"Vendor bill",[b.vendor,b.billNo,b.memo,b.status].filter(Boolean).join(" · "),cents(b.amount),open);
      if(b.status==="paid") add(b.pay?.date,"Vendor payment recorded",[b.vendor,b.billNo,b.pay?.ref].filter(Boolean).join(" · "),cents(b.amount),open);
    }
    for(const inv of invoices){
      if(inv.deleted || inv.status==="void")continue;
      const lines=(inv.lines||[]).filter(l=>l.propertyId===id);
      if(!lines.length)continue;
      add(inv.date,"Owner invoice · "+inv.no,inv.status+" · this property's lines incl. fees",
        lines.reduce((n,l)=>n+cents(l.amount)+cents(l.fee||0),0),()=>invoiceOpen(inv.id));
    }
    return events.sort((a,b)=>b.date.localeCompare(a.date));
  }
  function timeline(v,p){
    const panel=elm("details","card ri-history"), summary=elm("summary","");
    summary.textContent="Financial timeline · "+p.name;
    panel.append(summary);v.append(panel);
    panel.ontoggle=()=>{
      if(!panel.open || panel.children.length>1)return;
      try{
        const pm=pmState(), events=timelineData(p.id,Object.values(pm.rows),billList(),invList(),pm.meta);
        const search=elm("input",""), list=elm("div",""), note=elm("p",""), more=elm("button","btn sm");
        search.type="search";search.placeholder="Filter date, vendor, reference or amount";search.setAttribute("aria-label","Search property history");
        note.textContent="Month-only dates identify the statement period. Related events can show the same expense at different stages.";
        more.type="button";more.textContent="Show more";
        panel.append(note,search,list,more);
        let limit=8;
        function draw(){
          const found=events.filter(e=>matches(search.value,[e.date,e.title,e.detail],e.amount));
          list.replaceChildren();
          if(!found.length)list.textContent="No matching records";
          for(const e of found.slice(0,limit)){
            const btn=elm("button","ri-event");btn.type="button";btn.onclick=e.open;
            const date=elm("span",""), desc=elm("span",""), amt=elm("b","num");
            date.textContent=e.date||"Date unknown";desc.textContent=e.title+" · "+e.detail;amt.textContent=money(e.amount);
            btn.append(date,desc,amt);list.append(btn);
          }
          more.hidden=found.length<=limit;
        }
        search.oninput=()=>{limit=8;draw();};more.onclick=()=>{limit+=15;draw();};draw();
      }catch(err){console.warn("Timeline unavailable",err);panel.append("History unavailable. See the property records below.");}
    };
  }
  function matches(q,fields,amount){
    const hay=fields.filter(Boolean).join(" ").toLowerCase();
    return q.trim().toLowerCase().split(/\s+/).every(word=>{
      if(!word)return true;
      if(/^\$?\d[\d,]*(?:\.\d{1,2})?$/.test(word)){
        const same=Number.isSafeInteger(amount) && cents(word.replace(/[$,]/g,""))===amount;
        if(/[.$,]/.test(word))return same;
        return same || hay.includes(word);
      }
      return hay.includes(word);
    });
  }
  function search(q,push){
    if(q.length<2 || S.ui.mode!=="pm")return;
    const prop=id=>pmProp(id)?.name||"";
    let bills=0, invoices=0, payouts=0;
    for(const b of billList()){
      if(bills>=6)break;
      if(b.deleted||b.status==="void"||b.movedTo)continue;
      const n=cents(b.amount), label=prop(b.propertyId);
      if(!matches(q,[label,b.vendor,b.billNo,b.memo,b.pay?.ref,b.date],n))continue;
      push("Rental bills","receipt",b.vendor||"Bill",[b.billNo,label,b.status].filter(Boolean).join(" · "),money(n),()=>billOpen(b.id));bills++;
    }
    for(const inv of invList()){
      if(invoices>=5)break;
      if(inv.deleted||inv.status==="void")continue;
      const n=invTotals(inv).totalC, owner=ownerLabel(ownerById(inv.ownerId));
      if(!matches(q,[inv.no,owner,inv.date,...inv.lines.map(l=>prop(l.propertyId))],n))continue;
      push("Owner invoices","file",inv.no,[owner,inv.status].join(" · "),money(n),()=>invoiceOpen(inv.id));invoices++;
    }
    for(const r of Object.values(pmState().rows)){
      if(payouts>=6)break;
      const po=r.paidOut;
      if(r.deleted||r.detailOnly||!po||!po.ref||!prop(r.propertyId))continue;
      const amount=po.amount==null || po.amount==="" ? null : cents(po.amount);
      if(!matches(q,[po.ref,po.date,prop(r.propertyId),r.month],amount))continue;
      push("Recorded payouts","card",prop(r.propertyId),r.month+" · "+po.ref,money(amount),()=>monthOpen(r.propertyId,r.month));payouts++;
    }
  }
  return {incomeSummary,cashCheck,cash,tasks,timelineData,timeline,matches,search};
})();
