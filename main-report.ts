import {z} from 'zod';
export const mainReport=z.object({at:z.number(),threadId:z.string(),model:z.string().nullable(),inputItems:z.number(),instructionsChars:z.number(),toolsChars:z.number(),inputChars:z.number(),roles:z.record(z.string(),z.object({items:z.number(),chars:z.number()})),itemTypes:z.record(z.string(),z.number()),removedItems:z.number(),savedChars:z.number(),optimization:z.record(z.string(),z.union([z.number(),z.string()])).optional()});
export type MainReport=z.infer<typeof mainReport>;
