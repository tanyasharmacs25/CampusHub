import {account,authRoute} from './_account.mjs';
import {notifications,notificationRoute} from './_notifications.mjs';
import {workspace,workspaceRoute} from './_workspace.mjs';
import { createHmac, timingSafeEqual } from 'node:crypto';

const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const digest = (algorithm, key, message) => createHmac(algorithm, key).update(message).digest('base64url');
const equals = (a, b) => typeof a === 'string' && typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export function signingKey(secret) {
  if (typeof secret !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(secret.trim())) throw Error('Invalid signing key');
  const key = Buffer.from(secret.trim(), 'base64');
  if (key.length < 32) throw Error('Invalid signing key');
  return key;
}
function algorithm(key) {
  return key.length >= 64 ? ['HS512', 'sha512'] : key.length >= 48 ? ['HS384', 'sha384'] : ['HS256', 'sha256'];
}
function version(key, user) {
  return digest('sha256', key, 'campushub-token-version:' + user.id + ':' + user.password);
}
export function issueToken(key, user, now = Math.floor(Date.now()/1000)) {
  const [alg, hash] = algorithm(key);
  const message = b64({alg}) + '.' + b64({sub:user.email,credentialVersion:version(key,user),iat:now,exp:now+3600});
  return message + '.' + digest(hash,key,message);
}
export function readToken(key, token, now = Math.floor(Date.now()/1000)) {
  try {
    if (typeof token !== 'string' || token.length > 4096) return null;
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) return null;
    const header = JSON.parse(Buffer.from(parts[0],'base64url'));
    const [alg, hash] = algorithm(key);
    if (header.alg !== alg || !equals(parts[2],digest(hash,key,parts.slice(0,2).join('.')))) return null;
    const claims = JSON.parse(Buffer.from(parts[1],'base64url'));
    if (typeof claims.sub !== 'string' || typeof claims.credentialVersion !== 'string' ||
        !Number.isSafeInteger(claims.exp) || claims.exp <= now || (claims.nbf != null && (!Number.isSafeInteger(claims.nbf) || claims.nbf > now))) return null;
    return claims;
  } catch { return null; }
}
export function validCredential(key, claims, user) {
  return !!user && !!claims && user.email === claims.sub && equals(claims.credentialVersion,version(key,user));
}

export function databaseOptions(env) {
  const url = new URL(String(env.DB_URL || '').replace(/^jdbc:/,''));
  if (url.protocol !== 'mysql:' || !url.hostname || !url.pathname.slice(1) || url.username || url.password ||
      !env.DB_USERNAME || !env.DB_PASSWORD) throw Error('Invalid database settings');
  return {host:url.hostname,port:Number(url.port||3306),database:decodeURIComponent(url.pathname.slice(1)),
    user:env.DB_USERNAME,password:env.DB_PASSWORD,ssl:{rejectUnauthorized:true,verifyIdentity:true,minVersion:'TLSv1.2'},
    timezone:'Z',dateStrings:true,supportBigNumbers:true,bigNumberStrings:true,
    connectionLimit:5,waitForConnections:true,queueLimit:15,connectTimeout:5000,enableKeepAlive:true};
}
const response = (status, data) => ({status,data});
const unauthorized = () => response(401,{message:'Invalid email or password'});
const n = value => {
  const converted = Number(value);
  if (!Number.isSafeInteger(converted)) throw Error('Invalid numeric ID');
  return converted;
};
const time = value => {
  if(value==null)return null;
  const match=/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?$/.exec(value);
  if(!match)throw Error('Invalid stored timestamp');
  const fraction=(match[3]??'').padEnd(6,'0');
  return match[1]+'T'+match[2]+(fraction==='000000'?'':'.'+(fraction.endsWith('000')?fraction.slice(0,3):fraction))+'Z';
};
const task = row => ({id:n(row.id),name:row.name,completed:!!row.completed,priority:row.priority,
  category:row.category??'',dueDate:row.due_date??'',inProgress:!row.completed&&!!row.in_progress,
  createdAt:time(row.created_at),completedAt:row.completed?time(row.completed_at):null,
  metadataMigrated:!!row.metadata_migrated,version:n(row.task_version)});
