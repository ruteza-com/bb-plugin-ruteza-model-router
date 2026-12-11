import {access,writeFile,rename} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {join,delimiter} from 'node:path';
import {homedir} from 'node:os';
import {launcherSource} from './launcher-source';
export async function resolveExecutable(name:string){
 const candidates=[...(process.env.PATH??'').split(delimiter),join(homedir(),'.local','bin'),'/usr/local/bin','/opt/homebrew/bin'];
 for(const dir of candidates.filter(Boolean)){const path=join(dir,process.platform==='win32'?name+'.exe':name);try{await access(path,constants.X_OK);return path;}catch{}}
 return null;
}

import type {BbPluginApi} from '@get-bb/plugin-sdk';
import type {MainReport} from './main-report';
import {optimizeMainRequest} from './compact-main';
const limit=4*1024*1024;
export async function inspectableBody(req:Request){
 if(!req.body)return {body:undefined as Uint8Array|ReadableStream<Uint8Array>|undefined,raw:null as Uint8Array|null};
 const reader=req.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 while(true){const next=await reader.read();if(next.done){const raw=new Uint8Array(size);let offset=0;for(const c of chunks){raw.set(c,offset);offset+=c.length;}return {body:raw,raw};}chunks.push(next.value);size+=next.value.length;if(size>limit){let offset=0;return {raw:null,body:new ReadableStream<Uint8Array>({async pull(controller){if(offset<chunks.length){controller.enqueue(chunks[offset++]);return;}try{const part=await reader.read();if(part.done)controller.close();else controller.enqueue(part.value);}catch(e){controller.error(e);}},cancel:()=>reader.cancel()})};}}
}
export function registerMainRelay(bb:BbPluginApi,enabled:()=>Promise<boolean>){
 const reports:MainReport[]=[];let warned=false;
 const eligible=async(threadId:string|null)=>!!threadId&&/^thr_[A-Za-z0-9_-]+$/.test(threadId)&&await enabled();
 bb.providers.experimental_contributeEnv('codex',async context=>{
  if(!await eligible(context.threadId))return [];
  // The wrapper stays on this server's primary host; never assign its path remotely.
  if(context.hostId!==(await bb.sdk.system.config()).primaryHostId)return [];
  const [node,codex]=await Promise.all([resolveExecutable('node'),resolveExecutable('codex')]);
  if(!node||!codex){if(!warned){warned=true;bb.log.warn('Оптимизация контекста не включена: нужны Node.js и Codex CLI в PATH. Основной запрос работает штатно.');}return [];}
  const wrapper=join(bb.storage.experimental_directory(),'appserver-wrapper.mjs');
  const temporary=wrapper+'.'+randomUUID()+'.tmp';
  await writeFile(temporary,launcherSource,{encoding:'utf8',mode:0o600});
  await rename(temporary,wrapper);
  return [
   {name:'RUTEZA_BB_CODEX_COMMAND',value:codex,reason:'Установленный движок Codex этого компьютера'},
   {name:'BB_CODEX_BRIDGE_APP_SERVER_COMMAND',value:node,reason:'Очистка заменённых инструкций BB'},
   {name:'BB_CODEX_BRIDGE_APP_SERVER_ARGS',value:JSON.stringify([wrapper,'app-server']),reason:'Штатный движок Codex без изменения его протокола'},
   {name:'RUTEZA_BB_MAIN_PROXY',value:{serverPath:'/api/v1/plugins/ruteza-auto-model/http/main/v1'},reason:'Локальный маршрут перед штатным пулом'},
   {name:'RUTEZA_BB_MAIN_THREAD',value:context.threadId!,reason:'Область чата с автовыбором Рутезы'},
  ];
 });
 const proxy=async(req:Request,path:string)=>{
  const base=new URL(bb.server.loopbackBaseUrl);if(!['127.0.0.1','[::1]','localhost'].includes(base.hostname))throw Error('Маршрут BB должен быть локальным.');
  // Earlier launchers omit the pool header. Ruteza's per-thread bearer has
  // a distinct format. Authentication is still performed by the destination.
  const credential=req.headers.get('x-bb-account-pool-token') ??
    req.headers.get('authorization')?.replace(/^Bearer /i,'') ?? '';
  const scoped=/^thr_[a-zA-Z0-9_-]{1,120}\.[a-zA-Z0-9_-]{43}$/.test(credential);
  const pool=req.headers.get('x-ruteza-bb-pool') ?? (scoped ? 'ruteza-account-router' : 'account-pool');
  if(!['account-pool','ruteza-account-router'].includes(pool))return Response.json({error:'Unsupported account route'},{status:400});
  const headers=new Headers(req.headers);for(const name of ['host','content-length','connection','transfer-encoding','origin','x-ruteza-bb-thread','x-ruteza-bb-pool'])headers.delete(name);
  let body:Uint8Array|ReadableStream<Uint8Array>|undefined;
  if(req.method!=='GET'){
   const read=await inspectableBody(req);body=read.body;const raw=read.raw,threadId=req.headers.get('x-ruteza-bb-thread');
   if(path==='responses'&&raw&&threadId&&await eligible(threadId)){
    try{const parsed=JSON.parse(new TextDecoder().decode(raw)),input=Array.isArray(parsed.input)?parsed.input:[];const roles:MainReport['roles']={},itemTypes:Record<string,number>={};
     for(const item of input){const role=typeof item.role==='string'?item.role:'other';roles[role]??={items:0,chars:0};roles[role].items++;roles[role].chars+=JSON.stringify(item).length;const type=typeof item.type==='string'?item.type:'message';itemTypes[type]=(itemTypes[type]??0)+1;}
     const optimized=optimizeMainRequest(parsed);
     if(Array.isArray(optimized.request.input)){
      body=new TextEncoder().encode(JSON.stringify(optimized.request));
      reports.push({at:Date.now(),threadId,model:typeof parsed.model==='string'?parsed.model:null,inputItems:input.length,instructionsChars:typeof parsed.instructions==='string'?parsed.instructions.length:0,toolsChars:JSON.stringify(parsed.tools??[]).length,inputChars:JSON.stringify(input).length,roles,itemTypes,removedItems:input.length-optimized.request.input.length,savedChars:optimized.stats.savedChars,optimization:optimized.stats});if(reports.length>10)reports.shift();
     }
    }catch{/* Unknown formats pass through unchanged; do not strip arbitrary content. */}
   }
  }
  // Forward existing native authentication to the assigned, allowlisted local pool. No credential file is read here.
  const options:RequestInit&{duplex?:'half'}={method:req.method,headers,body:body as BodyInit|undefined,redirect:'error',signal:req.signal};if(body instanceof ReadableStream)options.duplex='half';
  const upstream=await fetch(new URL('/api/v1/plugins/'+pool+'/http/v1/'+path,base),options);
  const out=new Headers(upstream.headers);for(const name of ['content-length','content-encoding','connection','transfer-encoding'])out.delete(name);
  return new Response(upstream.body,{status:upstream.status,headers:out});
 };
 bb.http.route('POST','/main/v1/responses',c=>proxy(c.req.raw,'responses'));
 bb.http.route('POST','/main/v1/alpha/search',c=>proxy(c.req.raw,'alpha/search'));
 bb.http.route('GET','/main/v1/models',c=>proxy(c.req.raw,'models'));
 return {reports:()=>reports};
}
