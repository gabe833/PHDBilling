// Read-only projections. Keep temporary filters out of shared documents.
window.rentalReview = (() => {
  "use strict";
  const preferences = new Map();
  function recovery(b, links, ctx){
    const result = (label,rank=1) => ({label,rank});
    const invoice = b.invoiceId && ctx.invoice(b.invoiceId);
    const charged = b.charged?.month;
    const ownerLines = links.filter(x => x.item.payer !== "tenant");
    if(ownerLines.length > 1 || (invoice && invoice.status !== "void" && (charged || ownerLines.length)))
      return result("Check for more than one owner charge",0);
    if(b.recover === "tenant"){
      if(ownerLines.length || charged) return result("Check owner and tenant charges",0);
      const charge = links.find(x => x.item.tenantCharge)?.item.tenantCharge;
      return !charge ? result("Check tenant charge",0) : charge.how === "credit"
        ? result("Move-out credit applied",2) : result("Tenant charged · verify collection");
    }
    if(charged && ownerLines.some(x => x.row.month !== charged || x.row.propertyId !== b.propertyId || ctx.cents(x.item.amount) !== ctx.cents(b.amount))) return result("Check statement against linked deduction",0);
    if(charged) return result("Recorded on "+charged+" statement",2);
    if(b.recover === "invoice" || b.invoiceId){
      if(!invoice || invoice.deleted || invoice.status === "void") return result("Check missing or void owner invoice",0);
      const lines = (invoice.lines || []).filter(l => l.billId === b.id);
      if(lines.length !== 1 || lines[0].propertyId !== b.propertyId || ctx.cents(lines[0].amount) !== ctx.cents(b.amount))
        return result("Verify invoice line, property and amount",0);
      if(invoice.status === "paid") return result("Owner invoice paid",2);
      return result(invoice.status === "draft" ? "Invoice still in draft" : "Verify owner invoice balance");
    }
    if(b.recover !== "deduct") return result("Confirm who covers this cost",0);
    if(b.deduct?.waiting && !ownerLines.length) return result("Waiting for "+b.deduct.month+" statement");
    const line = ownerLines[0];
    if(!line) return result("No linked deduction · check statement",0);
    const {row,item} = line;
    if(row.propertyId !== b.propertyId || (b.deduct?.month && row.month !== b.deduct.month) ||
       ctx.cents(item.amount) !== ctx.cents(b.amount)) return result("Check property, period or amount",0);
    const calc = ctx.calc(row);
    if(!calc || !calc.recv || calc.payoutC < 0 || (row.adjustments || []).some(a => a.carryOut))
      return result("Check rent coverage and carry-forward",0);
    if(!row.paidOut) return result("Linked to "+row.month+" · verify deduction");
    if(row.paidOut.pending || row.paidOut.scheduled) return result("Awaiting payout settlement");
    return result("Linked to recorded payout · "+row.month,2);
  }

  function expenses(bills,rows,ctx){
    const links = new Map();
    for(const row of rows){
      if(!row || row.deleted || row.detailOnly) continue;
      for(const item of row.repairItems || []){
        if(!item.billId || item.deleted) continue;
        if(!links.has(item.billId)) links.set(item.billId,[]);
        links.get(item.billId).push({item,row});
      }
    }
    return bills.filter(b => b.status === "paid" && !b.deleted && !b.movedTo && b.recover !== "phd")
      .map(b => ({b,...recovery(b,links.get(b.id) || [],ctx)}));
  }

  function closeReasons(calc,status,statement){
    const reasons = calc.flags.filter(f => f.level === "warn").map(f => f.text || "Review month warning");
    if(calc.dueNowC > calc.recv) reasons.push("Rent short "+usd(calc.dueNowC-calc.recv));
    if(calc.payoutC < 0) reasons.push("Check balance carried forward");
    if(status.k === "held") reasons.push("Payout held");
    else if(status.k === "sched") reasons.push("Payout pending");
    else if(status.k === "owed") reasons.push("Payout outstanding");
    if(statement) reasons.push(statement);
    return [...new Set(reasons)];
  }

  function closing(m){
    const candidates = stmtCandidates(m);

    const states = new Map();
    for(const x of candidates){
      if(states.has(x.p.id)) continue;
      const group = stmtGroupFor(m,x,candidates);
      const review = stmtReview(m,group);
      for(const y of group){
        const why = y.done?.state === "sent" ? "" : y.why || (!review ? "Statement unreviewed" :
          review.needsDeliveryReview ? "Verify recipients" : review.stale ? "Statement changed" : "Reviewed · not sent");
        states.set(y.p.id,why);
      }
    }
    return pmMonthRows(m).filter(x => !x.row.detailOnly).map(({row,prop}) => {
      const calc = pmCalc(row,prop), status = pmPayoutState(prop,m,row);
      const reasons = closeReasons(calc,status,states.has(prop.id) ? states.get(prop.id) : "Check statement");
      return {title:prop.name,detail:reasons.join(" · ") || "No open checks",rank:reasons.length ? 1 : 2,
        tag:reasons.length ? reasons.length+(reasons.length===1?" check":" checks") : "Checked",
        open:()=>pmRowSheet(m,prop.id), action:"View month"};
    });
  }

  function costRows(){
    const ctx = {invoice:invById,cents,calc:r=>{const p=pmProp(r.propertyId);return p && pmCalc(r,p);}};
    return expenses(billList(),Object.values(pmState().rows),ctx).map(({b,label,rank})=>{
      const p=pmProp(b.propertyId), day=b.pay?.date || b.date;
      const age=day ? PMCore.dayNum(todayISO())-PMCore.dayNum(day) : NaN;
      const timing=Number.isFinite(age) && age>=0 ? age+"d since "+(b.pay?.date ? "payment":"bill") : "";
      return {title:[b.vendor || "Vendor",p?.name,b.billNo].filter(Boolean).join(" · "),
        detail:[label,timing,b.memo].filter(Boolean).join(" · "),rank,tag:usd(cents(b.amount)),
        age:Number.isFinite(age) ? age : -1,open:()=>billSheet(b.id),action:"View bill"};
    });
  }

  function exceptions(){
    const alerts=finExceptions().filter(x=>!x.ack && x.tier!=="notice").map(x=>({
      title:x.title,detail:x.detail,rank:x.tier==="critical"?0:1,tag:x.tier==="critical"?"Priority":"Review",
      action:x.actLabel || "Review",open:x.act || (()=>go("money"))
    }));
    for(const b of billList()){
      if(b.status!=="open" || b.movedTo) continue;
      const d=billDays(b.due);
      if(d!=null) continue; // Dated overdue bills already have a Money alert.
      alerts.push({title:[b.vendor,pmProp(b.propertyId)?.name,b.billNo].filter(Boolean).join(" · ") || "Vendor bill",
        detail:"Needs a due date",tag:usd(cents(b.amount)),rank:1,
        action:"View bill",open:()=>billSheet(b.id)});
    }
    return alerts;
  }

  function mount(v,m,monthPage=false){
    try{
      const key=monthPage?"month":"today";
      const pref=preferences.get(key) || {tab:monthPage?"close":"alerts",query:"",all:false,limit:5};
      preferences.set(key,pref);
      const panel=document.createElement("section");
      panel.className="card rental-review";
      const sections=monthPage ? [["close","Month checks",closing]] :
        [["alerts","Exceptions",exceptions],["cost","Expense recovery",costRows],["close","Month checks",closing]];
      if(!monthPage && window.rentalInsights && typeof Cloud!=="undefined" && Cloud?.email && typeof tkSheet==="function"){
        sections.push(["mine","My tasks",()=>window.rentalInsights.tasks(S.tasks,Cloud.email,todayISO())]);
      }
      if(!sections.some(([id])=>id===pref.tab)) pref.tab=sections[0][0];
      const data=new Map();
      for(const [id,name,fn] of sections){
        try{ data.set(id,fn(m).sort((a,b)=>a.rank-b.rank || (b.age||0)-(a.age||0))); }
        catch(error){console.warn(name,error);data.set(id,null);}
      }
      const count=id=>data.get(id)?.filter(x=>x.rank<2).length ?? "!";
      panel.innerHTML='<div class="rr-head"><strong>Rental review</strong><div class="rr-tabs"></div></div>'+
        '<div class="rr-tools"><div class="rr-desc"></div><label><input type="checkbox"> Include checked</label>'+
        '<input type="search" aria-label="Search rental review" placeholder="Search this list"></div>'+
        '<div class="rr-list"></div><div class="rr-foot"><span aria-live="polite"></span><button type="button" class="btn sm">Show more</button></div>';
      const find=s=>panel.querySelector(s), list=find(".rr-list"), search=find('[type="search"]'), check=find('[type="checkbox"]');
      const more=find(".rr-foot button"), tabs=find(".rr-tabs");
      function draw(){
        const rows=data.get(pref.tab);
        const query=pref.query.trim().toLowerCase();
        const results=(rows || []).filter(x=>(pref.all || x.rank<2) && [x.title,x.detail,x.tag].join(" ").toLowerCase().includes(query));
        const visible=results.slice(0,pref.limit);
        find(".rr-desc").textContent=pref.tab==="mine" ? "Open tasks assigned to you, earliest due first." : pref.tab==="cost" ? "All paid rental bills eligible for recovery. Amounts are vendor costs, not balances owed." :
          pref.tab==="alerts" ? "Open money alerts and overdue or undated bills across periods." :
          monthLabel(m)+" · "+(pmState().meta[m]?.closed?"Closed period · ":"")+"Rent, payout and statement checks by rental.";
        check.parentElement.hidden=pref.tab==="alerts" || pref.tab==="mine";
        check.checked=pref.all;
        for(const button of tabs.children)button.setAttribute("aria-pressed",String(button.dataset.id===pref.tab));
        list.replaceChildren();
        for(const x of visible){
          const row=document.createElement("div");row.className="rr-row";
          row.innerHTML='<div><b></b><small></small></div><span class="num"></span><button type="button" class="btn sm"></button>';
          row.querySelector("b").textContent=x.title;row.querySelector("small").textContent=x.detail;
          row.querySelector("span").textContent=x.tag;
          row.dataset.rank=x.rank;
          const btn=row.querySelector("button");btn.textContent=x.action;btn.onclick=x.open;
          list.append(row);
        }
        find(".rr-foot span").textContent=!rows ? "Review unavailable. Use the original pages below." :
          !rows.length && pref.tab==="close" ? "No month rows available." :
          results.length ? visible.length+" of "+results.length+" shown" : query ? "No matches" : "No open items in this list";
        more.hidden=visible.length>=results.length;
      }
      for(const [id,name] of sections){
        const button=document.createElement("button");
        button.type="button";button.dataset.id=id;button.textContent=name+" · "+count(id);
        button.onclick=()=>{pref.tab=id;pref.limit=5;search.value=pref.query="";pref.all=false;draw();};
        tabs.append(button);
      }
      more.onclick=()=>{pref.limit+=10;draw();};
      search.value=pref.query;
      search.oninput=()=>{pref.query=search.value;pref.limit=5;draw();};
      check.onchange=()=>{pref.all=check.checked;pref.limit=5;draw();};
      const critical=data.get("alerts")?.filter(r=>r.rank===0).length;
      if(critical){
        const priority=find(".rr-head strong");
        priority.textContent+=" · "+critical+" priority";
        priority.style.color="var(--red)";
      }
      draw();v.append(panel);
      return !!data.get("alerts");
    }catch(error){ console.warn("Rental review unavailable",error); }
  }
  return {mount,expenses,closeReasons};
})();
