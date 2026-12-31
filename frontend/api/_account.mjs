import {randomInt,randomBytes,createHash,timingSafeEqual} from 'node:crypto';
export const response=(status,data=null)=>({status,data});
export const message=(status,text)=>response(status,{message:text});
export const emailAddress=value=>typeof value==='string'&&value.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())?value.trim().toLowerCase():null;
export const sqlTime=(milliseconds)=>new Date(milliseconds).toISOString().replace('T',' ').replace('Z','');
export function millis(value){
  if(value==null)return -Infinity;
  const parsed=value instanceof Date?value.getTime():Date.parse(String(value).replace(' ','T').replace(/Z?$/,'Z'));
  if(!Number.isFinite(parsed))throw Error('Invalid stored date');
  return parsed;
}
export const otp=()=>String(randomInt(1000000)).padStart(6,'0');
const passwordOK=p=>typeof p==='string'&&p.trim()&&p.length>=8&&p.length<=72&&Buffer.byteLength(p)<=72;
export const allowedRecipient=(env,email)=>!!email&&(env.VERCEL_ENV==='production'&&env.CAMPUSHUB_PRODUCTION_READY==='1'&&env.CAMPUSHUB_SERVERLESS_ENABLED==='1'&&emailAddress(email)===email||emailAddress(env.CAMPUSHUB_PREVIEW_EMAIL_RECIPIENT)===email);
export const authRoute=(method,path)=>method==='POST'&&['/auth/register','/auth/resend-otp','/auth/verify-otp','/auth/forgot-password','/auth/reset-password'].includes(path);
const forgotResponse=()=>message(200,'If an account exists and delivery is available, a reset code will be sent.');
const invalidReset=()=>message(400,'Invalid or expired reset code');
const digest=value=>createHash('sha256').update(value).digest('hex');
const hashEqual=(a,b)=>typeof a==='string'&&a.length===64&&/^[0-9a-f]{64}$/.test(a)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const duplicate=e=>e?.code==='ER_DUP_ENTRY'||e?.errno===1062;
export async function account({path,body},deps){
  const {transaction,compare,hash,mail,writes,emailWrites,env}=deps;
  const now=(deps.now??Math.floor(Date.now()/1000))*1000;
  if(!writes||!emailWrites)return message(404,'Preview account changes disabled');
  const email=emailAddress(body?.email);
  if(!email)return message(400,'Invalid email');
  // Explicit recipient allowlist: preview cannot send codes to arbitrary people.
  if(!allowedRecipient(env,email))return path==='/auth/forgot-password'?forgotResponse():message(404,'Preview test account unavailable');
  if(path==='/auth/register'&&(!passwordOK(body.password)||typeof body.name!=='string'||!body.name.trim()||body.name.length>100))return message(400,'Invalid registration');
  if(path==='/auth/verify-otp'&&(typeof body.otp!=='string'||!/^\d{6}$/.test(body.otp)))return message(400,'Invalid OTP');
  if(path==='/auth/reset-password'&&(!passwordOK(body.password)||typeof body.code!=='string'||! /^[A-Za-z0-9_-]{32}$/.test(body.code)))return invalidReset();
  try {
    return await transaction(async q=>{
      const [user]=await q('SELECT id,name,email,password FROM users WHERE email=? FOR UPDATE',[email]);
      if(path==='/auth/forgot-password'||path==='/auth/reset-password'){
        if(!user)return path==='/auth/forgot-password'?forgotResponse():invalidReset();
        const [r]=await q('SELECT * FROM password_resets WHERE user_id=? FOR UPDATE',[user.id]);
        if(path==='/auth/forgot-password'){
          const sameWindow=r&&now-millis(r.window_started_at)<86400000;
          const sends=sameWindow?Number(r.sends_in_window):0;
          if((r&&now-millis(r.last_sent_at)<60000)||sends>=5)return forgotResponse();
          const code=randomBytes(24).toString('base64url');
          const values=[digest(code),sqlTime(now+600000),sqlTime(now),sameWindow?r.window_started_at:sqlTime(now),sends+1];
          if(r)await q('UPDATE password_resets SET token_hash=?,expires_at=?,last_sent_at=?,window_started_at=?,sends_in_window=?,attempts=0 WHERE user_id=?',[...values,user.id]);
          else await q('INSERT INTO password_resets (token_hash,expires_at,last_sent_at,window_started_at,sends_in_window,attempts,user_id) VALUES (?,?,?,?,?,0,?)',[...values,user.id]);
          try{await mail(email,'CampusHub - Password reset','Copy this reset code into CampusHub: '+code+'\n\nThe code expires in 10 minutes and can be used once. If you did not request it, ignore this email.');}
          catch{await q('UPDATE password_resets SET token_hash=NULL,expires_at=NULL WHERE user_id=?',[user.id]);}
          return forgotResponse();
        }
        if(!r?.token_hash||now>=millis(r.expires_at)||Number(r.attempts)>=5)return invalidReset();
        if(!hashEqual(r.token_hash,digest(body.code))){
          const attempts=Number(r.attempts)+1;
          await q('UPDATE password_resets SET attempts=?,token_hash=?,expires_at=? WHERE user_id=?',[attempts,attempts>=5?null:r.token_hash,attempts>=5?null:r.expires_at,user.id]);
          return invalidReset(); // Commit failed-attempt counter.
        }
        await q('UPDATE users SET password=? WHERE id=?',[await hash(body.password),user.id]);
        await q('UPDATE password_resets SET token_hash=NULL,expires_at=NULL WHERE user_id=?',[user.id]);
        return message(200,'Password updated. Sign in again.');
      }
      if(user)return message(409,'Email is already registered');
      const [pending]=await q('SELECT * FROM email_otps WHERE email=? FOR UPDATE',[email]);
      if(path==='/auth/verify-otp'){
        if(!pending)return message(404,'No pending registration found');
        if(now>=millis(pending.expires_at))return message(400,'OTP expired. Please request a new OTP');
        if(Number(pending.attempts)>=5)return message(429,'Maximum attempts reached. Request a new OTP');
        if(!await compare(body.otp,pending.otp_hash)){
          await q('UPDATE email_otps SET attempts=attempts+1 WHERE email=?',[email]);
          return message(400,'Invalid OTP'); // Commit failure counter.
        }
        const result=await q('INSERT INTO users (name,email,password) VALUES (?,?,?)',[pending.name,email,pending.password_hash]);
        const id=Number(result.insertId);if(!Number.isSafeInteger(id)||id<=0)throw Error('Invalid account ID');
        await q('DELETE FROM email_otps WHERE email=?',[email]);
        return response(201,{message:'Email verified successfully',id,name:pending.name,email,verified:true});
      }
      if(path==='/auth/resend-otp'&&!pending)return message(404,'No pending registration found');
      if(pending&&now-millis(pending.last_sent_at)<60000)return message(429,'Please wait 60 seconds before requesting another OTP');
      const name=path==='/auth/register'?body.name.trim():pending.name;
      const passwordHash=path==='/auth/register'?await hash(body.password):pending.password_hash;
      const code=otp(), values=[name,passwordHash,await hash(code),sqlTime(now+300000),sqlTime(now),email];
      if(pending)await q('UPDATE email_otps SET name=?,password_hash=?,otp_hash=?,expires_at=?,last_sent_at=?,attempts=0 WHERE email=?',values);
      else await q('INSERT INTO email_otps (name,password_hash,otp_hash,expires_at,last_sent_at,email,attempts) VALUES (?,?,?,?,?,?,0)',values);
      // On delivery failure, roll back the new registration OTP.
      try{await mail(email,'CampusHub - Email Verification','Your email verification code is: '+code+'\n\nThis code expires in 5 minutes. Do not share this code.');}
      catch{throw Object.assign(Error('Mail unavailable'),{mailUnavailable:true});}
      return response(200,path==='/auth/register'?{message:'OTP sent to your email',email:body.email.trim(),requiresVerification:true,expiresIn:300,resendAfter:60}:{message:'New OTP sent successfully',expiresIn:300,resendAfter:60});
    });
  }catch(e){
    if(e.mailUnavailable)return message(503,'Email delivery is temporarily unavailable. Try again later.');
    if(duplicate(e))return message(409,'Account changed. Try again.');
    throw e;
  }
}
export function brevoMailer(env,fetcher=fetch){
  return async(to,subject,textContent)=>{
    if(!allowedRecipient(env,to)||!env.BREVO_API_KEY||!env.BREVO_SENDER_EMAIL)throw Error('Preview email not configured');
    const r=await fetcher('https://api.brevo.com/v3/smtp/email',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{'api-key':env.BREVO_API_KEY,'content-type':'application/json',accept:'application/json'},
      body:JSON.stringify({sender:{email:env.BREVO_SENDER_EMAIL,name:env.BREVO_SENDER_NAME||'CampusHub'},to:[{email:to}],subject,textContent})});
    if(r.status!==201)throw Error('Email unavailable');
    const b=await r.json();if(typeof b.messageId!=='string'||!b.messageId.trim())throw Error('Email unavailable');
  };
}
