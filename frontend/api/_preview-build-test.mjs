// Opt-in build-only integration smoke test: synthetic data, one rolled-back transaction.
import assert from 'node:assert/strict';
import {randomBytes,createECDH,createHash} from 'node:crypto';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import {route,databaseOptions} from './_candidate-core.mjs';
import {reserveAuthAttempt} from './_rate-limit.mjs';

async function main(){
  if(process.env.VERCEL_ENV!=='preview' || process.env.VERCEL_GIT_COMMIT_REF!=='serverless-preview-stage-1' ||
     process.env.CAMPUSHUB_PREVIEW_INTEGRATION!=='1')return;
  let c, started=false, passed=0;
  try {
    const cfg=databaseOptions(process.env);
    // Exact dedicated instance user; refuse credentials for any other cluster or schema.
    assert.equal(cfg.database,'campushub_preview');
    assert.equal(createHash('sha256').update(cfg.user).digest('hex'),'e8aacdafda05c64bc34ed3c275a402c848c9f920901699b4867ce633aa2e3a8a');
    c=await mysql.createConnection(cfg);
    await c.beginTransaction();started=true;
    const query=async(sql,values=[]) => (await c.execute({sql,timeout:5000},values))[0];
    let counter=0;
    const transaction=async fn=>{
      const save='preview_sp_'+(++counter);
      await c.query('SAVEPOINT '+save);
      try{const result=await fn(query);await c.query('RELEASE SAVEPOINT '+save);return result;}
      catch(e){await c.query('ROLLBACK TO SAVEPOINT '+save);await c.query('RELEASE SAVEPOINT '+save);throw e;}
    };
    const key=randomBytes(64),now=Math.floor(Date.now()/1000),nonce=randomBytes(10).toString('hex');

    const email='preview-a-'+nonce+'@example.test',emailB='preview-b-'+nonce+'@example.test',password=randomBytes(24).toString('base64url');
    const ecdh=createECDH('prime256v1');ecdh.generateKeys();
    const env={CAMPUSHUB_PREVIEW_EMAIL_RECIPIENT:email,CAMPUSHUB_VAPID_PUBLIC_KEY:ecdh.getPublicKey().toString('base64url'),CAMPUSHUB_VAPID_PRIVATE_KEY:ecdh.getPrivateKey().toString('base64url')};
    // Rare leading zero private scalar: fixed-length encoding required by the API.
    env.CAMPUSHUB_VAPID_PRIVATE_KEY=Buffer.concat([Buffer.alloc(32-ecdh.getPrivateKey().length),ecdh.getPrivateKey()]).toString('base64url');
    const mail=[];
    const common={key,now,query,transaction,compare:bcrypt.compare,hash:x=>bcrypt.hash(x,10),writes:true,emailWrites:true,env,mail:async(...x)=>mail.push(x)};
    const api=(method,path,body=null,token=null,version=null,override={})=>route({method,path,body,authorization:token?'Bearer '+token:undefined,version},{...common,...override});
    const expect=async(p,status)=>{const r=await p;assert.equal(r.status,status); passed++;return r.data;};
    await expect(api('POST','/auth/register',{email,name:'Student A',password}),200);
    const firstCode=mail.at(-1)[2].match(/\b\d{6}\b/)[0];
    const wrong=firstCode==='000000'?'000001':'000000';
    await expect(api('POST','/auth/verify-otp',{email,otp:wrong}),400);
    assert.equal(Number((await query('SELECT attempts FROM email_otps WHERE email=?',[email]))[0].attempts),1);
    await expect(api('POST','/auth/verify-otp',{email,otp:firstCode}),201);
    assert.equal((await query('SELECT email FROM email_otps WHERE email=?',[email])).length,0);
    await query('INSERT INTO users (name,email,password) VALUES (?,?,?)',['Student B',emailB,await bcrypt.hash(password,10)]);
    const a=(await expect(api('POST','/auth/login',{email,password}),200)).token;
    const b=(await expect(api('POST','/auth/login',{email:emailB,password}),200)).token;
    const t=await expect(api('POST','/tasks',{name:'Java',dueDate:'2026-12-30',category:'CS'},a),201);
    await expect(api('GET','/tasks/'+t.id,null,b),404);
    assert.deepEqual(await expect(api('GET','/tasks',null,b),200),[]);
    const changed=await expect(api('PUT','/tasks/'+t.id,{name:'Updated',version:t.version,completed:true},a),200);
    assert.equal(changed.version,t.version+1);
    await expect(api('PUT','/tasks/'+t.id,{name:'Stale',version:t.version},a),409);
    await expect(api('DELETE','/tasks/'+t.id,null,b),404);
    const legacy=await expect(api('POST','/tasks',{name:'Legacy'},a),201);
    await expect(api('PUT','/tasks/metadata/migrate',[{id:legacy.id,category:'Imported'},{id:9999999,category:'Invalid'}],a),404);
    assert.equal((await expect(api('GET','/tasks/'+legacy.id,null,a),200)).metadataMigrated,false);
    const session=await expect(api('POST','/sessions',{subject:'DBMS',date:'2026-12-30',time:'12:00',duration:30},a),201);
    await expect(api('GET','/sessions/'+session.id,null,b),404);
    await expect(api('PUT','/sessions/'+session.id,{subject:'DBMS',date:'2026-12-30',time:'13:00',duration:45},a),200);
    await expect(api('PUT','/notes',{content:'Private A'},a),200);
    assert.equal((await expect(api('GET','/notes',null,b),200)).content,'');
    await expect(api('PUT','/notes/library',{revision:0,notebooks:[]},a),200);
    await expect(api('PUT','/notes/library',{revision:0,notebooks:[]},a),409);
    const preferences={taskEmailEnabled:true,studyEmailEnabled:true,timeZone:'Asia/Kolkata',taskReminderTime:'09:00',studyLeadMinutes:15};
    await expect(api('PUT','/notifications/preferences',preferences,a),403);
    await expect(api('POST','/notifications/email-verification/send',null,a),200);
    const verifyCode=mail.at(-1)[2].match(/\b\d{6}\b/)[0];
    await expect(api('POST','/notifications/email-verification/verify',{otp:verifyCode},a),200);
    assert.equal((await expect(api('PUT','/notifications/preferences',preferences,a),200)).emailVerified,true);
    const push=await expect(api('POST','/notifications/push/subscriptions',{endpoint:'https://fcm.googleapis.com/fcm/send/'+nonce,p256dh:ecdh.getPublicKey().toString('base64url'),auth:Buffer.alloc(16,2).toString('base64url')},a),200);
    assert.equal((await expect(api('GET','/notifications/push/subscriptions/'+push.id,null,b),200)).active,false);
    await expect(api('DELETE','/notifications/push/subscriptions/'+push.id,null,b),204);
    assert.equal((await expect(api('GET','/notifications/push/subscriptions/'+push.id,null,a),200)).active,true);
    await expect(api('POST','/auth/forgot-password',{email}),200);
    const code=mail.at(-1)[2].match(/[A-Za-z0-9_-]{32}/)[0];
    await expect(api('POST','/auth/reset-password',{email,code,password:'ChangedPassword123!'}),200);
    await expect(api('GET','/tasks',null,a),401);
    await expect(api('POST','/auth/reset-password',{email,code,password:'ChangedPassword123!'}),400);
    await expect(api('POST','/auth/login',{email,password:'ChangedPassword123!'}),200);
    for(let i=0;i<10;i++)assert.equal(await reserveAuthAttempt({path:'/auth/login',email,ip:'127.0.0.1',key,transaction,now}),true);
    assert.equal(await reserveAuthAttempt({path:'/auth/login',email,ip:'127.0.0.2',key,transaction,now}),false);
    assert.equal(await reserveAuthAttempt({path:'/auth/login',email,ip:'127.0.0.1',key,transaction,now:now+900}),true);

    await c.rollback();started=false;
    // Confirm synthetic users did not persist.
    assert.equal((await query('SELECT id FROM users WHERE email IN (?,?)',[email,emailB])).length,0);
    console.log('CampusHub integration: PASS; '+passed+' route responses verified; transaction rolled back; no real email sent.');
  } catch {
    console.error('CampusHub integration: FAIL after '+passed+' verified route responses.');
    process.exitCode=1;
  } finally {
    if(c){if(started){try{await c.rollback();}catch{c.destroy();}}await c.end().catch(()=>{});}
  }
}
await main();
