import type {FastifyInstance,FastifyRequest} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError} from "./auth";
import {transaction} from "./db";
import {historyEvent,hostedUser} from "./account-profile";

import {countingOn,dailyTotals,siteTotals} from "./telemetry";
import {isOperator} from "./account-operator";
import {refusedRelease} from "./desktop-release";
const area=z.enum(["studio","video","image","audio","3d","canvas","library","projects","chat","other"]);
const today="(now() AT TIME ZONE 'UTC')::date";
const windowDays=90;
async function operator(pool:Pool,request:FastifyRequest) {
  const user=await hostedUser(pool,request);
  const result=await pool.query("SELECT supabase_id FROM users WHERE id=$1",[user.id]);
  if(!isOperator(user.id,result.rows[0]?.supabase_id))throw new HttpError(403,"Operator access required.");
  return user;
}

/** Aggregates are for product decisions. Neither client activity nor these estimates can debit an account. */
export async function overview(pool:Pool) {
  const counts=(await pool.query(`SELECT count(*)::int AS accounts,
    count(*) FILTER(WHERE linked_at>=now()-interval '30 days')::int AS joined,
    count(usage_since)::int AS participating,
    count(deletion_requested_at)::int AS requests
    FROM users WHERE linked_at IS NOT NULL`)).rows[0];
  const active=(await pool.query(`SELECT count(DISTINCT user_id)::int AS monthly,
    count(DISTINCT user_id) FILTER(WHERE day=${today})::int AS daily,
    count(DISTINCT user_id) FILTER(WHERE day>=${today}-6)::int AS weekly
    FROM account_usage WHERE day>=${today}-29`)).rows[0];
  const areas=(await pool.query(`SELECT area,count(DISTINCT user_id)::int AS people FROM account_usage
    WHERE day>=${today}-29 GROUP BY area ORDER BY people DESC,area`)).rows;
  const retention=(await pool.query(`WITH participants AS (
      SELECT id,(usage_since AT TIME ZONE 'UTC')::date AS started FROM users
      WHERE usage_since IS NOT NULL AND (usage_since AT TIME ZONE 'UTC')::date>=${today}-89)
    SELECT gap,count(id)::int AS eligible,count(id) FILTER(WHERE EXISTS(
      SELECT 1 FROM account_usage a WHERE a.user_id=p.id AND a.day=p.started+gap))::int AS returned
    FROM (VALUES (1),(7),(30)) AS days(gap)
    LEFT JOIN participants p ON p.started+gap<${today}
    GROUP BY gap ORDER BY gap`)).rows;
  const runs=(await pool.query(`SELECT count(*)::int AS total,
    count(*) FILTER(WHERE state='failed')::int AS failed,
    count(DISTINCT created_by) FILTER(WHERE state='succeeded')::int AS creators
    FROM runs r JOIN users u ON u.id=r.created_by WHERE u.usage_since IS NOT NULL
    AND r.created_at>=u.usage_since AND r.created_at>=now()-interval '30 days'`)).rows[0];
  const pending=(await pool.query(`SELECT id,COALESCE(contact_email,email) AS email,deletion_requested_at AS "requestedAt" FROM users
    WHERE linked_at IS NOT NULL AND deletion_requested_at IS NOT NULL ORDER BY deletion_requested_at LIMIT 50`)).rows;
  const totals=await siteTotals(pool),days=await dailyTotals(pool);
  return {...counts,...active,areas,retention,runs,pending,totals,days,counting:countingOn(),releaseProblem:refusedRelease()};
}

export function accountUsageRoutes(app:FastifyInstance,pool:Pool) {
  const route="/api/v1/auth/profile/usage";
  app.put(route,async request=>{
    const user=await hostedUser(pool,request);
    const {enabled}=z.object({enabled:z.boolean()}).strict().parse(request.body);
    await transaction(pool,async client=>{
      const changed=await client.query("UPDATE users SET usage_since=CASE WHEN $2 THEN now() ELSE NULL END WHERE id=$1 AND (usage_since IS NULL)=$2",[user.id,enabled]);
      if(!enabled)await client.query("DELETE FROM account_usage WHERE user_id=$1",[user.id]);
      if(changed.rowCount)await historyEvent(client,user.id,enabled?"usage_enabled":"usage_disabled");
    });
    return {enabled};
  });
  app.post(route,async request=>{
    const {area:section}=z.object({area}).strict().parse(request.body);
    const user=await hostedUser(pool,request);
    await transaction(pool,async client=>{
      const consent=await client.query("SELECT 1 FROM users WHERE id=$1 AND usage_since IS NOT NULL FOR SHARE",[user.id]);
      if(!consent.rowCount)throw new HttpError(403,"Activity sharing is off.");
      await client.query("INSERT INTO account_usage(user_id,area) VALUES($1,$2) ON CONFLICT DO NOTHING",[user.id,section]);
    });
    return {saved:true};
  });
  app.get("/api/v1/auth/overview",async request=>{
    await operator(pool,request);
    return overview(pool);
  });
  const purge=()=>pool.query(`DELETE FROM account_usage WHERE day<=${today}-${windowDays}`)
    .catch(()=>app.log.warn("Activity cleanup will retry on the next sweep."));
  app.addHook("onReady",async()=>{await purge();});
  const timer=setInterval(()=>void purge(),24*3600_000);
  timer.unref();
  app.addHook("onClose",async()=>clearInterval(timer));
}
