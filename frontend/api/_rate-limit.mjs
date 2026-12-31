import {createHmac} from 'node:crypto';
import {isIP} from 'node:net';
import {emailAddress} from './_account.mjs';

const limitWindow=900; // 15 minutes; count all attempts, not only failures.
const bucket=(key,scope,value)=>createHmac('sha256',key).update('campushub-rate-limit:'+scope+':'+value).digest('hex');
export function clientAddress(header){
  if(typeof header!=='string')return null;
  const ip=header.trim();
  if(isIP(ip)===4)return ip;
  if(isIP(ip)===6){
    try{return new URL('http://['+ip+']/').hostname.toLowerCase();}catch{return null;}
  }
  return null;
}
export async function reserveAuthAttempt({path,email,ip,key,transaction,now=Math.floor(Date.now()/1000)}){
  const normalized=emailAddress(email);
  if(!ip||!Number.isSafeInteger(now))return false;
  const scope=path==='/auth/login'?'login':'account';
  const windowStart=Math.floor(now/limitWindow)*limitWindow;
  const source=bucket(key,scope+':source',ip);
  const account=normalized?bucket(key,scope+':account',normalized):null;
  async function reserve(q,id,max){
    await q('INSERT INTO serverless_auth_limits (bucket,window_start,attempts) VALUES (?,?,0) ON DUPLICATE KEY UPDATE bucket=bucket',[id,windowStart]);
    const [row]=await q('SELECT window_start,attempts FROM serverless_auth_limits WHERE bucket=? FOR UPDATE',[id]);
    if(!row)throw Error('Missing rate counter');
    const count=Number(row.window_start)===windowStart?Number(row.attempts):0;
    if(!Number.isSafeInteger(count)||count<0)throw Error('Invalid rate counter');
    if(count>=max)return false;
    await q('UPDATE serverless_auth_limits SET window_start=?,attempts=? WHERE bucket=?',[windowStart,count+1,id]);
    return true;
  }
  // Always charge source first, even when an individual account is limited.
  return transaction(async q=>{
    if(!await reserve(q,source,scope==='login'?30:20))return false;
    if(account&&!await reserve(q,account,scope==='login'?10:12))return false;
    return true;
  });
}
