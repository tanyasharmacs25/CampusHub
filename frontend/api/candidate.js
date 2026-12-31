import {clientAddress,reserveAuthAttempt} from './_rate-limit.mjs';
import {brevoMailer} from './_account.mjs';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import {databaseOptions, signingKey, route, previewAllowed, productionAllowed} from './_candidate-core.mjs';

let pool;
let key;

let dbCheck;
let dbCheckUntil=0;
async function previewDbCheck() {
  // Only the isolated test schema, never a production database. No rows or errors leave the server.
  if (!dbCheck || Date.now() >= dbCheckUntil) {
    dbCheckUntil=Date.now()+60000;
    dbCheck=(async()=>{
      let phase='configuration';
      try {
        const options=databaseOptions(process.env);
        if(options.database!=='campushub_preview')return 'configuration';
        signingKey(process.env.JWT_SECRET);
        phase='connection';
        pool ??= mysql.createPool(options);
        await pool.query({sql:'SELECT 1',timeout:5000});
        phase='schema';
        for(const table of ['users','tasks','study_sessions','notes','note_libraries','email_otps','password_resets','notification_preferences','notification_email_challenges','browser_push_subscriptions','serverless_auth_limits']) {
          await pool.query({sql:'SELECT 1 FROM '+table+' LIMIT 1',timeout:5000});
        }
        return 'UP';
      } catch (error) {
        const known=['ETIMEDOUT','ECONNREFUSED','ENOTFOUND','EAI_AGAIN','ECONNRESET','ER_ACCESS_DENIED_ERROR','ER_DBACCESS_DENIED_ERROR','ER_BAD_DB_ERROR','ER_NO_SUCH_TABLE','ER_TABLEACCESS_DENIED_ERROR','PROTOCOL_CONNECTION_LOST','HANDSHAKE_SSL_ERROR','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','SELF_SIGNED_CERT_IN_CHAIN','ERR_TLS_CERT_ALTNAME_INVALID','PROTOCOL_SEQUENCE_TIMEOUT','ER_NOT_SUPPORTED_AUTH_MODE'];
        console.warn('CampusHub preview database check:',known.includes(error?.code)?error.code:'OTHER');
        const code=error?.code;
        const message=String(error?.message??'');
        if(/ip.+(?:not allowed|not in|deny|denied|allowlist|whitelist)|not.+(?:allowed|whitelist|allowlist).+ip|access denied for ip/i.test(message))return 'network-allowlist';
        if(/certificate|ssl|tls/i.test(message))return 'tls';
        if(/access denied|authentication failed|password/i.test(message))return 'authentication';
        if(/timeout|timed out|connect ECONN|socket hang up/i.test(message))return 'network';
        if(['ETIMEDOUT','ECONNREFUSED','ENOTFOUND','EAI_AGAIN','ECONNRESET','PROTOCOL_CONNECTION_LOST','PROTOCOL_SEQUENCE_TIMEOUT'].includes(code))return 'network';
        if(['ER_ACCESS_DENIED_ERROR','ER_DBACCESS_DENIED_ERROR','ER_NOT_SUPPORTED_AUTH_MODE'].includes(code))return 'authentication';
        if(['ER_BAD_DB_ERROR','ER_NO_SUCH_TABLE','ER_TABLEACCESS_DENIED_ERROR'].includes(code))return 'schema';
        if(['HANDSHAKE_SSL_ERROR','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','SELF_SIGNED_CERT_IN_CHAIN','ERR_TLS_CERT_ALTNAME_INVALID'].includes(code))return 'tls';
        return phase==='configuration'?'configuration-invalid':phase==='schema'?'schema-query-failed':'connection-other';
      }
    })();
  }
  return dbCheck;
}
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method==='GET' && req.query.route==='/preview-db-check' &&
    process.env.VERCEL_ENV==='preview' && process.env.VERCEL_GIT_COMMIT_REF==='serverless-preview-stage-1' &&
    process.env.CAMPUSHUB_SERVERLESS_ENABLED==='1' && process.env.CAMPUSHUB_PREVIEW_DB_CHECK==='1' &&
    typeof process.env.CAMPUSHUB_PREVIEW_KEY==='string' && process.env.CAMPUSHUB_PREVIEW_KEY.length>=32) {
    const result=await previewDbCheck();
    return res.status(result==='UP'?200:503).json({status:result==='UP'?'UP':'UNAVAILABLE',mode:'preview-db-check',category:result});
  }
  const production=productionAllowed(process.env);
  if (!production && !previewAllowed(process.env,req.headers['x-campushub-preview-key'])) return res.status(404).json({message:'Not found'});
  try {
    key ??= signingKey(process.env.JWT_SECRET);
    const options=databaseOptions(process.env);
    if (options.database !== (production?'campushub':'campushub_preview')) return res.status(503).json({message:'Service configuration unavailable'});
    pool ??= mysql.createPool(options);
    const path = req.query.route;
    if (typeof path !== 'string') return res.status(400).json({message:'Route required'});
    if (['POST','PUT'].includes(req.method) && ((path!=='/notifications/email-verification/send'&&!req.headers['content-type']?.startsWith('application/json')) ||
      Number(req.headers['content-length'] || 0) > (path.startsWith('/auth/')?4096:1200000) ||
      Buffer.byteLength(JSON.stringify(req.body??null)) > (path.startsWith('/auth/')?4096:1200000))) return res.status(400).json({message:'Invalid request'});
    const transaction=async fn=>{
        const connection=await pool.getConnection();
        try {
          await connection.beginTransaction();
          const output=await fn(async(sql,values)=>(await connection.execute({sql,timeout:5000},values))[0]);
          await connection.commit();
          return output;
        } catch(e) {
          try { await connection.rollback(); } catch { connection.destroy(); }
          throw e;
        } finally { connection.release(); }
      };
    if(req.method==='POST'&&path.startsWith('/auth/')){
      const ip=clientAddress(req.headers['x-vercel-forwarded-for']);
      if(!ip)return res.status(503).json({message:'Request source unavailable'});
      if(!await reserveAuthAttempt({path,email:req.body?.email,ip,key,transaction})){
        res.setHeader('Retry-After','900');return res.status(429).json({message:'Too many attempts. Try again later.'});
      }
    }
    const result = await route({method:req.method,path,body:req.body,authorization:req.headers.authorization,version:req.query.version}, {
      key,compare:bcrypt.compare,query:async(sql,values)=>(await pool.execute({sql,timeout:5000},values))[0],
      writes:production||process.env.CAMPUSHUB_PREVIEW_WRITES==='1',
      emailWrites:production||process.env.CAMPUSHUB_PREVIEW_EMAIL_WRITES==='1',env:process.env,hash:value=>bcrypt.hash(value,10),mail:brevoMailer(process.env),
      transaction
    });
    if(result.status===204)return res.status(204).end();
    return res.status(result.status).json(result.data);
  } catch {
    // Never log credentials, SQL parameter values, JWTs or personal data.
    return res.status(503).json({message:'Service temporarily unavailable'});
  }
}
