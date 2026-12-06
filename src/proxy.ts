import { NextRequest, NextResponse } from 'next/server';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { policy } from '@/lib/security/gateway-policy';

export const config={matcher:['/api/:path*']};
const equal=(a:string,b:string)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
export async function proxy(req:NextRequest){
 const route=req.nextUrl.pathname, method=req.method, id=randomUUID(), rule=policy(route,method);
 const reject=(status:number,code:string)=>{console.warn(JSON.stringify({event:'kyra_api_guard',request_id:id,route:rule?route:'unknown',status,code}));return NextResponse.json({error:code,request_id:id},{status,headers:{'Cache-Control':'no-store','X-Kyra-Request-Id':id,...(status===429?{'Retry-After':'60'}:{})}});};
 if(!rule)return reject(404,'ROUTE_NOT_ALLOWED');
 const origin=req.headers.get('origin');
 if(origin){try{const u=new URL(origin);if(u.origin!==req.nextUrl.origin&&!(u.protocol==='https:'&&u.host===req.headers.get('host')))return reject(403,'ORIGIN_DENIED');}catch{return reject(403,'ORIGIN_DENIED');}}
 if(req.headers.get('sec-fetch-site')==='cross-site')return reject(403,'CROSS_SITE_DENIED');
 const length=req.headers.get('content-length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>rule.bytes))return reject(413,'BODY_TOO_LARGE');
 const secret=(process.env.SUPABASE_SECRET_KEY??process.env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()?.replace(/\/+$/,'');
 const pub=(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY??process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)?.trim();
 if(!secret||!url||!pub)return reject(503,'SECURITY_CONFIG_UNAVAILABLE');
 const auth=req.headers.get('authorization')??'';
 if(auth.length>9000)return reject(401,'AUTH_REQUIRED');
 const digest=(s:string)=>createHmac('sha256',secret).update(s).digest('hex');
 const rate=async(kind:string,subject:string,limit:number,global:number)=>{
  const headers:Record<string,string>={apikey:secret,'Content-Type':'application/json'};if(secret.startsWith('eyJ'))headers.Authorization='Bearer '+secret;
  const res=await fetch(url+'/rest/v1/rpc/kyra_api_rate_v1',{method:'POST',headers,cache:'no-store',signal:AbortSignal.timeout(5000),body:JSON.stringify({p_route:kind+':'+route,p_subject:digest(subject),p_limit:limit,p_global_limit:global,p_window:60})});
  if(!res.ok)throw Error('rate');const result:unknown=await res.json();if(typeof result!=='boolean')throw Error('rate');return result;
 };
 try{
  // Vercel sets x-vercel-forwarded-for; untrusted/missing IP shares a bucket.
  const ip=process.env.VERCEL==='1'?(req.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()||'unknown'):'local';
  if(!(await rate('edge',ip,rule.limit,rule.global)))return reject(429,'RATE_LIMITED');
  if(rule.kind==='cron'){
   const expected=route.endsWith('/push-dispatch')?process.env.PUSH_DISPATCH_SECRET?.trim():process.env.REMINDER_DISPATCH_SECRET;
   if(!expected||expected.length<32||!equal(auth,'Bearer '+expected))return reject(401,'AUTH_REQUIRED');
  }else if(rule.kind==='user'){
   if(!/^Bearer \S+$/.test(auth))return reject(401,'AUTH_REQUIRED');
   const response=await fetch(url+'/auth/v1/user',{headers:{apikey:pub,Authorization:auth},cache:'no-store',signal:AbortSignal.timeout(5000)});
   if(response.status===401||response.status===403)return reject(401,'AUTH_REQUIRED');if(!response.ok)return reject(503,'AUTH_UNAVAILABLE');
   const user=await response.json();if(typeof user.id!=='string'||user.is_anonymous===true)return reject(401,'AUTH_REQUIRED');
   if(!(await rate('user',user.id,rule.limit,rule.global)))return reject(429,'RATE_LIMITED');
  }
  // Identity/PIN actions retain their existing per-action authentication, cookie and PIN validation.
  const response=NextResponse.next();response.headers.set('Cache-Control','no-store');response.headers.set('X-Kyra-Request-Id',id);return response;
 }catch{return reject(503,'SECURITY_SERVICE_UNAVAILABLE');}
}
