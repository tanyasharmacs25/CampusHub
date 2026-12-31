import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { route, signingKey, issueToken, readToken, validCredential, previewAllowed, productionAllowed, databaseOptions } from '../frontend/api/_candidate-core.mjs';
const key = Buffer.alloc(64, 42);
const user={id:'17',name:'Test A',email:'a@example.test',password:'synthetic-hash'};
const now=1700000000;
const token=issueToken(key,user,now);
test('JWT matches Java credential fingerprint and key length algorithm',()=>{
  const [head,body,sig]=token.split('.');
  assert.equal(JSON.parse(Buffer.from(head,'base64url')).alg,'HS512');
  assert.equal(sig,createHmac('sha512',key).update(head+'.'+body).digest('base64url'));
  const claims=readToken(key,token,now);
  assert.equal(claims.credentialVersion,createHmac('sha256',key).update('campushub-token-version:17:synthetic-hash').digest('base64url'));
  assert.equal(claims.exp,now+3600);
  assert.equal(validCredential(key,claims,{...user,password:'changed'}),false);
  assert.equal(readToken(key,token,now+3600),null);
  assert.equal(readToken(key,token+'x',now),null);
  assert.equal(readToken(Buffer.alloc(64,9),token,now),null);
  for(const length of [32,48,64]) {
    const k=signingKey(Buffer.alloc(length,8).toString('base64'));
    assert.ok(readToken(k,issueToken(k,user,now),now));
  }
});
test('production stays disabled; preview needs explicit enable and private key',()=>{
  const e={VERCEL_ENV:'preview',CAMPUSHUB_SERVERLESS_ENABLED:'1',CAMPUSHUB_PREVIEW_KEY:'x'.repeat(32)};
  assert.ok(previewAllowed(e,e.CAMPUSHUB_PREVIEW_KEY));
  assert.ok(!previewAllowed({...e,VERCEL_ENV:'production'},e.CAMPUSHUB_PREVIEW_KEY));
  assert.ok(!previewAllowed({...e,CAMPUSHUB_SERVERLESS_ENABLED:'0'},e.CAMPUSHUB_PREVIEW_KEY));
  assert.ok(!previewAllowed(e,'wrong'));
});
test('database connection always verifies TLS',()=>{
  const o=databaseOptions({DB_URL:'jdbc:mysql://example.test:4000/campushub?sslMode=DISABLED',DB_USERNAME:'a',DB_PASSWORD:'b'});
  assert.equal(o.database,'campushub');
  assert.equal(o.port,4000);
  assert.equal(o.ssl.rejectUnauthorized,true);
  assert.equal(o.ssl.verifyIdentity,true);
  assert.throws(()=>databaseOptions({DB_URL:'http://example.test/db'}));
});
const calls=[];
const deps={key,now,compare:async(p,h)=>p==='correct'&&h===user.password,query:async(sql,params)=>{
  calls.push({sql,params});
  if(sql.includes('FROM users')) return params[0]===user.email?[user]:[];
  if(sql.includes('FROM tasks')) return [{id:'4',name:'Example',completed:0,priority:'medium',category:null,due_date:null,in_progress:1,created_at:null,completed_at:null,metadata_migrated:1,task_version:'0'}];
  return [];
}};
test('login success, incorrect password, unknown account, and long password',async()=>{
  const login=body=>route({method:'POST',path:'/auth/login',body},deps);
  const r=await login({email:'A@example.test',password:'correct'});
  assert.equal(r.status,200);
  assert.equal(r.data.id,17);
  assert.ok(validCredential(key,readToken(key,r.data.token,now),user));
  assert.ok(!('password' in r.data));
  assert.equal((await login({email:user.email,password:'wrong'})).status,401);
  assert.equal((await login({email:'b@example.test',password:'correct'})).status,401);
  assert.equal((await login({email:user.email,password:'💻'.repeat(19)})).status,400);
});
test('workspace queries are authenticated and scoped by stored user ID',async()=>{
  assert.equal((await route({method:'GET',path:'/tasks'},deps)).status,401);
  const r=await route({method:'GET',path:'/tasks',authorization:'Bearer '+token},deps);
  assert.equal(r.status,200);
  assert.equal(r.data[0].id,4);
  assert.equal(r.data[0].inProgress,true);
  assert.ok(!('userId' in r.data[0]));
  assert.match(calls.at(-1).sql,/WHERE user_id = \?/);
  assert.deepEqual(calls.at(-1).params,['17']);
  for(const path of ['/sessions','/notes','/notes/library']) {
    const r=await route({method:'GET',path,authorization:'Bearer '+token},deps);
    assert.equal(r.status,200);
    assert.deepEqual(calls.at(-1).params,['17']);
  }
  assert.equal((await route({method:'PUT',path:'/tasks',authorization:'Bearer '+token},deps)).status,404);
});
test('real BCrypt accepts Spring-style $2a$ hashes',async()=>{
  const {default:bcrypt}=await import('../frontend/node_modules/bcryptjs/index.js');
  const hash=(await bcrypt.hash('test-only-password',10)).replace(/^\$2b\$/,'$2a$');
  const real={...user,password:hash};
  const d={key,now,compare:bcrypt.compare,query:async()=>[real]};
  const r=await route({method:'POST',path:'/auth/login',body:{email:user.email,password:'test-only-password'}},d);
  assert.equal(r.status,200);
  assert.equal((await route({method:'POST',path:'/auth/login',body:{email:user.email,password:'wrong'}},d)).status,401);
});

