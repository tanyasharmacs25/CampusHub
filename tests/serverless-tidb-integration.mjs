import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes,createECDH} from 'node:crypto';
import mysql from '../frontend/node_modules/mysql2/promise.js';
import bcrypt from '../frontend/node_modules/bcryptjs/index.js';
import {route} from '../frontend/api/_candidate-core.mjs';
import {reserveAuthAttempt} from '../frontend/api/_rate-limit.mjs';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
test('disposable TiDB: SQL, transaction rollback, account isolation, OTP, reset, reminders and rate limit', {timeout:180000},async()=>{
  // The integration runner deliberately accepts no remote database settings.
  // It connects only to an isolated TiDB container bound to loopback in CI.
  assert.equal(process.env.CAMPUSHUB_DISPOSABLE_TIDB,'1','Only run against disposable CI TiDB');
  const cfg={host:'127.0.0.1',port:4000,user:'root',password:'',connectTimeout:2000,dateStrings:true,timezone:'Z',supportBigNumbers:true,bigNumberStrings:true};
  let admin;
  for(let i=0;i<60;i++){
    try{admin=await mysql.createConnection(cfg);break;}catch{await wait(1500);}
  }
  assert.ok(admin,'Disposable TiDB did not start');
  const schema='campushub_preview_'+randomBytes(8).toString('hex');
  let pool;
  try{
    await admin.query('CREATE DATABASE '+schema);
    pool=mysql.createPool({...cfg,database:schema,connectionLimit:4});
    const query=async(sql,values=[]) => (await pool.execute(sql,values))[0];
    for(const file of ['./serverless-schema.sql','../database/05-serverless-auth-limits.sql']){
      const sql=(await readFile(new URL(file,import.meta.url),'utf8')).replace(/^--.*$/gm,'');
      for(const statement of sql.split(';').map(x=>x.trim()).filter(Boolean))await pool.query(statement);
    }
    const transaction=async fn=>{
      const c=await pool.getConnection();
      try{await c.beginTransaction();const result=await fn(async(sql,values)=>(await c.execute(sql,values))[0]);await c.commit();return result;}
      catch(e){await c.rollback();throw e;}finally{c.release();}
    };
    const key=Buffer.alloc(64,42),now=1700000000;
    const email='student-a@example.test',emailB='student-b@example.test',password='TestPassword123!';
    const ecdh=createECDH('prime256v1');ecdh.generateKeys();
    const env={CAMPUSHUB_PREVIEW_EMAIL_RECIPIENT:email,CAMPUSHUB_VAPID_PUBLIC_KEY:ecdh.getPublicKey().toString('base64url'),CAMPUSHUB_VAPID_PRIVATE_KEY:ecdh.getPrivateKey().toString('base64url')};
    // Rare leading zero private scalar: fixed-length encoding required by the API.
    env.CAMPUSHUB_VAPID_PRIVATE_KEY=Buffer.concat([Buffer.alloc(32-ecdh.getPrivateKey().length),ecdh.getPrivateKey()]).toString('base64url');
    const mail=[];
    const common={key,now,query,transaction,compare:bcrypt.compare,hash:x=>bcrypt.hash(x,10),writes:true,emailWrites:true,env,mail:async(...x)=>mail.push(x)};
    const api=(method,path,body=null,token=null,version=null,override={})=>route({method,path,body,authorization:token?'Bearer '+token:undefined,version},{...common,...override});
    const expect=async(p,status)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.data));return r.data;};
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
    const push=await expect(api('POST','/notifications/push/subscriptions',{endpoint:'https://fcm.googleapis.com/fcm/send/test',p256dh:ecdh.getPublicKey().toString('base64url'),auth:Buffer.alloc(16,2).toString('base64url')},a),200);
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
  } finally {
    if(pool)await pool.end();
    // Only a random schema created above on the disposable loopback container.
    await admin.query('DROP DATABASE IF EXISTS '+schema);
    await admin.end();
  }
});
