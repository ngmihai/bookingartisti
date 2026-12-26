"use client";
import {useState,useTransition} from "react";
import {useTranslations} from "next-intl";
import {saveHoursAction} from "@/app/account-actions";
import type {loadArtistSchedule} from "@/server/booking/schedules";

const days=["monday","tuesday","wednesday","thursday","friday","saturday","sunday"] as const;
const kinds={available:"open",blocked:"block",custom_intervals:"custom",restore:"undo"} as const;
export function ScheduleEditor({id,schedule}:{id:string;schedule:NonNullable<Awaited<ReturnType<typeof loadArtistSchedule>>>}){
  const t=useTranslations("Portal"),c=useTranslations("Catalogue");
  const [pending,start]=useTransition();
  const [ok,setOk]=useState<boolean>();
  const [kind,setKind]=useState<keyof typeof kinds>("blocked");
  const [count,setCount]=useState(1);
  const [rows,setRows]=useState(()=>days.flatMap((_,i)=>{
    const rules=schedule.rules.filter(r=>r.weekday===i+1 && r.isAvailable&&!r.validFrom&&!r.validTo);
    return (rules.length ? rules : [null]).map(rule=>({day:i+1,enabled:!!rule,start:rule?.windowStart?.slice(0,5)??"18:00",end:rule?.windowEnd?.slice(0,5)??"23:00"}));
  }));
  function save(raw:unknown){start(async()=>setOk(await saveHoursAction(id,raw)));}
  function hours(i:number,from="18:00",to="23:00"){
    return <div key={i} className="flex flex-wrap gap-2">
      <label className="field">{c("start")}<input type="time" required name={"start"+i} defaultValue={from}/></label>
      <label className="field">{c("end")}<input type="time" required name={"end"+i} defaultValue={to}/></label>
    </div>;
  }
  function read(data:FormData,i:number){return {start:data.get("start"+i),end:data.get("end"+i)};}
  return <details className="panel mt-6">
    <summary className="font-bold cursor-pointer">{t("schedule")}</summary>
    <div className="grid gap-8 mt-6 lg:grid-cols-2">
      <form className="grid gap-3 content-start" onSubmit={e=>{
        e.preventDefault();const d=new FormData(e.currentTarget);
        save({revision:schedule.revision,rules:rows.flatMap((r,i)=>d.has("on"+i)?[{weekday:r.day,hours:read(d,i)}]:[])});
      }}>
        <h2>{t("weekly")}</h2><p>{t("hoursHint")}</p>
        {rows.map((r,i)=><div key={i} className="flex flex-wrap items-center justify-between gap-2">
          <label><input type="checkbox" name={"on"+i} defaultChecked={r.enabled}/> {c(days[r.day-1])}</label>
          {hours(i,r.start,r.end)}
          <button type="button" className="text-link" onClick={()=>setRows([...rows,{...r,enabled:true}])}>{t("addHours")}</button>
        </div>)}
        <button className="secondary" disabled={pending}>{t("saveHours")}</button>
      </form>
      <form className="grid gap-3 content-start" onSubmit={e=>{
        e.preventDefault();const d=new FormData(e.currentTarget);
        const minutes=(name:string)=>d.get(name)?Number(d.get(name)):null;
        save({revision:schedule.revision,date:d.get("date"),kind,dayCutoff:d.get("cutoff")||null,
          bufferBeforeMin:minutes("before"),bufferAfterMin:minutes("after"),travelBufferMin:minutes("travel"),
          windows:kind==="custom_intervals"?Array.from({length:count},(_,i)=>read(d,i)):[]});
      }}>
        <h2>{t("exception")}</h2>
        {schedule.overrides.map(o=><p key={o.date}>{o.date} · {t(kinds[o.kind])}</p>)}
        <label className="field">{t("day")}<input type="date" name="date" required/></label>
        <label className="field">{t("schedule")}<select value={kind} onChange={e=>setKind(e.target.value as keyof typeof kinds)}>
          {Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{t(v)}</option>)}
        </select></label>
        {kind==="custom_intervals" && <>{Array.from({length:count},(_,i)=>hours(i))}
          <button type="button" className="text-link" disabled={count>=12} onClick={()=>setCount(count+1)}>{t("addHours")}</button></>}
        {kind!=="restore" && <><label className="field">{t("cutoff")}<input type="time" name="cutoff" max="11:59"/></label>
          {(["before","after","travel"] as const).map(k=><label key={k} className="field">{t(k)}
            <input type="number" min={0} max={1440} name={k}/></label>)}</>}
        <button className="secondary" disabled={pending}>{t("saveHours")}</button>
      </form>
    </div>
    {ok!==undefined&&<p role="status">{t(ok?"saved":"blockedEdit")}</p>}
  </details>;
}