const sampleTask={id:'4',name:'Old name',completed:0,priority:'medium',category:null,due_date:null,in_progress:0,created_at:null,completed_at:null,metadata_migrated:0,task_version:'2'};
const invoke=(method,path,body,db,options={})=>route({method,path,body,authorization:'Bearer '+token,version:options.version},{
  ...deps,writes:options.writes??true,transaction:async fn=>fn(db),
  query:async(sql,params)=>sql.includes('FROM users')?[user]:db(sql,params)
});
test('task updates require current version, and update uses authenticated account and version',async()=>{
  let calls=[];
  const db=async(sql,params)=>{
    calls.push({sql,params});
    if(sql.startsWith('SELECT'))return [{...sampleTask,name:calls.length===3?'Updated':'Old name',task_version:calls.length===3?'3':'2'}];
    return {affectedRows:1};
  };
  const denied=await invoke('PUT','/tasks/4',{name:'Updated',category:'Java'},db);
  assert.equal(denied.status,400);assert.equal(calls.length,1);
  calls=[];
  const stale=await invoke('PUT','/tasks/4',{name:'Updated',version:1},db);
  assert.equal(stale.status,409);assert.equal(calls.length,1);
  calls=[];
  const ok=await invoke('PUT','/tasks/4',{name:'Updated',version:2,category:'Java',userId:999},db);
  assert.equal(ok.status,200);assert.match(calls[1].sql,/WHERE id=\? AND user_id=\? AND task_version=\?/);
  assert.deepEqual(calls[1].params.slice(-3),['4','17','2']);
  assert.equal(calls[1].params[3],'Java');
  assert.equal(ok.data.version,3);
});
test('preview writes disabled by default; missing or another user task cannot be changed',async()=>{
  let count=0;
  const db=async(sql,params)=>{count++;assert.match(sql,/WHERE id = \? AND user_id = \?/);assert.deepEqual(params,[4,'17']);return [];};
  assert.equal((await invoke('DELETE','/tasks/4',null,db,{writes:false})).status,404);
  assert.equal(count,0);
  assert.equal((await invoke('DELETE','/tasks/4',null,db)).status,404);
  assert.equal(count,1);
});
test('task creation ignores supplied owner, validates calendar dates, and preserves restore history',async()=>{
  const calls=[];
  const db=async(sql,params)=>{
    calls.push({sql,params});
    if(sql.startsWith('INSERT'))return {insertId:4};
    return [{...sampleTask,created_at:'2025-01-01 10:00:00.123456',metadata_migrated:1}];
  };
  assert.equal((await invoke('POST','/tasks',{name:'Test',dueDate:'2026-02-30'},db)).status,400);
  assert.equal(calls.length,0);
  const r=await invoke('POST','/tasks',{name:'Test',userId:999,preserveHistory:true,createdAt:'2025-01-01T10:00:00.123456Z'},db);
  assert.equal(r.status,201);
  assert.equal(calls[0].params[0],'17');
  assert.equal(calls[0].params[7],'2025-01-01 10:00:00.123456');
});
test('legacy metadata is not overwritten twice',async()=>{
  let count=0;
  const db=async(sql,params)=>{count++;assert.match(sql,/^SELECT/);return [{...sampleTask,metadata_migrated:1,category:'Existing'}];};
  const r=await invoke('PUT','/tasks/metadata/migrate',[{id:4,category:'Old browser value'}],db);
  assert.equal(r.status,200); assert.equal(count,1);assert.equal(r.data[0].category,'Existing');
});
test('study session validates date and duration; creation scoped to authenticated user',async()=>{
  let calls=[];
  const db=async(sql,params)=>{calls.push({sql,params});return sql.startsWith('INSERT')?{insertId:5}:[{id:5,subject:'Java',date:'2026-12-30',time:'12:00',duration:30,completed:0}];};
  const b={subject:'Java',date:'2026-12-30',time:'12:00',duration:30,userId:999};
  assert.equal((await invoke('POST','/sessions',{...b,time:'25:00'},db)).status,400);
  assert.equal(calls.length,0);
  assert.equal((await invoke('POST','/sessions',b,db)).status,201);
  assert.equal(calls[0].params[0],'17');assert.deepEqual(calls[1].params,[5,'17']);
});
test('note library saves validated notebooks and rejects stale revisions',async()=>{
  const b={revision:0,notebooks:[{id:'00000000-0000-0000-0000-000000000001',name:'Java',notes:[{id:'00000000-0000-0000-0000-000000000002',title:'Arrays',content:'Example',updatedAt:'2026-12-30T12:00:00Z',userId:999}]}]};
  let calls=[];
  const db=async(sql,params)=>{calls.push({sql,params});return {affectedRows:1};};
  const r=await invoke('PUT','/notes/library',b,db);
  assert.equal(r.status,200);assert.equal(r.data.revision,1);
  assert.deepEqual(calls[1].params.slice(-2),['17',0]);
  assert.ok(!('userId' in JSON.parse(calls[1].params[0])[0].notes[0]));
  assert.equal((await invoke('PUT','/notes/library',b,async()=>({affectedRows:0}))).status,409);
  calls=[];
  assert.equal((await invoke('PUT','/notes/library',{...b,notebooks:[b.notebooks[0],b.notebooks[0]]},db)).status,400);
  assert.equal(calls.length,0);
});
test('legacy note upsert can only modify authenticated user',async()=>{
  const calls=[];
  const db=async(sql,params)=>{calls.push({sql,params});return sql.startsWith('INSERT')?{affectedRows:1}:[{id:'8',content:'Study'}];};
  const r=await invoke('PUT','/notes',{content:'Study',userId:999},db);
  assert.equal(r.status,200);assert.deepEqual(calls[0].params,['17','Study','Study']);
  assert.deepEqual(calls[1].params,['17']);
});

