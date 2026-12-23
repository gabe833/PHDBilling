// Read-only dashboard projections. All dates are ISO calendar dates.
window.officeReview = (() => {
  "use strict";
  const sum = (list,fn) => list.reduce((n,x)=>n+fn(x),0);
  const valid = d => /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
  const shift = (d,n) => new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
  const dayDiff = (a,b) => Math.round((Date.parse(a)-Date.parse(b))/86400000);
  const month = (day,delta) => new Date(Date.UTC(+day.slice(0,4),+day.slice(5,7)-1+delta,1)).toISOString().slice(0,7);
  const eligible = b => b && !b.deleted && !b.movedTo && ["paid","paying","open"].includes(b.status);
  const currency = n => Number.isSafeInteger(n) ? (n<0?"−":"")+usd(Math.abs(n)) : "—";
  const norm = name => String(name||"").trim().toLowerCase().replace(/\s+/g," ");
  const vendorId = b => b.vendorId ? "id:"+b.vendorId : norm(b.vendor) ? "name:"+norm(b.vendor) : "unknown:"+b.id;
  const amount = b => b.amount==null || String(b.amount).trim()==="" || !Number.isFinite(Number(b.amount)) ? null : cents(b.amount);
  function vendorStats(bills,today,days){
    const start=shift(today,1-days), prior=shift(start,-days), by=new Map();
    let missing=0;
    for(const b of bills.filter(eligible)){
      const cost=amount(b), d=b.pay?.date, key=vendorId(b);
      if(cost===null || (b.status==="paid" && (!valid(d)||d>today))){missing++;continue;}
      if(b.status==="paid" && d<prior) continue;
      if(!by.has(key))by.set(key,{name:b.vendor||"Unnamed vendor",paid:0,previous:0,open:0,processing:0,late:0,count:0,rows:[]});
      const x=by.get(key);
      if(b.status==="paid"){
        if(d<start)x.previous+=cost;
        else {x.paid+=cost;x.count++;}
      }else if(b.status==="paying")x.processing+=cost;
      else {x.open+=cost;if(valid(b.due)&&b.due<today)x.late++;}
      x.rows.push(b);
    }
    return {start,prior,missing,rows:[...by.values()].sort((a,b)=>b.paid-a.paid || b.open-a.open || a.name.localeCompare(b.name))};
  }

  function recurring(bills,today){
    const groups=new Map(), months=[-3,-2,-1,0].map(n=>month(today,n));
    for(const b of bills.filter(eligible)){
      if(!valid(b.date)||!b.propertyId||!norm(b.vendor))continue;
      const i=months.indexOf(b.date.slice(0,7));if(i<0)continue;
      const key=JSON.stringify([vendorId(b),b.propertyId,norm(b.category)]);
      if(!groups.has(key))groups.set(key,[[],[],[],[]]);
      groups.get(key)[i].push(b);
    }
    const results=[];
    for(const buckets of groups.values()){
      if(buckets.slice(0,3).some(a=>a.length!==1) || buckets[3].length>1)continue;
      const history=buckets.slice(0,3).map(a=>a[0]), values=history.map(amount);
      if(!values.every(v=>v>0))continue;
      const usual=values.slice().sort((a,b)=>a-b)[1];
      if(values.some(v=>Math.abs(v-usual)*100>usual*10))continue;
      const days=history.map(b=>+b.date.slice(-2));
      if(Math.max(...days)-Math.min(...days)>7)continue;
      const before=history[2], current=buckets[3][0];
      const expected=months[3]+"-"+String(Math.min(Math.max(...days),+shift(month(today,1)+"-01",-1).slice(-2))).padStart(2,"0");
      if(!current && today>=shift(expected,3))results.push({type:"Check for missing bill",before,history,usual,expected});
      if(current && amount(current)>0 && (amount(current)-usual)*100>=usual*20)
        results.push({type:"Higher than usual",before,current,history,usual,expected});
    }
    return results.sort((a,b)=>a.expected.localeCompare(b.expected));
  }

  const states={"pending":"Awaiting decision","needs-bank":"Needs bank details","nickel-approval":"Approve in Nickel",
    "approving":"Processing","paying":"Payment underway","failed":"Failed","changed":"Changed","declined":"Declined"};
  function approvals(cards,today){
    const out=[], counts=new Map();
    for(const card of cards){
      if(card.expired || card.status!=="open")continue;
      for(const item of card.items||[]){
        if(!Object.hasOwn(states,item.state))continue;
        const d=String(card.createdAt||"").slice(0,10), age=valid(d)?Math.max(0,dayDiff(today,d)):null;
        const key=item.billId;
        if(key)counts.set(key,(counts.get(key)||0)+1);
        out.push({card,item,age,label:states[item.state],late:valid(item.due)&&item.due<today});
      }
    }
    for(const x of out)x.duplicate=(counts.get(x.item.billId)||0)>1;
    return out.sort((a,b)=>Number(b.duplicate)-Number(a.duplicate)||Number(b.late)-Number(a.late)||(b.age??-1)-(a.age??-1));
  }

  function forecast(unpaid,obligations,today,terms){
    const rows=[];
    for(const x of unpaid){
      const due=x.reg.nickel?.outstandingC ?? x.inv.totalC;
      if(x.reg.paid || !Number.isSafeInteger(due) || due<=0)continue;
      rows.push({project:x.p,kind:"Owner invoice",date:valid(x.reg.dateSent)?shift(x.reg.dateSent,terms):"",amount:due,
        detail:x.unit.name+" · #"+x.inv.no,record:x});
    }
    for(const x of obligations){
      if(x.kind!=="txn" || x.paying || !Number.isSafeInteger(x.amountC) || x.amountC<=0)continue;
      rows.push({project:{id:x.pid,name:x.where},kind:"Vendor bill",date:valid(x.due)?x.due:"",amount:-x.amountC,
        detail:x.vendor+" · "+x.what,record:x});
    }
    for(const row of rows){
      const days=row.date?dayDiff(row.date,today):null;
      row.band=days===null?"No due date":days<0?"Before today":days<7?"Next 7 days":days<30?"Days 8–30":"Later";
    }
    return rows.sort((a,b)=>(a.date||"9999").localeCompare(b.date||"9999"));
  }

  // Every result links to a source record or an existing approval card.
  function element(tag,cls,content){
    const n=document.createElement(tag);if(cls)n.className=cls;
    if(content!=null)n.textContent=content;return n;
  }
  function button(label,fn){
    const b=element("button","btn sm",label);b.type="button";b.onclick=fn;return b;
  }
  function openBill(b){
    const live=billById(b.id);
    if(!eligible(live))return toast("This bill has changed. Refresh the list.");
    billSheet(b.id);
  }
  function shell(v,title,subtitle,options,draw,expanded=false){
    const panel=element("details","card or-review"), heading=element("summary","",title);
    const info=element("p","",subtitle), tools=element("div","or-controls"), body=element("div","or-content");
    const select=element("select"), query=element("input");
    select.setAttribute("aria-label",title+" filter");query.type="search";query.placeholder="Search this review";query.setAttribute("aria-label","Search "+title);
    for(const [value,label] of options){const option=element("option","",label);option.value=value;select.append(option);}
    tools.append(select,query);panel.append(heading,info,tools,body);
    function renderReview(){
      try{
        const filter=norm(query.value);
        const matches=(...fields)=>norm(fields.join(" ")).includes(filter);
        body.replaceChildren();
        draw(body,select.value,matches);
      }catch(err){body.textContent="Review unavailable. The original records are below.";console.warn(title,err);}
    }
    select.onchange=query.oninput=renderReview;panel.open=expanded;renderReview();v.append(panel);
  }
  function line(body,label,note,value,action){
    const row=element("div","or-line"), txt=element("div");
    txt.append(element("strong","",label),element("small","",note));row.append(txt,element("b","num",value));
    if(action)row.append(action);body.append(row);return row;
  }
  function billLinks(rows){
    const d=element("details","or-sources");d.append(element("summary","",rows.length+" bills"));
    for(const b of rows)d.append(button([b.billNo||b.date,b.status,currency(amount(b))].join(" · "),()=>openBill(b)));
    return d;
  }
  function vendors(v){
    shell(v,"Rental vendor spending","Paid totals use payment dates. Open and processing amounts cover all dates. The comparison uses the preceding period of equal length.",
      [30,90,365].map(n=>[n,"Last "+n+" days"]),(body,n,match)=>{
        const report=vendorStats(billList(),todayISO(),Number(n));
        const rows=report.rows.filter(r=>match(r.name,...r.rows.flatMap(b=>[b.billNo,b.memo,pmProp(b.propertyId)?.name])));
        body.append(element("p","or-summary",rows.length+" vendors  ·  "+currency(sum(rows,r=>r.paid))+" paid  ·  "+currency(sum(rows,r=>r.open))+" open  ·  "+currency(sum(rows,r=>r.processing))+" processing"));
        if(report.missing)body.append(element("p","or-alert",report.missing+" bills excluded from the report for missing amounts or unusable payment dates."));
        for(const r of rows){
          const note=[r.count+" paid","Prior "+currency(r.previous),"Open "+currency(r.open),"Processing "+currency(r.processing),r.late?r.late+" overdue":""].filter(Boolean).join(" · ");
          line(body,r.name,note,currency(r.paid),billLinks(r.rows));
        }
      });
  }
  function patterns(v){
    const list=recurring(billList(),todayISO());
    shell(v,"Recurring bill checks · "+list.length,"One bill per month for the same vendor, property and category in each of the last three months. Review a gap after three days or an increase of 20% or more. No bills are created.",
      [["all","All patterns"],["missing","Possible gaps"],["higher","Increases"]],(body,filter,match)=>{
        const rows=list.filter(x=>(filter==="all" || (x.current?"higher":"missing")===filter) && match(x.before.vendor,x.before.category,pmProp(x.before.propertyId)?.name));
        if(!rows.length)body.append(element("p","","No matching patterns."));
        for(const x of rows){
          const b=x.before, name=[b.vendor,pmProp(b.propertyId)?.name,b.category].filter(Boolean).join(" · ");
          line(body,name,x.type+" · usual "+currency(x.usual)+(x.current?"":" · expected around "+x.expected),
            x.current?currency(amount(x.current)):"Check records",billLinks(x.history.concat(x.current||[])));
        }
      });
  }
  function approvalPanel(v,cards){
    const rows=approvals(cards,todayISO());
    if(!rows.length)return;
    shell(v,"Approval follow-up · "+rows.length+" lines","Open cards only. Repeated bill references are flagged for review. Use the original card below to take action.",
      [["all","All open lines"],["repeat","Repeated references"],...Object.entries(states)],(body,filter,match)=>{
        const items=rows.filter(x=>(filter==="all" || (filter==="repeat"?x.duplicate:x.item.state===filter)) &&
          match(x.item.vendor,x.item.property,x.item.memo,apvWho(x.card),x.label));
        if(!items.length)body.append(element("p","","No matching approval lines."));
        for(const x of items){
          const jump=()=>{const target=Array.from(v.querySelectorAll("[data-apv]")).find(n=>n.dataset.apv===x.card.id);
            if(target){target.scrollIntoView({block:"center"});target.tabIndex=-1;target.focus({preventScroll:true});}};
          const note=[x.label,apvWho(x.card),x.age!=null?x.age+"d on card":"",x.item.due?"Due "+x.item.due:"",x.duplicate?"Repeated bill reference":""].filter(Boolean);
          const r=line(body,[x.item.vendor,x.item.property].filter(Boolean).join(" · "),note.join(" · "),currency(x.item.amountC),button("Find card",jump));
          if(x.duplicate || x.late || x.item.state==="failed")r.classList.add("or-alert");
        }
      },true);
  }
  function outlook(v){
    shell(v,"Project cash outlook","Planning scenario for sent, unpaid invoices and open project vendor bills. Uses Nickel outstanding balances when available, otherwise invoice totals. Receipt dates assume the chosen days after sending. Overdue, later and undated amounts are outside the 30-day estimate.",
      [14,30,45,60].map(n=>[n,"Owner pays in "+n+" days"]),(body,terms,match)=>{
        const rows=forecast(bizUnpaid(),unpaidAll("projects"),todayISO(),Number(terms)).filter(r=>match(r.project.name,r.detail,r.kind));
        const soon=rows.filter(r=>r.band==="Next 7 days" || r.band==="Days 8–30");
        body.append(element("p","or-summary","Next 30 days · "+currency(sum(soon,x=>Math.max(0,x.amount)))+" estimated in · "+currency(sum(soon,x=>Math.max(0,-x.amount)))+" due out · "+currency(sum(soon,x=>x.amount))+" net"));
        if(!rows.length)body.append(element("p","","No matching open items."));
        for(const band of ["Before today","Next 7 days","Days 8–30","Later","No due date"]){
          const subset=rows.filter(x=>x.band===band);if(!subset.length)continue;
          body.append(element("h4","",band));
          for(const x of subset){
            const jump=()=>{if(x.amount>0){
                go("invoices",x.project.id);
                S.ui.unit=x.record.unit.id; S.ui.open=S.ui.open||{};
                S.ui.open[x.record.unit.id+"|"+x.record.inv.no]=true;render();
              }
              else{go("txns",x.project.id);openSheet(x.record.id);}};
            line(body,x.project.name,[x.kind,x.date,x.detail].filter(Boolean).join(" · "),currency(x.amount),button("View",jump));
          }
        }
      });
  }
  function quick(v,mode){
    const box=element("div","or-quick"), bar=element("div","or-shortcuts"), slot=element("div","");
    const isPM=mode==="pm";
    const options=isPM ? [["patterns","Recurring bills"],["vendors","Vendor spending"]] : [["outlook","Cash outlook"]];
    let active="";
    for(const [key,name] of options){
      const choice=button(name,()=>{
        slot.replaceChildren();
        active=active===key?"":key;
        for(const b of bar.querySelectorAll("[aria-pressed]")) b.setAttribute("aria-pressed","false");
        if(!active)return;
        choice.setAttribute("aria-pressed","true");
        show(key,slot);
        if(slot.firstElementChild)slot.firstElementChild.open=true;
        else slot.textContent="Review unavailable.";
      });
      choice.setAttribute("aria-pressed","false");bar.append(choice);
    }
    bar.append(button("Approval cards",()=>go("approvals")));
    box.append(bar,slot);v.append(box);
  }
  function show(which,...args){
    try{({vendors,patterns,approvalPanel,outlook,quick})[which](...args);}
    catch(err){console.warn("Review unavailable",which,err);}
  }
  return {show,forecast,approvals,vendorStats,recurring};
})();
