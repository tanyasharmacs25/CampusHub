/* Local UI smoke test. All API requests are intercepted; no live account is used.
 * Run: npm install --no-save playwright && npx playwright install chromium
 *      node tests/frontend-smoke.cjs
 * Set CHROMIUM_PATH to use an installed Chromium executable.
 */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const screenshots = process.env.SCREENSHOTS === '1';
const mime = {'.html':'text/html', '.css':'text/css', '.js':'text/javascript'};
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const file = path.join(root,'frontend',pathname === '/' ? 'index.html' : pathname);
  if (!file.startsWith(path.join(root,'frontend') + path.sep) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, {'Content-Type':mime[path.extname(file)] || 'application/octet-stream'});
  res.end(fs.readFileSync(file));
});
const shift = n => {const d = new Date();d.setDate(d.getDate()+n);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
const task = (id,name,category,priority,dueDate,completed=false,inProgress=false) => ({id,name,category,priority,dueDate,completed,inProgress,version:0,metadataMigrated:true,createdAt:shift(-3)+'T09:00:00Z',completedAt:completed?shift(-1)+'T09:00:00Z':null});
const tasks = [task(1,'Finish Java arrays practice','Java','high',shift(0)),task(2,'Review SQL joins','DBMS','medium',shift(1),false,true),task(3,'Submit web development assignment','Assignments','high',shift(2)),task(4,'Read software engineering notes','Revision','low',shift(-1),true),task(5,'Complete recursion exercises','DSA','medium',shift(-1),true)];
const sessions = [{id:1,subject:'Java programming',date:shift(0),time:'18:00',duration:60,completed:false},{id:2,subject:'Database systems',date:shift(1),time:'10:00',duration:90,completed:false},{id:3,subject:'Data structures',date:shift(-1),time:'15:00',duration:60,completed:true}];
const prefs={taskEmailEnabled:true,studyEmailEnabled:true,emailVerified:true,timeZone:'Asia/Kolkata',taskReminderTime:'09:00',studyLeadMinutes:15};
const demoUser={id:123,name:'Demo Student',email:'student@example.test'};
const demoToken='demo.'+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.fixture';
const issues=[], apiUnexpected=[];
async function main(){
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 try {
  for (const width of [1440,768,390]) {
   const context=await browser.newContext({viewport:{width,height:width===390?844:1000},timezoneId:'Asia/Kolkata',reducedMotion:'reduce',serviceWorkers:'block'});
   const page=await context.newPage();
   page.on('pageerror', e=>issues.push(e.message));
   await context.route('**/*',async route=>{
    const request=route.request(),u=new URL(request.url()),p=u.pathname,m=request.method();
    if(u.origin===url)return route.continue();
    if(u.hostname !== 'localhost' || u.port !== '8080')return route.abort();
    const cors={'Access-Control-Allow-Origin':url,'Access-Control-Allow-Headers':'Authorization, Content-Type, Accept','Access-Control-Allow-Methods':'GET, POST, PUT, DELETE, OPTIONS'};
    if(m==='OPTIONS')return route.fulfill({status:204,headers:cors});
    let body,status=200;
    if(p==='/api/health')body={status:'UP'};
    else if(p==='/api/auth/login')body={...demoUser,token:demoToken};
    else if(p==='/api/auth/forgot-password')body={message:'If an account exists, a reset code will be sent.'};
    else if(p==='/api/tasks/sync-version')body={version:2};
    else if(p==='/api/tasks' && m==='GET')body=tasks;
    else if(p==='/api/tasks' && m==='POST'){body={...task(100+width,'UI test task','Java','medium',shift(0)),...request.postDataJSON()};tasks.push(body);status=201;}
    else if(p==='/api/sessions')body=sessions;
    else if(p==='/api/notes')body={content:'Revision plan\n• Practice data structures\n• Review SQL joins and indexing\n• Complete the Spring Boot REST API exercise'};
    else if(p==='/api/notes/library')body={revision:0,notebooks:[]};
    else if(p==='/api/notifications/preferences')body=prefs;
    else if(p==='/api/notifications/push/public-key'){body={message:'Mock push is unavailable'};status=503;}
    else{apiUnexpected.push(m+' '+p);body={message:'Unhandled fixture request'};status=404;}
    return route.fulfill({status,contentType:'application/json',headers:cors,body:JSON.stringify(body)});
   });
   await page.goto(url);
   await page.locator('#loginForm').waitFor({state:'visible'});
   if(screenshots && width===1440)await page.screenshot({path:path.join(root,'docs/screenshots/sign-in.png')});
   await page.locator('#showForgot').click();
   assert.equal(await page.locator('#forgotForm').isVisible(),true);
   await page.locator('#forgotEmail').fill('student@example.test');
   await page.locator('#forgotForm button[type=submit]').click();
   await page.locator('#resetForm').waitFor({state:'visible'});
   await page.locator('#resetBack').click();
   await page.locator('#loginEmail').fill(demoUser.email);
   await page.locator('#loginPassword').fill('fake-demo-password');
   await page.locator('#loginForm button[type=submit]').click();
   await page.locator('#workspace').waitFor({state:'visible',timeout:15000});
   for(const view of ['dashboard','tasks','planner','calendar','analytics','focus','notes','backup']){
    await page.evaluate(v=>location.hash=v,view);
    await page.locator('#'+view).waitFor({state:'visible'});
    await page.waitForTimeout(100);
    const overflow=await page.evaluate(()=>({actual:document.documentElement.scrollWidth,viewport:innerWidth}));
    assert.ok(overflow.actual<=overflow.viewport+2,view+' at '+width+'px overflows: '+JSON.stringify(overflow));
    if(screenshots && ((width===1440&&['dashboard','tasks','planner','calendar','focus'].includes(view))||(width===390&&view==='dashboard')))await page.screenshot({path:path.join(root,'docs/screenshots/'+view+(width===390?'-mobile':'')+'.png')});
   }
   await page.evaluate(()=>location.hash='tasks');
   await page.locator('#tasks').waitFor({state:'visible'});
   await page.locator('#taskSearch').fill('SQL joins');
   assert.equal(await page.locator('#taskList').getByText('Review SQL joins',{exact:true}).count(),1);
   assert.equal(await page.locator('#taskList').getByText('Finish Java arrays practice',{exact:true}).count(),0);
   await page.locator('#taskSearch').clear();
   await page.locator('#taskBoardView').click();
   assert.equal(await page.locator('#taskBoard').isVisible(),true);
   await page.locator('#taskListView').click();
   if(width===1440){
    await page.locator('#taskInput').fill('UI test task');
    await page.locator('#taskForm button[type=submit]').click();
    await page.locator('#taskList').getByText('UI test task',{exact:true}).waitFor();
   }
   await page.locator('#themeToggle').click();
   assert.equal(await page.locator('#tasks').isVisible(),true);
   await page.locator('#openNotifications').click();
   await page.locator('#notificationDialog').waitFor({state:'visible'});
   await page.locator('#closeNotifications').click();
   await context.close();
   console.log('PASS '+width+'px: sign-in/recovery, 8 views, overflow, search, board, theme, notifications'+(width===1440?', task create':''));
  }
  assert.deepEqual(issues,[]);
  assert.deepEqual(apiUnexpected,[]);
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
