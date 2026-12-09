import {z} from 'zod';
import {usageReport} from './usage';
import {mainReport} from './main-report';
export const preferences=z.object({model:z.string().min(1),effort:z.string().min(1),speed:z.string().min(1)});
export const decision=z.object({model:z.string(),reasoningLevel:z.string(),serviceTier:z.string(),reason:z.string(),modelAuto:z.boolean(),effortAuto:z.boolean(),method:z.enum(['model','manual','rules']).optional(),routerModel:z.string().optional(),contextMessages:z.number().optional(),contextTruncated:z.boolean().optional(),elapsedMs:z.number().optional(),cached:z.boolean().optional(),routingUsage:usageReport.optional(),preparationUsage:usageReport.optional()});
export const prepareInput=z.object({threadId:z.string().nullable(),projectId:z.string().nullable(),environmentId:z.string().nullable(),composerKey:z.string().max(512).optional()});
export const routeInput=z.object({composerKey:z.string().max(512).optional(),threadId:z.string().nullable(),projectId:z.string().nullable(),providerId:z.literal('codex'),environmentId:z.string().nullable(),text:z.string().min(1).max(64000),preferences,attachments:z.array(z.object({name:z.string().max(512),image:z.boolean()})).max(100)});
export const routeState=z.object({id:z.string(),status:z.enum(['working','done','error','cancelled']),stage:z.string(),decision:decision.nullable(),error:z.string().nullable()});
const audit=z.object({at:z.number(),providerId:z.string(),decision,execution:z.object({model:z.string().nullable(),reasoningLevel:z.string().nullable(),serviceTier:z.string().nullable()}),status:z.string(),inputHash:z.string().optional(),requestId:z.string().optional()});
export const contract={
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