import {createHash,createECDH} from 'node:crypto';
import {brevoMailer} from '../frontend/api/_account.mjs';
import {validPush} from '../frontend/api/_notifications.mjs';
const previewEnv={CAMPUSHUB_PREVIEW_EMAIL_RECIPIENT:user.email,CAMPUSHUB_VAPID_PUBLIC_KEY:'A'.repeat(87),CAMPUSHUB_VAPID_PRIVATE_KEY:'B'.repeat(43)};
const accountDeps={...deps,env:previewEnv,writes:true,emailWrites:true,hash:async x=>'hash:'+x,compare:async(x,h)=>h==='hash:'+x,mail:async()=>{}};
const accountCall=(path,body,q,overrides={})=>route({method:'POST',path:'/auth/'+path,body},{...accountDeps,transaction:async fn=>fn(q),...overrides});
test('registration is preview-gated and cannot send to non-allowlisted addresses',async()=>{
  let called=0;const q=async()=>{called++;return [];};
  const body={email:user.email,name:'Test',password:'password123'};
  assert.equal((await accountCall('register',body,q,{emailWrites:false})).status,404);
  assert.equal((await accountCall('register',{...body,email:'other@example.test'},q)).status,404);
  assert.equal((await accountCall('forgot-password',{email:'other@example.test'},q)).status,200);
  assert.equal(called,0);
});
test('registration OTP is hashed and not returned, respects resend cooldown',async()=>{
  const calls=[],mails=[];
  const q=async(sql,params)=>{calls.push({sql,params});return [];};
  const r=await accountCall('register',{email:user.email,name:'Test',password:'password123'},q,{mail:async(...x)=>mails.push(x)});
  assert.equal(r.status,200);assert.equal(r.data.requiresVerification,true);assert.ok(!('otp' in r.data));
  assert.equal(mails.length,1);const code=mails[0][2].match(/\b\d{6}\b/)[0];
  assert.equal(calls[2].params[1],'hash:password123');assert.equal(calls[2].params[2],'hash:'+code);
  const pending={last_sent_at:new Date(now*1000).toISOString(),name:'Test',password_hash:'hash:p'};
  assert.equal((await accountCall('resend-otp',{email:user.email},async sql=>sql.includes('email_otps')?[pending]:[])).status,429);
});
test('registration verification persists failed attempts and consumes successful OTP',async()=>{
  const pending={name:'Test',password_hash:'hash:p',otp_hash:'hash:123456',expires_at:new Date((now+300)*1000).toISOString(),attempts:0};
  let calls=[];
  const q=async(sql,params)=>{calls.push({sql,params});return sql.includes('SELECT * FROM email_otps')?[pending]:sql.startsWith('INSERT')?{insertId:17}:[];};
  assert.equal((await accountCall('verify-otp',{email:user.email,otp:'000000'},q)).status,400);
  assert.match(calls.at(-1).sql,/attempts=attempts\+1/);
  calls=[];
  const r=await accountCall('verify-otp',{email:user.email,otp:'123456'},q);assert.equal(r.status,201);
  assert.equal(r.data.verified,true);assert.match(calls.at(-1).sql,/DELETE FROM email_otps/);
  assert.ok(!('password' in r.data));
  pending.attempts=5;assert.equal((await accountCall('verify-otp',{email:user.email,otp:'123456'},q)).status,429);
});
test('password reset is generic, stores SHA-256 digest, uses once and invalidates previous JWT',async()=>{
  const calls=[],mail=[];
  const q=async(sql,params)=>{calls.push({sql,params});return sql.includes('FROM users')?[user]:[];};
  const r=await accountCall('forgot-password',{email:user.email},q,{mail:async(...x)=>mail.push(x)});
  assert.equal(r.status,200);
  const code=mail[0][2].match(/[A-Za-z0-9_-]{32}/)[0];const digest=createHash('sha256').update(code).digest('hex');
  assert.equal(calls[2].params[0],digest);assert.ok(!JSON.stringify(r).includes(code));
  const reset={token_hash:digest,expires_at:new Date((now+600)*1000).toISOString(),attempts:4};
  const writes=[];
  const q2=async(sql,params)=>{writes.push({sql,params});return sql.includes('FROM users')?[user]:sql.includes('SELECT * FROM password_resets')?[reset]:[];};
  const wrong=await accountCall('reset-password',{email:user.email,code:'A'.repeat(32),password:'new-password'},q2);
  assert.equal(wrong.status,400);assert.deepEqual(writes.at(-1).params,[5,null,null,'17']);
  writes.length=0;
  const success=await accountCall('reset-password',{email:user.email,code,password:'new-password'},q2);
  assert.equal(success.status,200);assert.equal(writes[2].params[0],'hash:new-password');assert.match(writes.at(-1).sql,/token_hash=NULL/);
  assert.equal(validCredential(key,readToken(key,token,now),{...user,password:'hash:new-password'}),false);
});
test('Brevo preview mail checks allowlist and provider acceptance',async()=>{
  let sent=0;
  const send=brevoMailer({...previewEnv,BREVO_API_KEY:'synthetic',BREVO_SENDER_EMAIL:'sender@example.test'},async(url,opts)=>{
    sent++;assert.equal(url,'https://api.brevo.com/v3/smtp/email');assert.equal(opts.redirect,'error');
    return {status:201,json:async()=>({messageId:'test'})};
  });
  await assert.rejects(()=>send('other@example.test','Test','Test'));
  await send(user.email,'Test','Test');assert.equal(sent,1);
});
const notificationCall=(method,path,body,q,overrides={})=>route({method,path:'/notifications/'+path,body,authorization:'Bearer '+token},{
  ...accountDeps,query:async(sql,params)=>sql.includes('FROM users')?[user]:q(sql,params),
  transaction:async fn=>fn(q),...overrides
});
test('notification preferences default, require confirmed email, and validate reminder settings',async()=>{
  const q=async sql=>sql.includes('FROM users')?[user]:[];
  const r=await notificationCall('GET','preferences',null,q);
  assert.equal(r.data.emailVerified,false);assert.equal(r.data.taskReminderTime,'09:00');
  const b={taskEmailEnabled:true,studyEmailEnabled:false,timeZone:'Asia/Kolkata',taskReminderTime:'09:00',studyLeadMinutes:15};
  assert.equal((await notificationCall('PUT','preferences',b,q)).status,403);
  assert.equal((await notificationCall('PUT','preferences',{...b,timeZone:'Not/AZone'},q)).status,400);
});
test('reminder verification persists incorrect attempts then confirms only own account',async()=>{
  const c={email:user.email,otp_hash:'hash:123456',expires_at:new Date((now+300)*1000).toISOString(),attempts:0};
  const writes=[];
  const q=async(sql,params)=>{writes.push({sql,params});return sql.includes('FROM users')?[user]:sql.includes('SELECT * FROM notification_email_challenges')?[c]:[];};
  assert.equal((await notificationCall('POST','email-verification/verify',{otp:'000000'},q)).status,400);
  assert.match(writes.at(-1).sql,/attempts=attempts\+1/);assert.deepEqual(writes.at(-1).params,['17']);
  writes.length=0;
  const r=await notificationCall('POST','email-verification/verify',{otp:'123456'},q);
  assert.equal(r.data.verified,true);assert.deepEqual(writes.at(-1).params,['17']);
  assert.match(writes.at(-1).sql,/otp_hash=NULL/);
});
test('push validation rejects unsafe hosts and invalid encryption keys; owner cannot be replaced',async()=>{
  const ecdh=createECDH('prime256v1');ecdh.generateKeys();
  const b={endpoint:'https://fcm.googleapis.com/fcm/send/test',p256dh:ecdh.getPublicKey().toString('base64url'),auth:Buffer.alloc(16,1).toString('base64url')};
  assert.ok(validPush(b));assert.ok(!validPush({...b,endpoint:'https://localhost/x'}));
  assert.ok(!validPush({...b,endpoint:'https://fcm.googleapis.com@evil.test/x'}));assert.ok(!validPush({...b,p256dh:'A'.repeat(87)}));
  const q=async sql=>sql.includes('FROM users')?[user]:sql.includes('FROM browser_push_subscriptions')?[{id:'existing',user_id:'99'}]:[];
  assert.equal((await notificationCall('POST','push/subscriptions',b,q)).status,409);
  const limited=async sql=>sql.includes('FROM users')?[user]:sql.includes('COUNT(*)')?[{total:5}]:[];
  assert.equal((await notificationCall('POST','push/subscriptions',b,limited)).status,429);
});

