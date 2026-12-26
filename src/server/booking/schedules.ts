import {Temporal} from "@js-temporal/polyfill";
import {and,asc,eq,inArray,or,sql} from "drizzle-orm";
import {scheduleSchema,type ScheduleChange} from "../../schedule-schema";
import {artistScope,type Actor} from "../artists";
import {writeAudit} from "../audit";
import {artists,artistSettings,availabilityRules,bookingSlots,dateOverrides,dateOverrideIntervals,globalSettings} from "../db/schema";
import {eventDay,localInstant} from "./event-day";
import {prepareValidatedSlots,type DbOrTx,type Tx} from "./helpers";
import {bounds} from "./load-availability";

export async function loadArtistSchedule(db:Pick<Tx,"select">, actor:Actor, id:string) {
  const [settings]=await db.select({revision:artistSettings.scheduleRevision}).from(artists)
    .innerJoin(artistSettings,eq(artists.id,artistSettings.artistId)).where(artistScope(actor,id));
  if(!settings)return null;
  const rules=await db.select().from(availabilityRules).where(eq(availabilityRules.artistId,id))
    .orderBy(asc(availabilityRules.weekday),asc(availabilityRules.windowStart));
  const overrides=await db.select({date:dateOverrides.eventDate,kind:dateOverrides.kind}).from(dateOverrides)
    .where(eq(dateOverrides.artistId,id)).orderBy(asc(dateOverrides.eventDate));
  return {...settings,rules,overrides};
}

class Rejected extends Error {}
async function replaceOverride(tx:Tx,id:string,input:Extract<ScheduleChange,{date:string}>) {
  const {date,kind,windows,dayCutoff,bufferBeforeMin,bufferAfterMin,travelBufferMin}=input;
  const [existing]=await tx.select().from(dateOverrides).where(and(eq(dateOverrides.artistId,id),eq(dateOverrides.eventDate,date)));
  if(existing)await tx.delete(dateOverrideIntervals).where(eq(dateOverrideIntervals.dateOverrideId,existing.id));
  if(kind==="restore") {
    if(existing)await tx.delete(dateOverrides).where(eq(dateOverrides.id,existing.id));
    return;
  }
  const fields={kind,dayCutoff,bufferBeforeMin,bufferAfterMin,travelBufferMin};
  const [override]=await tx.insert(dateOverrides).values({...fields,artistId:id,eventDate:date})
    .onConflictDoUpdate({target:[dateOverrides.artistId,dateOverrides.eventDate],set:fields}).returning();
  if(!windows.length)return;
  const [config]=await tx.select({global:globalSettings.dayCutoff,artist:artistSettings.dayCutoff})
    .from(artistSettings).crossJoin(globalSettings).where(eq(artistSettings.artistId,id));
  const today=Temporal.PlainDate.from(date);
  const tomorrow=today.add({days:1});
  const overrides=await tx.select().from(dateOverrides).where(and(eq(dateOverrides.artistId,id),
    inArray(dateOverrides.eventDate,[date,tomorrow.toString()])));
  const day=eventDay(date,{...config,overrides});
  const time=(h:string,after:number)=>{
    const instant=localInstant(today,h);
    return instant<after ? localInstant(tomorrow,h) : instant;
  };
  const periods=windows.map(w=>{
    const start=time(w.start,day.start),end=time(w.end,start+1);
    if(start<day.start || end>day.end || end<=start)throw new Rejected();
    return {start,end};
  }).sort((a,b)=>a.start-b.start);
  if(periods.some((w,i)=>i>0 && periods[i-1].end>w.start))throw new Rejected();
  await tx.insert(dateOverrideIntervals).values(periods.map(w=>({
    dateOverrideId:override.id,startAt:new Date(w.start),endAt:new Date(w.end),
  })));
}

export async function saveSchedule(db:DbOrTx,actor:Actor,id:string,raw:unknown) {
  const result=scheduleSchema.safeParse(raw);
  if(!result.success)return false;
  const input=result.data;
  try {
    return await db.transaction(async tx=>{
      const [owner]=await tx.select({id:artists.id}).from(artists).where(artistScope(actor,id)).for("update");
      if(!owner)return false;
      const updated=await tx.update(artistSettings).set({scheduleRevision:input.revision+1})
        .where(and(eq(artistSettings.artistId,id),eq(artistSettings.scheduleRevision,input.revision))).returning();
      if(!updated.length)return false;
      if("rules" in input){
        // Preserve seasonal rules and closures created outside the basic weekly editor.
        await tx.delete(availabilityRules).where(and(eq(availabilityRules.artistId,id),
          sql`valid_from IS NULL AND valid_to IS NULL AND is_available`));
        if(input.rules.length)await tx.insert(availabilityRules).values(input.rules.map(r=>({
          artistId:id,weekday:r.weekday,isAvailable:true,windowStart:r.hours.start,windowEnd:r.hours.end,
        })));
      }else await replaceOverride(tx,id,input);
      const active=await tx.select({eventDate:bookingSlots.eventDate,...bounds(bookingSlots.eventRange)})
        .from(bookingSlots).where(and(eq(bookingSlots.artistId,id),
          or(inArray(bookingSlots.status,["inquiry","held","contract_signed","confirmed"]),
             and(eq(bookingSlots.status,"draft"),eq(bookingSlots.isWaitlistOffer,true))),
          sql`upper(event_range)>now()`));
      const now=Date.now();
      for(const slot of active){
        if("date" in input && ![slot.eventDate,Temporal.PlainDate.from(slot.eventDate).add({days:1}).toString()].includes(input.date)) continue;
        const check=await prepareValidatedSlots(tx,id,[slot],Math.min(slot.start,now));
        if(!check.ok) throw new Rejected();
      }
      await writeAudit(tx,actor,"rules" in input?"artist.weekly_changed":"artist.override_changed","artist",id,
        {revision:input.revision+1});
      return true;
    });
  }catch(e){if(e instanceof Rejected)return false;throw e;}
}
