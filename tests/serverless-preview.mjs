import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { route, signingKey, issueToken, readToken, validCredential, previewAllowed, databaseOptions } from '../frontend/api/_candidate-core.mjs';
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
