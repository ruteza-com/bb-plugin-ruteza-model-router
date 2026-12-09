import {createHash} from 'node:crypto';
import type {Audit} from './contract';
export const inputHash=(text:string)=>createHash('sha256').update(text.replace(/\s+/gu,' ').trim()).digest('hex');
export type RequestEvent={createdAt:number;data:{requestId:string;execution:{model:string;reasoningLevel:string;serviceTier:string};input:readonly {type:string;text?:string}[]}};
export function bindAudits(audits:Audit[],requests:RequestEvent[]):Audit[]{
 const used=new Set<string>();
 return audits.map(a=>{
  // Dispatch is serialized by BB. Its client/turn/requested event is written
  // just after the hook. Bind the first matching request, never a later answer.
  const match=[...requests].sort((x,y)=>x.createdAt-y.createdAt).find(r=>!used.has(r.data.requestId)&&r.createdAt>=a.at&&r.createdAt<=a.at+5000&&r.data.execution.model===a.execution.model&&r.data.execution.reasoningLevel===a.execution.reasoningLevel&&r.data.execution.serviceTier===a.execution.serviceTier&&(!a.inputHash||inputHash(r.data.input.filter(b=>b.type==='text').map(b=>b.text??'').join(' '))===a.inputHash));
  if(match){used.add(match.data.requestId);return {...a,requestId:match.data.requestId};}
  return a;
 });
}