import {clientAddress,reserveAuthAttempt} from '../frontend/api/_rate-limit.mjs';
test('distributed auth rate counters limit account across addresses and reset after the window',async()=>{
  const map=new Map();
  const q=async(sql,p)=>{
    if(sql.startsWith('INSERT')){if(!map.has(p[0]))map.set(p[0],{window_start:p[1],attempts:0});return {};}
    if(sql.startsWith('SELECT'))return [map.get(p[0])];
    map.set(p[2],{window_start:p[0],attempts:p[1]});return {};
  };
  const tx=async fn=>fn(q);
  assert.equal(clientAddress('203.0.113.1'),'203.0.113.1');
  assert.equal(clientAddress('2001:0db8:0:0:0:0:0:1'),'[2001:db8::1]');
  assert.equal(clientAddress('203.0.113.1, 127.0.0.1'),null);
  const attempt=(ip,n=now)=>reserveAuthAttempt({path:'/auth/login',email:user.email,ip,key,transaction:tx,now:n});
  for(let i=0;i<10;i++)assert.equal(await attempt('203.0.113.1'),true);
  assert.equal(await attempt('203.0.113.2'),false);
  assert.equal(await attempt('203.0.113.1',now+900),true);
  assert.ok([...map.keys()].every(x=>/^[0-9a-f]{64}$/.test(x)));
});

test('production activation requires the separate enable flag and real schema',()=>{
  const config={VERCEL_ENV:'production',CAMPUSHUB_SERVERLESS_ENABLED:'1',CAMPUSHUB_PRODUCTION_READY:'1',
    DB_URL:'mysql://example.test:4000/campushub',DB_USERNAME:'production',DB_PASSWORD:'synthetic'};
  assert.equal(productionAllowed(config), true);
  assert.equal(productionAllowed({...config,VERCEL_ENV:'preview'}), false);
  assert.equal(productionAllowed({...config,CAMPUSHUB_PRODUCTION_READY:'0'}), false);
  assert.equal(productionAllowed({...config,DB_URL:'mysql://example.test:4000/campushub_preview'}), false);
});
