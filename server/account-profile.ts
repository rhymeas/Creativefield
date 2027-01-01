import {forgetPromptDrafts} from "./prompt-drafts";
import type {FastifyInstance, FastifyRequest} from "fastify";
import type {Pool, PoolClient} from "pg";
import {z} from "zod";
import {principal, HttpError} from "./auth";
import {hashToken} from "./crypto";
import {sessionToken} from "./session-cookie";
import {isOperator} from "./account-operator";
import {transaction} from "./db";
import {endKeysOf} from "./guest-cleanup";
import {countingOn} from "./telemetry";
import type {ServerConfig} from "./config";
import {clientAddress} from "./client-address";
import {signInRules,type RateLimiter} from "./rate-limit";
import {sessionCookieName} from "./session-cookie";
import {changePassword,replaceRecoveryCode} from "./native-accounts";
import {openSession} from "./account-routes";

export async function hostedUser(pool:Pool, request:FastifyRequest) {
  const user=await principal(pool,request);
  if(!user.account)throw new HttpError(403,"Sign in to CreativeField first.");
  return user;
}

export async function historyEvent(client:PoolClient,userId:string,action:string) {
  await client.query("INSERT INTO account_history(user_id,action) VALUES($1,$2)",[userId,action]);
}

async function photo(value:string) {
  const {default:sharp}=await import("sharp");
  try {
    const image=sharp(Buffer.from(value.split(",")[1],"base64"),{limitInputPixels:1_000_000});
    const {format}=await image.metadata();
    if(!["jpeg","png","webp"].includes(format??""))throw Error();
    const bytes=await image.rotate().resize(144,144).webp({quality:82}).toBuffer();
    return "data:image/webp;base64,"+bytes.toString("base64");
  } catch {throw new HttpError(400,"Choose a smaller JPG, PNG or WebP picture.");}
}

const update=z.object({
  displayName:z.string().trim().max(60).refine(value=>!/[\u0000-\u001f\u007f]/.test(value)),
  photo:z.string().max(300000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/).nullable().optional()
}).strict();

export function profileRoutes(app:FastifyInstance,pool:Pool,config:ServerConfig,limits:RateLimiter) {
  const url="/api/v1/auth/profile";
  app.get(url,async request=>{
    const {id}=await hostedUser(pool,request);
    const profile=(await pool.query(`SELECT id,COALESCE(contact_email,email) AS email,supabase_id,password_set_at IS NOT NULL AS "hasPassword",email_verified_at IS NOT NULL AS "emailVerified",usage_since IS NOT NULL AS sharing,display_name AS "displayName",profile_photo AS photo,
      linked_at AS "linkedAt",deletion_requested_at AS "deletionRequestedAt",
      (SELECT count(*)::int FROM sessions WHERE user_id=$1 AND expires_at>now()) AS sessions
      FROM users WHERE id=$1`,[id])).rows[0];
    if(!profile)throw new HttpError(404,"Account not found");
    const history=(await pool.query("SELECT action,occurred_at AS at FROM account_history WHERE user_id=$1 ORDER BY id DESC LIMIT 10",[id])).rows;
    const {supabase_id,...details}=profile;
    /* The privacy line says what this server really does (CREATIVEFIELD_TELEMETRY=off counts nothing). */
    return {...details,operator:isOperator(id,supabase_id),history,counting:countingOn()};
  });
  app.patch(url,async request=>{
    const {id}=await hostedUser(pool,request);
    const body=update.parse(request.body);
    const picture=body.photo?await photo(body.photo):null;
    await transaction(pool,async client=>{
      await client.query("UPDATE users SET display_name=$2,profile_photo=CASE WHEN $3 THEN $4 ELSE profile_photo END WHERE id=$1",
        [id,body.displayName,body.photo!==undefined,picture]);
      await historyEvent(client,id,"profile_updated");
    });
    return {saved:true};
  });
  app.post(url+"/revoke",async (request,reply)=>{
    const {id}=await hostedUser(pool,request);
    const {everywhere}=z.object({everywhere:z.boolean().default(false)}).strict().parse(request.body??{});
    if(everywhere){
      reply.clearCookie(sessionCookieName(),{path:"/"});
      const answer=await transaction(pool,async client=>{
        const revoked=await client.query("DELETE FROM sessions WHERE user_id=$1",[id]);
        await historyEvent(client,id,"sessions_revoked");
        return {revoked:revoked.rowCount,signedOut:true};
      });
      await endKeysOf(pool,id);
      await forgetPromptDrafts(pool,id);
      return answer;
    }
    return transaction(pool,async client=>{
      const revoked=await client.query("DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2",[id,hashToken(sessionToken(request)!)]);
      await historyEvent(client,id,"sessions_revoked");
      return {revoked:revoked.rowCount};
    });
  });
  /* Both ask for the current password and count as a sign-in attempt: an open browser must not become a guessing tool. */
  app.post(url+"/password",async (request,reply)=>{
    const {id}=await hostedUser(pool,request);
    const input=z.object({current:z.string().min(1).max(256),next:z.string().min(1).max(256)}).strict().parse(request.body);
    const undo=limits.take(signInRules(clientAddress(request),"id:"+id));
    await changePassword(pool,id,input.current,input.next);
    await endKeysOf(pool,id);
    undo();
    await openSession(pool,config,request,reply,id);
    return {changed:true};
  });
  app.post(url+"/recovery-code",async request=>{
    const {id}=await hostedUser(pool,request);
    const input=z.object({password:z.string().min(1).max(256)}).strict().parse(request.body);
    const undo=limits.take(signInRules(clientAddress(request),"id:"+id));
    const recoveryCode=await replaceRecoveryCode(pool,id,input.password);
    undo();
    return {recoveryCode};
  });
  app.put(url+"/deletion",async request=>{
    const {id}=await hostedUser(pool,request);
    const {requested}=z.object({requested:z.boolean()}).strict().parse(request.body);
    return transaction(pool,async client=>{
      const changed=await client.query("UPDATE users SET deletion_requested_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE id=$1 AND (deletion_requested_at IS NULL)=$2",[id,requested]);
      if(changed.rowCount)await historyEvent(client,id,requested?"deletion_requested":"deletion_cancelled");
      return {requested};
    });
  });
  app.post(url+"/export",async (request,reply)=>{
    const {id}=await hostedUser(pool,request);
    const data=await transaction(pool,async client=>{
      await historyEvent(client,id,"exported");
      const account=(await client.query("SELECT id,COALESCE(contact_email,email) AS email,email_verified_at,display_name,profile_photo,workspace_mode,usage_since,linked_at,deletion_requested_at FROM users WHERE id=$1",[id])).rows[0];
      const history=(await client.query("SELECT action,occurred_at FROM account_history WHERE user_id=$1 ORDER BY id",[id])).rows;
      const memberships=(await client.query("SELECT workspace_id,role FROM memberships WHERE user_id=$1",[id])).rows;
      const signInWith=(await client.query("SELECT provider,created_at FROM user_identities WHERE user_id=$1",[id])).rows;
      const activity=(await client.query("SELECT day::text,area FROM account_usage WHERE user_id=$1 ORDER BY day DESC,area",[id])).rows;
      return {account,signInWith,history,memberships,activity};
    });
    reply.header("Content-Disposition",'attachment; filename="creativefield-profile.json"');
    return data;
  });
}
