import {z} from "zod";
const hours=z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const windowSchema=z.object({start:hours,end:hours}).strict().refine(w=>w.start!==w.end);
const revision=z.int32().nonnegative();
const buffer=z.int32().min(0).max(1440).nullable().default(null);
export const weeklySchema=z.object({
  revision,rules:z.array(z.object({weekday:z.int().min(1).max(7),hours:windowSchema}).strict()).max(42),
}).strict();
export const overrideSchema=z.object({
  revision,date:z.iso.date(),kind:z.enum(["blocked","available","custom_intervals","restore"]),
  windows:z.array(windowSchema).max(12).default([]),
  dayCutoff:z.string().regex(/^(?:0\d|1[01]):[0-5]\d$/).nullable().default(null),
  bufferBeforeMin:buffer,bufferAfterMin:buffer,travelBufferMin:buffer,
}).strict().refine(data=>data.kind==="custom_intervals" ? data.windows.length>0 : data.windows.length===0);
export const scheduleSchema=z.union([weeklySchema,overrideSchema]);
export type ScheduleChange=z.infer<typeof scheduleSchema>;
