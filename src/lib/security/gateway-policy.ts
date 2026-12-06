export const routes: Record<string, string> = {
 'admin/users':'GET POST PATCH DELETE','ai/settings':'GET PUT','ai/usage':'GET',
 'assistant/batch/confirm':'POST','assistant/batch/prepare':'POST','assistant/batch/status':'GET','assistant/chat':'POST','assistant/confirm':'POST','assistant/family/draft':'DELETE','assistant/family/prepare':'POST','assistant/import/confirm':'POST','assistant/import/preview':'POST','assistant/recommendations':'GET POST','assistant/workspace/attachments':'GET POST DELETE','assistant/workspace/conversations':'GET POST PATCH','assistant/workspace/diagnostics':'GET POST','assistant/workspace/messages':'GET','assistant/workspace/plans':'GET POST DELETE','assistant/workspace/status':'GET','assistant/workspace/turn':'POST','business/export':'GET','business/files':'GET POST','business':'GET POST','push':'GET POST','reminders/dispatch':'POST','reminders/push-dispatch':'POST','security/events':'POST','whatsapp':'GET POST','identity':'POST','device-pin':'POST',
};
export function policy(path: string, method: string) {
 const key=path.slice(5); if(!path.startsWith('/api/') || !Object.hasOwn(routes,key)) return null;
 const methods=routes[key].split(' '); if(!methods.includes(method)) return null;
 const publicRoute=key==='identity'||key==='device-pin'; const cron=key.startsWith('reminders/');
 const expensive=key.startsWith('assistant/')&&method!=='GET';
 return {kind:publicRoute?'public':cron?'cron':'user',limit:publicRoute?20:expensive?20:120,global:publicRoute?180:expensive?200:1200,bytes:key==='business/files'||key==='assistant/workspace/attachments'||key==='assistant/import/preview'?12*1024*1024:2*1024*1024};
}
export function allowedPushEndpoint(value:string) {
 try { const u=new URL(value); return u.protocol==='https:'&&!u.username&&!u.password&&!u.hash&&!u.port&&['web.push.apple.com','fcm.googleapis.com','updates.push.services.mozilla.com','push.services.mozilla.com','wns2-par02p.notify.windows.com','wns2-bl2p.notify.windows.com'].includes(u.hostname); } catch { return false; }
}
export function monthlyResult(cashIn:number,cashOut:number,pendingIn:number,pendingOut:number){return cashIn+pendingIn-cashOut-pendingOut;}
