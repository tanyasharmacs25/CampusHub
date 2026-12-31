/* Tests the actual frontend's readiness and request functions under synthetic
 * HTTP responses. No live account, credentials, or backend is used. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'../frontend/script.js'),'utf8');
const code = source.slice(source.indexOf('    function renderBackendStatus()'), source.indexOf('    const apiRequest ='));
assert.ok(code.includes('async function request('));
function fixture(respond, warmup=240000){
  const nodes = {};
  const $ = id => nodes[id] ??= {hidden:false,disabled:false,dataset:{},textContent:'',addEventListener(){}};
  let now=1000000;
  const calls=[];
  const ctx = vm.createContext({
    $, console, AbortController, DOMException, Error, Promise, URLSearchParams, SERVERLESS:false,
    Date: {now:()=>now},
    setTimeout: (fn,ms)=>ms<=4000 ? setTimeout(()=>{now+=ms;fn()},0) : setTimeout(fn,ms),
    clearTimeout,
    fetch: async (url,options)=>{calls.push({url,method:options.method||'GET'});return respond(url,options,calls)},
    backendStatus:$('backendStatus'), backendRetry:$('backendRetry'), authScreen:$('authScreen'),
    authBusy:false, backendState:'checking',backendCheck:null,backendReadyAt:0,
    BACKEND_WARMUP_MS:warmup,BACKEND_READY_CACHE_MS:15000,API:'https://example.test/api',
    pendingRequests:new Set(),token:null,ending:false,setAuthMessage(){},endSession(){throw new Error('unexpected endSession')}
  });
  vm.runInContext(code,ctx);
  return {ctx,calls,nodes};
}
const json=(body,status=200)=>({ok:status>=200&&status<300,status,headers:{get:()=> 'application/json'},json:async()=>body});
const html=()=>({ok:true,status:200,headers:{get:()=> 'text/html'},json:async()=>{throw new Error('HTML is not JSON')}});
(async()=>{
 let probes=0;
 const a=fixture(url=>url.endsWith('/health') ? (++probes===1?html():json({status:'UP'})) : json({id:1}));
 const wake=a.ctx.ensureBackendReady();
 const login=a.ctx.request('/auth/login','POST',{email:'demo@example.test',password:'fixture'},false);
 assert.strictEqual(a.ctx.ensureBackendReady(),wake,'initial warmup is shared');
 await Promise.all([wake,login]);
 assert.deepEqual(a.calls.map(x=>x.method),['GET','GET','POST']);
 assert.equal(a.nodes.backendStatus.dataset.state,'ready');
 assert.equal(a.calls.filter(x=>x.method==='POST').length,1);
 console.log('PASS: HTML loading page, shared wakeup, one login POST after readiness');
 const b=fixture(()=>json({},404));
 await assert.rejects(b.ctx.request('/auth/login','POST',{},false),e=>e.backendConfiguration===true);
 assert.deepEqual(b.calls.map(x=>x.method),['GET']);
 assert.equal(b.nodes.backendRetry.hidden,false);
 console.log('PASS: configuration error stops credential submission');
 let ready=false;
 const c=fixture(()=>ready?json({status:'UP'}):html(),8000);
 await assert.rejects(c.ctx.request('/auth/login','POST',{},false),e=>e.backendNotReady===true);
 assert.equal(c.nodes.backendStatus.dataset.state,'unavailable');
 assert.equal(c.calls.filter(x=>x.method==='POST').length,0);
 ready=true; await c.ctx.ensureBackendReady(true);
 assert.equal(c.nodes.backendStatus.dataset.state,'ready');
 console.log('PASS: timeout, retry connection and recover readiness');
 const d=fixture(url=>url.endsWith('/health')?json({status:'UP'}):json({},401));
 await assert.rejects(d.ctx.request('/auth/login','POST',{},false),e=>e.status===401);
 assert.equal(d.calls.filter(x=>x.method==='POST').length,1);
 console.log('PASS: rejected credentials are not retried');
 // Forty-five transient gateway responses simulate a startup over the old
 // 150-second budget. A health failure must never cause an early auth POST.
 let healthProbes=0;
 const e=fixture(url=>url.endsWith('/health')? (++healthProbes<=45 ? json({},502) : json({status:'UP'})) : json({id:1}));
 await e.ctx.request('/auth/login','POST',{},false);
 assert.equal(healthProbes,46);
 assert.equal(e.calls.filter(x=>x.method==='POST').length,1);
 assert.equal(e.calls.at(-1).method,'POST');
 assert.equal(e.nodes.backendStatus.dataset.state,'ready');
 console.log('PASS: prolonged 502 cold start recovers beyond previous timeout');
 const f=fixture(()=>json({status:'UP'}));
 f.ctx.SERVERLESS=true;
 const routed = new URL(f.ctx.apiEndpoint('/tasks/42?version=5'), 'https://campushub.example');
 assert.equal(routed.pathname,'/api/candidate');
 assert.equal(routed.searchParams.get('route'),'/tasks/42');
 assert.equal(routed.searchParams.get('version'),'5');
 assert.equal(f.ctx.apiEndpoint('/health'),'/api/candidate?route=%2Fhealth');
 console.log('PASS: hosted requests use same-origin serverless routes; query versions preserved');

})().catch(e=>{console.error(e);process.exitCode=1;});
