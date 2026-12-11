import {z} from 'zod';
import {usageReport} from './usage';
import {mainReport} from './main-report';
export const preferences=z.object({model:z.string().min(1),effort:z.string().min(1),speed:z.string().min(1)});
export const decision=z.object({model:z.string(),reasoningLevel:z.string(),serviceTier:z.string(),reason:z.string(),modelAuto:z.boolean(),effortAuto:z.boolean(),method:z.enum(['model','manual','rules']).optional(),routerModel:z.string().optional(),contextMessages:z.number().optional(),contextTruncated:z.boolean().optional(),elapsedMs:z.number().optional(),cached:z.boolean().optional(),routingUsage:usageReport.optional(),preparationUsage:usageReport.optional()});
export const prepareInput=z.object({threadId:z.string().nullable(),projectId:z.string().nullable(),environmentId:z.string().nullable(),composerKey:z.string().max(512).optional()});
export const routeInput=z.object({composerKey:z.string().max(512).optional(),threadId:z.string().nullable(),projectId:z.string().nullable(),providerId:z.literal('codex'),environmentId:z.string().nullable(),text:z.string().max(64000),preferences,attachments:z.array(z.object({name:z.string().max(512),image:z.boolean()})).max(100)}).refine(value=>value.text.trim().length>0||value.attachments.length>0,{message:'Добавьте текст или вложение.'});
export const routeState=z.object({id:z.string(),status:z.enum(['working','done','error','cancelled']),stage:z.string(),decision:decision.nullable(),error:z.string().nullable()});
const audit=z.object({at:z.number(),providerId:z.string(),decision,execution:z.object({model:z.string().nullable(),reasoningLevel:z.string().nullable(),serviceTier:z.string().nullable()}),status:z.string(),inputHash:z.string().optional(),requestId:z.string().optional()});
const label=z.string();
const resource=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('thread'),label,threadId:z.string(),projectId:z.string().optional()}),
 z.object({kind:z.literal('project'),label,projectId:z.string()}),
 z.object({kind:z.literal('section'),label,sectionId:z.string()}),
 z.object({kind:z.literal('path'),label,path:z.string(),source:z.enum(['thread-storage','workspace']),entryKind:z.enum(['directory','file'])}),
 z.object({kind:z.literal('command'),label,name:z.string(),trigger:z.enum(['$','/']),source:z.enum(['command','skill']),origin:z.enum(['builtin','project','user']),argumentHint:z.string().nullable()}),
 z.object({kind:z.literal('attachment'),label,path:z.string()}),
 z.object({kind:z.literal('plugin'),label,pluginId:z.string(),itemId:z.string(),icon:z.string().nullish()}),
]);
const attachment=z.object({path:z.string(),sourceProjectId:z.string().optional(),hostId:z.string().optional()});
const routedInput=z.discriminatedUnion('type',[
 z.object({type:z.literal('text'),text:z.string().max(64000),mentions:z.array(z.object({start:z.number().int().nonnegative(),end:z.number().int().nonnegative(),resource}))}),
 attachment.extend({type:z.literal('localImage')}),
 attachment.extend({type:z.literal('localFile'),name:z.string(),mimeType:z.string().optional(),sizeBytes:z.number().nonnegative().optional()}),
]);
export const contract={
 sendRouted:{
  input:z.object({threadId:z.string(),decision,input:z.array(routedInput).min(1).max(101),permissionMode:z.enum(['accept-edits','auto','full']).optional(),sendAt:z.number().optional()}),
  output:z.object({ok:z.literal(true)}),
 },
 inspectMain:{input:z.null(),output:z.array(mainReport)},
 getPreferences:{input:z.object({key:z.string().max(512)}),output:preferences},
 setPreferences:{input:z.object({key:z.string().max(512),value:preferences}),output:preferences},
 audit:{input:z.object({threadId:z.string()}),output:z.array(audit)},
 recordSubmission:{input:z.object({threadId:z.string(),decision}),output:z.object({ok:z.boolean()})},
 prepare:{input:prepareInput,output:z.object({ok:z.boolean()})},
 routeStart:{input:routeInput,output:routeState},
 routeStatus:{input:z.object({id:z.string()}),output:routeState},
 routeCancel:{input:z.object({id:z.string()}),output:routeState},
};
export type Audit=z.infer<typeof audit>;
export type RouteInput=z.infer<typeof routeInput>;
export type RouteState=z.infer<typeof routeState>;
export type Decision=z.infer<typeof decision>;

export type PrepareInput=z.infer<typeof prepareInput>;
