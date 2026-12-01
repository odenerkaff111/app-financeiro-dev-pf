// Bank credentials stay inside the hosted Edge Function.
const provider = "https://api.pluggy.ai";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
type Obj = Record<string, any>;
class SyncError extends Error {}
function required(name: string) {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new SyncError("missing_" + name);
  return value;
}
function dayInBrazil(date: Date) {
  return new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(date);
}
async function jsonRequest(url: string, init: RequestInit, operation: string) {
  const response = await fetch(url,{...init,redirect:"error",signal:AbortSignal.timeout(20000)});
  if (!response.ok) throw new SyncError(operation + "_http_" + response.status);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}
function rpc(name: string, args: Obj) {
  const key = required("SUPABASE_SERVICE_ROLE_KEY");
  return jsonRequest(required("SUPABASE_URL") + "/rest/v1/rpc/kyra_pluggy_" + name,{
    method:"POST",headers:{apikey:key,Authorization:"Bearer " + key,"Content-Type":"application/json"},body:JSON.stringify(args)
  },"db_" + name);
}
function idsFromEnv() {
  const text = required("PLUGGY_ITEM_IDS");
  const ids = Array.from(new Set(text.split(/[,;\s]+/).map(s=>s.trim()).filter(Boolean)));
  if (!ids.length || ids.some(x=>!uuid.test(x))) throw new SyncError("invalid_PLUGGY_ITEM_IDS");
  return ids;
}
async function nameKey(value: unknown) {
  if(typeof value!=="string") return null;
  const name=value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z ]/g," ").replace(/\s+/g," ").trim();
  if(name.split(" ").length<2) return null;
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(name));
  return Array.from(new Uint8Array(bytes), n=>n.toString(16).padStart(2,"0")).join("");
}
function counterparty(t: Obj) {
  if(t.operationType!=="PIX" && t.paymentData?.paymentMethod!=="PIX") return null;
  const party=t.type==="DEBIT"?t.paymentData?.receiver:t.paymentData?.payer;
  if(party?.name) return party.name;
  const raw=String(t.description||"");
  if(raw.includes("|")) return raw.split("|").at(-1);
  return raw.match(/^pix (?:enviado|recebido)\s+(.+)$/i)?.[1];
}
async function runSync(run: string, begin: string) {
  const items = idsFromEnv();
  const auth = await jsonRequest(provider+"/auth",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({clientId:required("PLUGGY_CLIENT_ID"),clientSecret:required("PLUGGY_CLIENT_SECRET")})},"pluggy_auth");
  if (!auth?.apiKey) throw new SyncError("no_api_key");
  const get=(path:string,op:string)=>jsonRequest(provider+path,{headers:{"X-API-KEY":auth.apiKey}},op);
  const today=dayInBrazil(new Date());
  // Re-read a rolling window; older history stays available locally.
  const rolling = new Date(Date.parse(today+"T12:00:00Z")-90*86400000).toISOString().slice(0,10);
  begin=begin>rolling?begin:rolling;
  const problems:{item:number,item_id:string,code:string}[]=[];
  let accounts=0, entries=0, investments=0, datedBills=0;
  for (const [index,item] of items.entries()) {
    try {
      const info=await get("/items/"+item,"item");
      if (info.status==="LOGIN_ERROR" || info.status==="OUTDATED" || info.status==="WAITING_USER_INPUT" ||
          (info.consentExpiresAt && Date.parse(info.consentExpiresAt)<Date.now())) throw new SyncError("item_requires_attention");
      let page=1;
      do {
        const list=await get("/accounts?itemId="+item+"&page="+page,"accounts");
        if(!Array.isArray(list?.results) || !list.results.length) throw new SyncError("empty_account_list");
        for(const a of list.results) {
          if(!uuid.test(a.id) || a.itemId!==item) throw new SyncError("account_identity_mismatch");
          if(!["BANK","CREDIT"].includes(a.type)) continue;
          const bills=new Map<string,string>();
          const reports:Obj[]=[];
          if(a.type==="CREDIT") {
            let billPage=1;
            while(true) {
              let b;
              try { b=await get("/bills?accountId="+a.id+"&page="+billPage,"bills"); }
              catch(err) {
                if(err instanceof SyncError && /bills_http_(400|403|404|422)/.test(err.message)) break;
                throw err;
              }
              if(!Array.isArray(b?.results)) throw new SyncError("invalid_bill_page");
              for(const bill of b.results) {
                if(bill.id && bill.dueDate) {
                  const due=bill.dueDate.slice(0,10);
                  bills.set(bill.id,due);
                  reports.push({id:bill.id,due,total:bill.totalAmount,currency:bill.totalAmountCurrencyCode});
                }
              }
              if(!b.totalPages || billPage>=b.totalPages) break;
              billPage++;
            }
          }
          const rows:Obj[]=[];
          let path="/v2/transactions?"+new URLSearchParams({accountId:a.id,dateFrom:begin,dateTo:today});
          const seen=new Set<string>();
          while(path) {
            if(seen.has(path)) throw new SyncError("repeated_cursor");
            seen.add(path);
            const page=await get(path,"transactions");
            if(!Array.isArray(page?.results)) throw new SyncError("invalid_transaction_page");
            for(const t of page.results) {
              if(!t.id || (t.accountId && t.accountId!==a.id) || typeof t.amount!=="number" || !/^\d{4}-\d{2}-\d{2}/.test(t.date)) throw new SyncError("invalid_transaction");
              rows.push({id:t.id,booked:t.date.slice(0,10),direction:t.type,amount:Math.abs(t.amount),label:t.description||t.descriptionRaw||"Lançamento bancário",
                category:t.category,operation:t.operationType||t.paymentData?.paymentMethod,status:t.status,provider_id:t.providerId,
                pix_ref:/^E[0-9A-Z]{31}$/i.test(t.paymentData?.referenceNumber||"")?t.paymentData.referenceNumber.toUpperCase():null,
                peer_key:await nameKey(counterparty(t)),bill_due:bills.get(t.creditCardMetadata?.billId)||null});
            }
            if(page.next && (typeof page.next!=="string" || !page.next.startsWith("?"))) throw new SyncError("invalid_cursor");
            path=page.next?"/v2/transactions"+page.next:"";
          }
          await rpc("save",{p_run:run,p_account:{id:a.id,item,bank:info.connector?.name,name:a.marketingName||a.name,type:a.type,subtype:a.subtype,currency:a.currencyCode,
            owner_key:await nameKey(a.owner),holder:a.owner?.trim().split(/\s+/)[0]||null,balance:a.balance,available:a.creditData?.availableCreditLimit,asof:a.updatedAt||info.lastUpdatedAt},
            p_entries:rows,p_from:begin,p_to:today});
          accounts++; entries+=rows.length;
          if(reports.length) {
            await rpc("products",{p_run:run,p_item:item,p_card:a.id,p_bills:reports,p_assets:null});
            datedBills+=reports.length;
          }
        }
        if(page>=list.totalPages || !list.totalPages) break;
        page++;
      } while(true);
      const assets:Obj[]=[];
      let assetPage=1;
      while(true) {
        const list=await get("/investments?itemId="+item+"&page="+assetPage,"investments");
        if(!Array.isArray(list?.results)) throw new SyncError("invalid_investment_page");
        for(const asset of list.results) {
          if(!uuid.test(asset.id) || asset.itemId!==item || !asset.currencyCode || !asset.name)
            throw new SyncError("invalid_investment_identity");
          if(asset.status==="ACTIVE" && (typeof asset.balance!=="number" || !Number.isFinite(asset.balance)))
            throw new SyncError("invalid_investment_balance");
          assets.push({id:asset.id,title:asset.name,currency:asset.currencyCode,status:asset.status,
            net:asset.balance,basis:asset.amountOriginal,product:asset.subtype||asset.type,valued_on:asset.date?.slice(0,10)});
        }
        if(!list.totalPages || assetPage>=list.totalPages) break;
        assetPage++;
      }
      await rpc("products",{p_run:run,p_item:item,p_assets:assets,p_card:null,p_bills:null});
      investments+=assets.length;
    } catch(e) {
      problems.push({item:index+1,item_id:item,code:e instanceof SyncError?e.message:"provider_or_network_error"});
    }
  }
  return {items:items.length,accounts,entries,investments,datedBills,problems};
}
Deno.serve(async req=>{
  const token=req.headers.get("X-Kyra-Job");
  if(req.method!=="POST" || !token || token.length!==72) return new Response(null,{status:403});
  let run, claimed=false;
  try {
    run=(await req.json()).run;
    if(!uuid.test(run)) return new Response(null,{status:400});
    const begin=await rpc("claim",{p_run:run,p_token:token});
    if(!begin) return new Response(null,{status:403});
    claimed=true;
    const result=await runSync(run,begin);
    await rpc("finish",{p_run:run,p_status:result.problems.length?"partial":"ok",p_detail:result});
    return Response.json({accounts:result.accounts,errors:result.problems.length},{status:result.problems.length?502:200});
  } catch(e) {
    const code=e instanceof SyncError?e.message:"sync_failed";
    if(claimed) await rpc("finish",{p_run:run,p_status:"error",p_detail:{code}}).catch(()=>{});
    return Response.json({code},{status:502});
  }
});
