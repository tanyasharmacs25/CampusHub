import {createHash,ECDH} from 'node:crypto';
import {response,message,millis,sqlTime,otp,allowedRecipient} from './_account.mjs';
const base='/notifications/';
const prefs=base+'preferences',verify=base+'email-verification/',push=base+'push/';
const subscription=path=>new RegExp('^'+push+'subscriptions/([A-Za-z0-9_-]{43})$').exec(path);
export const notificationRoute=(method,path)=>
  (path===prefs&&['GET','PUT'].includes(method))||
  (method==='POST'&&[verify+'send',verify+'verify',push+'subscriptions'].includes(path))||
  (method==='GET'&&path===push+'public-key')||
  (['GET','DELETE'].includes(method)&&!!subscription(path));
const prefRow=async(q,id,lock=false)=>(await q('SELECT * FROM notification_preferences WHERE user_id=?'+(lock?' FOR UPDATE':''),[id]))[0];
const confirmed=(r,user)=>!!r?.confirmed_at&&typeof r.confirmed_email==='string'&&r.confirmed_email.toLowerCase()===user.email.toLowerCase();
const prefResponse=(r,user)=>({taskEmailEnabled:!!r?.task_email_enabled,studyEmailEnabled:!!r?.study_email_enabled,
  timeZone:r?.time_zone??'Asia/Kolkata',taskReminderTime:String(r?.task_reminder_time??'09:00').slice(0,5),
  studyLeadMinutes:Number(r?.study_lead_minutes??15),emailVerified:confirmed(r,user)});
const lockUser=async(q,user)=>{
  const [r]=await q('SELECT id,email,password FROM users WHERE id=? FOR UPDATE',[user.id]);
  return !!r&&r.email===user.email&&r.password===user.password;
};
const validZone=z=>{
  if(typeof z!=='string'||!z.trim()||z.length>64||!/^[A-Za-z_][A-Za-z0-9_+\-/]*$/.test(z.trim()))return false;
  try{new Intl.DateTimeFormat('en',{timeZone:z.trim()});return true;}catch{return false;}
};
const validPrefs=b=>b&&typeof b.taskEmailEnabled==='boolean'&&typeof b.studyEmailEnabled==='boolean'&&validZone(b.timeZone)&&
  typeof b.taskReminderTime==='string'&&/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?$/.test(b.taskReminderTime)&&
  Number.isInteger(b.studyLeadMinutes)&&b.studyLeadMinutes>=5&&b.studyLeadMinutes<=120;