const session = row => ({id:n(row.id),subject:row.subject,date:row.date,time:row.time,duration:n(row.duration),completed:!!row.completed});
const userQuery = 'SELECT id, name, email, password FROM users WHERE email = ? LIMIT 1';
const dummyHash = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
export async function route({method,path,body,authorization,version}, {query,compare,key,now,transaction,writes=false,emailWrites=false,env={},hash,mail}) {
  if (method === 'GET' && path === '/health') {
    await query('SELECT 1',[]);
    return response(200,{status:'UP',mode:productionAllowed(env)?'serverless':'preview'});
  }
  if (method === 'POST' && path === '/auth/login') {
    if (!body || typeof body.email !== 'string' || typeof body.password !== 'string' || !body.password.trim() ||
        body.email.length > 254 || body.password.length > 72 || Buffer.byteLength(body.password,'utf8') > 72 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()))
      return response(400,{message:'Enter a valid email and password'});
    const [user] = await query(userQuery,[body.email.trim().toLowerCase()]);
    const matched = await compare(body.password,user?.password || dummyHash);
    if (!user || !matched) return unauthorized();
    return response(200,{id:n(user.id),name:user.name,email:user.email,token:issueToken(key,user,now)});
  }
  if(authRoute(method,path))return account({path,body},{transaction,compare,hash,mail,writes,emailWrites,env,now});
  if (!notificationRoute(method,path) && !workspaceRoute(method,path) && (method !== 'GET' || !['/tasks','/sessions','/notes','/notes/library','/tasks/sync-version'].includes(path)))
    return response(404,{message:'Not implemented in preview'});
  const claims = readToken(key,authorization?.startsWith('Bearer ') ? authorization.slice(7):null,now);
  if (!claims) return response(401,{message:'Unauthorized'});
  const [user] = await query(userQuery,[claims.sub]);
  if (!validCredential(key,claims,user)) return response(401,{message:'Unauthorized'});
  if(notificationRoute(method,path))return notifications({method,path,body},{query,transaction,user,writes,emailWrites,env,hash,compare,mail,now});
  if (workspaceRoute(method,path)) return workspace({method,path,body,version},{query,transaction,user:user.id,task,session,writes});
  if (path === '/tasks/sync-version') return response(200,{version:2});
  if (path === '/tasks') return response(200,(await query(
    'SELECT id,name,completed,priority,category,due_date,in_progress,created_at,completed_at,metadata_migrated,task_version FROM tasks WHERE user_id = ? ORDER BY id ASC',[user.id])).map(task));
  if (path === '/sessions') return response(200,(await query(
    'SELECT id,subject,date,time,duration,completed FROM study_sessions WHERE user_id = ? ORDER BY id ASC',[user.id])).map(session));
  if (path === '/notes') {
    const [note] = await query('SELECT id,content FROM notes WHERE user_id = ? LIMIT 1',[user.id]);
    return response(200,note ? {id:n(note.id),content:note.content} : {id:null,content:''});
  }
  const [library] = await query('SELECT revision,library_json FROM note_libraries WHERE user_id = ? LIMIT 1',[user.id]);
  return response(200,library ? {revision:n(library.revision),notebooks:JSON.parse(library.library_json)} : {revision:0,notebooks:[]});
}
export function previewAllowed(env, provided) {
  return env.VERCEL_ENV === 'preview' && env.CAMPUSHUB_SERVERLESS_ENABLED === '1' &&
      typeof env.CAMPUSHUB_PREVIEW_KEY === 'string' && env.CAMPUSHUB_PREVIEW_KEY.length >= 32 &&
      equals(provided,env.CAMPUSHUB_PREVIEW_KEY);
}

// Production activation is independent of the preview key and opt-in flags.
export function productionAllowed(env) {
  if (env.VERCEL_ENV !== 'production' || env.CAMPUSHUB_SERVERLESS_ENABLED !== '1' ||
      env.CAMPUSHUB_PRODUCTION_READY !== '1') return false;
  try { return databaseOptions(env).database === 'campushub'; } catch { return false; }
}
