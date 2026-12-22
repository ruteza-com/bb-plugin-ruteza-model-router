import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {BbPluginApi} from '@get-bb/plugin-sdk';
import {unavailable,type UsageReport} from './usage';
export const poolCredential=z.object({hostId:z.string().regex(/^[A-Za-z0-9_-]+$/),value:z.string().regex(/^[A-Za-z0-9_-]{43}$/)});
// Called only after explicit local-pool consent in this installation.
// It never reads OAuth account files, creates credentials or stores a token copy.
export async function machinePoolAccess(bb:BbPluginApi,scope?:{threadId:string|null;projectId:string|null}){
 if(scope){
  const plugins=await bb.sdk.plugins.list();
  if(plugins.plugins.some(p=>p.id==='ruteza-account-router'&&p.enabled)){
   const access=await bb.sdk.plugins.callRpc({pluginId:'ruteza-account-router',method:'modelRouterAccess',input:scope,outputSchema:z.object({url:z.string().url(),token:z.string().min(1)})});
   const expected=new URL('/api/v1/plugins/ruteza-account-router/http/v1/responses',bb.server.loopbackBaseUrl);
   if(access.url!==expected.href)throw Error('Неверный локальный маршрут Ruteza Account Router.');
   return access;
  }
 }

 const config=await bb.sdk.system.config(),hostId=config.primaryHostId;
 if(!hostId||!/^[A-Za-z0-9_-]+$/.test(hostId))throw Error('Не назначен основной компьютер BB.');
 const base=new URL(bb.server.loopbackBaseUrl);
 if(!['127.0.0.1','[::1]','localhost'].includes(base.hostname)||!['http:','https:'].includes(base.protocol)||base.username||base.password)throw Error('Пул должен находиться на локальном сервере BB.');
 const path=join(bb.server.experimental_dataDir,'plugins','account-pool','files','accounts',`hub-token-${hostId}.json`);
 let credential:z.infer<typeof poolCredential>;
 try{credential=poolCredential.parse(JSON.parse(await readFile(path,'utf8')));}catch{throw Error('Служебный доступ к локальному пулу BB недоступен.');}
 if(credential.hostId!==hostId)throw Error('Служебный доступ пула не соответствует компьютеру BB.');
 return {url:new URL('/api/v1/plugins/account-pool/http/v1/responses',base).href,token:credential.value};
}
export function compactRequest(prompt:string,model:string,effort:string,affinity:string){
 const split=prompt.indexOf('\nDATA=');if(split<0)throw Error('Не сформирован контекст оценки.');
 return {model,instructions:prompt.slice(0,split),reasoning:{effort},store:false as const,stream:true as const,tools:[],prompt_cache_key:'ruteza-router-'+createHash('sha256').update(affinity).digest('hex'),input:[{role:'user',content:[{type:'input_text',text:'DATA='+prompt.slice(split+6)}]}]};
}
export function responseUsage(raw:unknown):UsageReport{
 const parsed=z.object({input_tokens:z.number().int().nonnegative(),output_tokens:z.number().int().nonnegative(),total_tokens:z.number().int().nonnegative(),input_tokens_details:z.object({cached_tokens:z.number().int().nonnegative()}).optional(),output_tokens_details:z.object({reasoning_tokens:z.number().int().nonnegative()}).optional()}).safeParse(raw);
 if(!parsed.success)return unavailable();const u=parsed.data;
 return {coverage:'turn',counts:{inputTokens:u.input_tokens,cachedInputTokens:u.input_tokens_details?.cached_tokens??0,outputTokens:u.output_tokens,reasoningOutputTokens:u.output_tokens_details?.reasoning_tokens??0,totalTokens:u.total_tokens}};
}
export function completedResult(event:unknown){
 const parsed=z.object({type:z.literal('response.completed'),response:z.object({status:z.literal('completed'),usage:z.unknown().optional(),output:z.array(z.object({type:z.string(),content:z.array(z.object({type:z.string(),text:z.string().optional()})).optional()}))})}).safeParse(event);
 if(!parsed.success)throw Error('Пул не вернул завершённый ответ оценщика.');const r=parsed.data.response;
 if(r.output.some(x=>!['message','reasoning'].includes(x.type)))throw Error('Оценщик запросил инструмент. Решение отклонено.');
 const output=r.output.filter(x=>x.type==='message').flatMap(x=>x.content??[]).filter(x=>x.type==='output_text').map(x=>x.text??'').join('');
 if(!output)throw Error('Пул не вернул текст решения.');return {output,usage:responseUsage(r.usage)};
}
export async function readCompactResponse(response:Response,signal:AbortSignal){
 if(!response.ok){
  const poolError=response.headers.get('x-ruteza-pool-error');
  await response.body?.cancel().catch(()=>{});
  if(poolError==='pool_no_connected_accounts')throw Error('Нет подключённых аккаунтов в пуле проекта. Войдите снова или подключите аккаунт в Ruteza Account Router. Черновик сохранён.');
  if(poolError==='pool_rate_limited')throw Error('Доступные аккаунты пула достигли лимита. Проверьте лимиты в Ruteza Account Router. Черновик сохранён.');
  if(response.status===429)throw Error('Нет доступных аккаунтов в пуле проекта. Проверьте вход и лимиты в Ruteza Account Router. Черновик сохранён.');
  if(response.status===401 || response.status===403)throw Error('Не удалось подтвердить доступ к пулу. Проверьте подключение в Ruteza Account Router. Черновик сохранён.');
  throw Error('Не удалось получить ответ от пула для выбора модели. Попробуйте ещё раз. Черновик сохранён.');
 }
 if(!response.body)throw Error('Пул BB не передал ответ.');
 const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',data:string[]=[],size=0;
 function block(){if(!data.length)return null;const raw=data.join('\n');data=[];if(raw==='[DONE]')return null;let event;try{event=JSON.parse(raw);}catch{throw Error('Повреждён ответ оценщика.');}if(event?.type==='response.completed')return completedResult(event);if(['response.failed','response.incomplete','error'].includes(event?.type))throw Error('Оценка не завершена. Основной запрос не отправлен.');return null;}
 try{while(true){if(signal.aborted)throw Error('Оценка отменена.');const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>2*1024*1024)throw Error('Ответ оценщика превысил допустимый размер.');buffer+=decoder.decode(part.value,{stream:true});let newline;while((newline=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,newline).replace(/\r$/,'');buffer=buffer.slice(newline+1);if(line===''){const result=block();if(result)return result;}else if(line.startsWith('data:'))data.push(line.slice(5).replace(/^ /,''));}}
  if(buffer.startsWith('data:'))data.push(buffer.slice(5).trimStart());const result=block();if(result)return result;throw Error('Соединение прервано до завершения оценки.');
 }finally{await reader.cancel().catch(()=>{});}
}
export async function compactEvaluate(bb:BbPluginApi,prompt:string,model:string,effort:string,affinity:string,signal:AbortSignal,scope?:{threadId:string|null;projectId:string|null}){
 const access=await machinePoolAccess(bb,scope);if(signal.aborted)throw Error('Оценка отменена.');
 const response=await fetch(access.url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','Accept':'text/event-stream','x-bb-account-pool-token':access.token},body:JSON.stringify(compactRequest(prompt,model,effort,affinity)),signal});
 return readCompactResponse(response,signal);
}
