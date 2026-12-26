import { sql } from "drizzle-orm";
import { databaseTask } from "./database-task";
import { searchArtists } from "../src/server/artist-search";
import { localDateAt } from "../src/server/booking/event-day";

void databaseTask("Search benchmark", async (db) => {
  if (process.env.ALLOW_DEMO_DATA !== "true") throw new Error("Demo database required");
  const done = new Error("Rollback");
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`with fixtures as (
    insert into users(id, email,name,role,status)
    select gen_random_uuid(), 'fixture-'||i||'@example.invalid','Fixture','artist','active' from generate_series(1,500) i returning id
   ) insert into artists(user_id,slug,display_name,created_by,is_public)
     select id,'bench-'||id,'Benchmark '||row_number() over(),id,true from fixtures`);
      await tx.execute(sql`insert into availability_rules(artist_id,weekday,is_available,window_start,window_end)
    select id,i,true,'16:00','23:00' from artists cross join generate_series(1,7) i where slug like 'bench-%'`);
      for (const date of [undefined, localDateAt(Date.now()).add({ days: 10 }).toString()]) {
        const times = [];
        for (let i = 0; i < 21; i++) {
          const before = performance.now();
          const page = await searchArtists(tx, { q: "benchmark", date });
          if (page.total !== 500) throw new Error("Missing fixtures");
          if (i) times.push(performance.now() - before);
        }
        console.log(date ? "dated" : "plain", "p95 ms", Math.round(times.sort((a, b) => a - b)[18]));
      }
      throw done;
    });
  } catch (error) {
    if (error !== done) throw error;
  }
});