function pushConfigured(env){return /^[A-Za-z0-9_-]{87}$/.test(env.CAMPUSHUB_VAPID_PUBLIC_KEY??'')&&/^[A-Za-z0-9_-]{43}$/.test(env.CAMPUSHUB_VAPID_PRIVATE_KEY??'');}
export function validPush(b){
  if(!b||typeof b.endpoint!=='string'||b.endpoint.length>2048||!b.endpoint||typeof b.p256dh!=='string'||typeof b.auth!=='string'||
    !/^[A-Za-z0-9_-]{87}=?$/.test(b.p256dh)||!/^[A-Za-z0-9_-]{22}(?:==)?$/.test(b.auth))return false;
  try {
    if(/[\s\\]/.test(b.endpoint)||b.endpoint.includes('#'))return false;
    const u=new URL(b.endpoint);
    if(u.protocol!=='https:'||!['fcm.googleapis.com','updates.push.services.mozilla.com'].includes(u.hostname)||
      u.username||u.password||u.hash||u.port)return false;
    const point=Buffer.from(b.p256dh,'base64url'),secret=Buffer.from(b.auth,'base64url');
    if(point.length!==65||point[0]!==4||secret.length!==16)return false;
    ECDH.convertKey(point,'prime256v1',undefined,undefined,'uncompressed');return true;
  }catch{return false;}
}
export async function notifications({method,path,body},deps){
  const {query,transaction,user,writes,emailWrites,env,hash,compare,mail}=deps;
  const now=(deps.now??Math.floor(Date.now()/1000))*1000;
  if(path===prefs&&method==='GET')return response(200,prefResponse(await prefRow(query,user.id),user));
  if(path===push+'public-key')return pushConfigured(env)?response(200,{publicKey:env.CAMPUSHUB_VAPID_PUBLIC_KEY}):message(503,'Push notifications not configured');
  const sub=subscription(path);
  if(sub&&method==='GET'){
    const [r]=await query('SELECT id FROM browser_push_subscriptions WHERE id=? AND user_id=?',[sub[1],user.id]);
    return response(200,{active:!!r});
  }
  if(!writes)return message(404,'Preview writes disabled');
  if(path.startsWith(verify)&&(!emailWrites||!allowedRecipient(env,user.email)))return message(404,'Preview verification disabled');
  if(path===prefs&&!validPrefs(body))return message(400,'Invalid reminder preferences');
  if(path===verify+'verify'&&(typeof body?.otp!=='string'||!/^\d{6}$/.test(body.otp)))return message(400,'Invalid verification code');
  if(path===push+'subscriptions'){
    if(!pushConfigured(env))return message(503,'Push notifications not configured');
    if(!validPush(body))return message(400,'Invalid push subscription');
  }
  try{return await transaction(async q=>{
    if(!await lockUser(q,user))return message(401,'Unauthorized');
    if(sub&&method==='DELETE'){
      await q('DELETE FROM browser_push_subscriptions WHERE id=? AND user_id=?',[sub[1],user.id]);return response(204);
    }
    if(path===push+'subscriptions'){
      const id=createHash('sha256').update(body.endpoint).digest('base64url');
      const [r]=await q('SELECT id,user_id,version FROM browser_push_subscriptions WHERE id=? FOR UPDATE',[id]);
      if(r&&String(r.user_id)!==String(user.id))return message(409,'Subscription belongs to another account');
      if(r)await q('UPDATE browser_push_subscriptions SET endpoint=?,p256dh=?,auth=?,version=COALESCE(version,0)+1 WHERE id=? AND user_id=?',[body.endpoint,body.p256dh,body.auth,id,user.id]);
      else{
        const [count]=await q('SELECT COUNT(*) AS total FROM browser_push_subscriptions WHERE user_id=?',[user.id]);
        if(Number(count.total)>=5)return message(429,'Maximum five browser subscriptions');
        await q('INSERT INTO browser_push_subscriptions (id,user_id,endpoint,p256dh,auth,created_at,version) VALUES (?,?,?,?,?,?,0)',[id,user.id,body.endpoint,body.p256dh,body.auth,sqlTime(now)]);
      }
      return response(200,{id,active:true});
    }
    const r=await prefRow(q,user.id,true);
    if(path===prefs){
      if((body.taskEmailEnabled||body.studyEmailEnabled)&&!confirmed(r,user))return message(403,'Verify your email before enabling reminders');
      const values=[body.taskEmailEnabled,body.studyEmailEnabled,body.timeZone.trim(),body.taskReminderTime.slice(0,5)+':00',body.studyLeadMinutes];
      if(r)await q('UPDATE notification_preferences SET task_email_enabled=?,study_email_enabled=?,time_zone=?,task_reminder_time=?,study_lead_minutes=?,version=COALESCE(version,0)+1 WHERE user_id=?',[...values,user.id]);
      else await q('INSERT INTO notification_preferences (task_email_enabled,study_email_enabled,time_zone,task_reminder_time,study_lead_minutes,user_id,version) VALUES (?,?,?,?,?,?,0)',[...values,user.id]);
      return response(200,prefResponse(await prefRow(q,user.id),user));
    }
    if(confirmed(r,user))return response(200,{verified:true});
    const [c]=await q('SELECT * FROM notification_email_challenges WHERE user_id=? FOR UPDATE',[user.id]);
    if(path===verify+'send'){
      if(c&&now-millis(c.last_sent_at)<60000)return message(429,'Wait 60 seconds before requesting another code');
      const same=c&&now-millis(c.window_started_at)<86400000,sends=same?Number(c.sends_in_window):0;
      if(sends>=5)return message(429,'Daily verification limit reached');
      const code=otp(),values=[user.email,await hash(code),sqlTime(now+300000),sqlTime(now),same?c.window_started_at:sqlTime(now),sends+1,user.id];
      if(c)await q('UPDATE notification_email_challenges SET email=?,otp_hash=?,expires_at=?,last_sent_at=?,window_started_at=?,sends_in_window=?,attempts=0 WHERE user_id=?',values);
      else await q('INSERT INTO notification_email_challenges (email,otp_hash,expires_at,last_sent_at,window_started_at,sends_in_window,user_id,attempts) VALUES (?,?,?,?,?,?,?,0)',values);
      try{await mail(user.email,'CampusHub - Enable Email Reminders','Your verification code is: '+code+'\n\nThis code expires in 5 minutes. Do not share this code.');}
      catch{await q('UPDATE notification_email_challenges SET otp_hash=NULL,expires_at=NULL WHERE user_id=?',[user.id]);return message(503,'Email delivery temporarily unavailable');}
      return response(200,{message:'Verification code sent',expiresIn:300,resendAfter:60});
    }
    if(!c)return message(404,'Request a verification code first');
    if(!c.otp_hash||c.email!==user.email||now>=millis(c.expires_at))return message(400,'Verification code expired');
    if(Number(c.attempts)>=5)return message(429,'Maximum attempts reached');
    if(!await compare(body.otp,c.otp_hash)){
      await q('UPDATE notification_email_challenges SET attempts=attempts+1 WHERE user_id=?',[user.id]);return message(400,'Invalid verification code');
    }
    if(r)await q('UPDATE notification_preferences SET confirmed_email=?,confirmed_at=?,version=COALESCE(version,0)+1 WHERE user_id=?',[user.email,sqlTime(now),user.id]);
    else await q("INSERT INTO notification_preferences (user_id,task_email_enabled,study_email_enabled,time_zone,task_reminder_time,study_lead_minutes,confirmed_email,confirmed_at,version) VALUES (?,FALSE,FALSE,'Asia/Kolkata','09:00:00',15,?,?,0)",[user.id,user.email,sqlTime(now)]);
    await q('UPDATE notification_email_challenges SET otp_hash=NULL,expires_at=NULL WHERE user_id=?',[user.id]);
    return response(200,{verified:true,message:'Email confirmed for reminders'});
  });}catch(e){if(e?.code==='ER_DUP_ENTRY'||e?.errno===1062)return message(409,'Concurrent change. Try again.');throw e;}
}
