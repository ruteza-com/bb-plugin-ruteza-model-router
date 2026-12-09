import {z} from 'zod';
export const tokens=z.object({inputTokens:z.number().int().nonnegative(),cachedInputTokens:z.number().int().nonnegative(),outputTokens:z.number().int().nonnegative(),reasoningOutputTokens:z.number().int().nonnegative(),totalTokens:z.number().int().nonnegative()});
export const usageReport=z.object({coverage:z.enum(['turn','last-call','unavailable','none']),counts:tokens.nullable()});
export type UsageReport=z.infer<typeof usageReport>;
export const unavailable=():UsageReport=>({coverage:'unavailable',counts:null});
export const noUsage=():UsageReport=>({coverage:'none',counts:null});
type Event={seq:number;type:string;scope:{kind:string;turnId?:string};data:unknown};
function snapshot(e:Event){const d=e.data as {providerThreadId?:string;tokenUsage?:{last:unknown;total:unknown}};const total=tokens.safeParse(d?.tokenUsage?.total),last=tokens.safeParse(d?.tokenUsage?.last);return d&&typeof d.providerThreadId==='string'&&total.success&&last.success?{providerId:d.providerThreadId,total:total.data,last:last.data}:null;}
export function usageForTurn(events:readonly Event[],turnId:string,wholeSession=false):UsageReport{
 const ordered=[...events].sort((a,b)=>a.seq-b.seq),updates=ordered.filter(e=>e.type==='thread/tokenUsage/updated');
 const current=updates.filter(e=>e.scope.kind==='turn'&&e.scope.turnId===turnId).at(-1);if(!current)return unavailable();const now=snapshot(current);if(!now)return unavailable();
 if(wholeSession)return {coverage:'turn',counts:now.total};
 const start=ordered.find(e=>e.type==='turn/started'&&e.scope.kind==='turn'&&e.scope.turnId===turnId);
 const previous=start?ordered.filter(e=>e.type==='turn/completed'&&e.seq<start.seq&&e.scope.kind==='turn').at(-1):undefined;
 const before=previous?updates.filter(e=>e.seq<start!.seq&&e.scope.kind==='turn'&&e.scope.turnId===previous.scope.turnId).at(-1):undefined;
 const baseline=before?snapshot(before):null;
 const cleared=before&&ordered.some(e=>e.type==='thread/context/cleared'&&e.seq>before.seq&&e.seq<=current.seq);
 if(baseline&&!cleared&&baseline.providerId===now.providerId){
  const delta=Object.fromEntries(Object.keys(now.total).map(k=>[k,now.total[k as keyof typeof now.total]-baseline.total[k as keyof typeof now.total]]));
  const parsed=tokens.safeParse(delta);if(parsed.success)return {coverage:'turn',counts:parsed.data};
 }
 // last is one provider call, not necessarily every call of a tool-using turn.
 return {coverage:'last-call',counts:now.last};
}
export function formatUsage(report:UsageReport|undefined){
 if(!report||report.coverage==='unavailable')return 'Провайдер не передал данные';
 if(report.coverage==='none')return '0 токенов · без запроса к модели';
 return new Intl.NumberFormat('ru-RU').format(report.counts!.totalTokens)+' токенов · '+(report.coverage==='turn'?'за запрос':'последний вызов');
}
