// Preview workspace writes. The caller must authenticate and explicitly enable writes.
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const bad=message=>fail(400,message);
const conflict=()=>fail(409,'Changed on another device');
const result=(status,data=null)=>({status,data});
const safeInt=(x,min=0)=>Number.isSafeInteger(x)&&x>=min;
const idValue=x=>{const id=Number(x);if(!safeInt(id,1))bad('Invalid ID');return id;};
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const validText=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
const has=(x,k)=>x[k]!==null&&x[k]!==undefined;
const booleanFields=(b,keys)=>{for(const k of keys)if(has(b,k)&&typeof b[k]!=='boolean')bad('Invalid boolean field');};
function date(x,optional=false){
  if(optional&&(x==null||x===''))return null;
  if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x)||+x.slice(0,4)<1000)bad('Invalid date');
  const d=new Date(x+'T00:00:00Z');
  if(!Number.isFinite(d.valueOf())||d.toISOString().slice(0,10)!==x)bad('Invalid date');
  return x;
}
function timestamp(x){
  if(x==null||x==='')return null;
  if(typeof x!=='string'||x.length>40||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(x))bad('Invalid history date');
  date(x.slice(0,10));
  if(+x.slice(11,13)>23||+x.slice(14,16)>59||+x.slice(17,19)>59)bad('Invalid history date');
  const fraction=(x.match(/\.(\d+)Z$/)?.[1]??'').padEnd(6,'0').slice(0,6);
  return x.slice(0,19).replace('T',' ')+'.'+fraction;
}
function category(x){
  if(x==null)return null;
  if(typeof x!=='string'||x.length>40)bad('Invalid task category');
  return x.trim()||null;
}
function validateTask(b){
  if(!object(b)||!validText(b.name,255))bad('Enter a valid task name');
  if(has(b,'priority')&&(typeof b.priority!=='string'||! /^(low|medium|high)$/i.test(b.priority)))bad('Invalid priority');
  if(has(b,'version')&&!safeInt(b.version))bad('Invalid task version');
  booleanFields(b,['completed','inProgress','preserveHistory']);
  category(b.category);date(b.dueDate,true);
}
function extras(row,b){
  if(has(b,'category'))row.category=category(b.category);
  if(has(b,'dueDate'))row.due_date=date(b.dueDate,true);
  if(has(b,'inProgress'))row.in_progress=b.inProgress;
  if(row.completed)row.in_progress=false;
  if(['category','dueDate','inProgress'].some(k=>has(b,k)))row.metadata_migrated=true;
}
function compareVersion(row,version){if(version!=null&&Number(row.task_version)!==version)conflict();}
const taskColumns='id,name,completed,priority,category,due_date,in_progress,created_at,completed_at,metadata_migrated,task_version';
const sessionColumns='id,subject,date,time,duration,completed';
const ownTask=async(q,id,user,lock=true)=>{
  const [r]=await q('SELECT '+taskColumns+' FROM tasks WHERE id = ? AND user_id = ?'+(lock?' FOR UPDATE':''),[id,user]);
  if(!r)fail(404,'Task not found');return r;
};
const ownSession=async(q,id,user,lock=true)=>{
  const [r]=await q('SELECT '+sessionColumns+' FROM study_sessions WHERE id = ? AND user_id = ?'+(lock?' FOR UPDATE':''),[id,user]);
  if(!r)fail(404,'Study session not found');return r;
};
const nowUtc=()=>new Date().toISOString().replace('T',' ').replace('Z','')+'000';
const taskValues=r=>[r.name,!!r.completed,r.priority,r.category,r.due_date,!!r.in_progress,r.created_at,r.completed_at,!!r.metadata_migrated];
async function saveTask(q,r,user){
  const changed=await q('UPDATE tasks SET name=?,completed=?,priority=?,category=?,due_date=?,in_progress=?,created_at=?,completed_at=?,metadata_migrated=?,task_version=task_version+1 WHERE id=? AND user_id=? AND task_version=?',
    [...taskValues(r),r.id,user,r.task_version]);
  if(changed.affectedRows!==1)conflict();
  return ownTask(q,r.id,user,false);
}
function sessionValues(b){
  if(!object(b)||typeof b.subject!=='string'||!validText(b.subject.trim(),80)||!safeInt(b.duration,1)||b.duration>1440||
    typeof b.time!=='string'||!/^\d{2}:\d{2}$/.test(b.time)||+b.time.slice(0,2)>23||+b.time.slice(3)>59)bad('Invalid study session');
  booleanFields(b,['completed']);
  return [b.subject.trim(),date(b.date),b.time,b.duration,b.completed===true];
}
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
function library(b){
  if(!object(b)||!safeInt(b.revision)||b.revision>=9007199254740000||!Array.isArray(b.notebooks)||b.notebooks.length>50)bad('Invalid note library');
  const notebooks=new Set(),notes=new Set();
  const clean=b.notebooks.map(book=>{
    if(!object(book)||!uuid(book.id)||notebooks.has(book.id)||!validText(book.name,80)||!Array.isArray(book.notes))bad('Invalid notebook');
    notebooks.add(book.id);
    return {id:book.id,name:book.name,notes:book.notes.map(note=>{
      if(!object(note)||!uuid(note.id)||notes.has(note.id)||notes.size>=250||!validText(note.title,120)||
          typeof note.content!=='string'||note.content.length>20000||!note.updatedAt||!timestamp(note.updatedAt))bad('Invalid note');
      notes.add(note.id);return {id:note.id,title:note.title,content:note.content,updatedAt:note.updatedAt};
    })};
  });
  const json=JSON.stringify(clean);
  if(Buffer.byteLength(json)>1000000)bad('Your note library is too large');
  return {clean,json};
}
export function workspaceRoute(method,path){
  return (['GET','PUT','DELETE'].includes(method)&&/^\/(tasks|sessions)\/[1-9]\d*$/.test(path))||
    (method==='POST'&&['/tasks','/sessions'].includes(path))||
    (method==='PUT'&&['/tasks/metadata/migrate','/notes','/notes/library'].includes(path));
}
export async function workspace({method,path,body,version}, {query,transaction,user,task,session,writes}){
  try{
    if(!workspaceRoute(method,path))return result(404,{message:'Not implemented in preview'});
    const match=/^\/(tasks|sessions)\/([1-9]\d*)$/.exec(path);
    if(method==='GET'){
      const id=idValue(match[2]);
      return result(200,match[1]==='tasks'?task(await ownTask(query,id,user,false)):session(await ownSession(query,id,user,false)));
    }
    if(!writes)return result(404,{message:'Preview writes disabled'});
    return await transaction(async q=>{
      if(path==='/tasks'&&method==='POST'){
        validateTask(body);const now=nowUtc();
        const r={name:body.name.trim(),completed:body.completed===true,priority:(body.priority??'medium').toLowerCase(),
          category:null,due_date:null,in_progress:false,created_at:now,completed_at:body.completed===true?now:null,metadata_migrated:false};
        extras(r,body);
        if(body.preserveHistory===true){r.created_at=timestamp(body.createdAt);r.completed_at=r.completed?timestamp(body.completedAt):null;r.metadata_migrated=true;}
        const inserted=await q('INSERT INTO tasks (user_id,name,completed,priority,category,due_date,in_progress,created_at,completed_at,metadata_migrated,task_version) VALUES (?,?,?,?,?,?,?,?,?,?,0)',[user,...taskValues(r)]);
        return result(201,task(await ownTask(q,idValue(inserted.insertId),user,false)));
      }
      if(path==='/tasks/metadata/migrate'){
        if(!Array.isArray(body)||body.length>100)bad('Migrate at most 100 tasks at once');
        const seen=new Set(),rows=[];
        for(const b of body){
          if(!object(b)||!safeInt(b.id,1)||seen.has(b.id))bad('Invalid task migration ID');
          seen.add(b.id);booleanFields(b,['inProgress']);
          const r=await ownTask(q,b.id,user);
          if(!r.metadata_migrated){
            r.category=category(b.category);r.due_date=date(b.dueDate,true);r.in_progress=!r.completed&&b.inProgress===true;
            if(r.created_at==null)r.created_at=timestamp(b.createdAt);
            if(r.completed&&r.completed_at==null)r.completed_at=timestamp(b.completedAt);
            r.metadata_migrated=true;rows.push(task(await saveTask(q,r,user)));
          }else rows.push(task(r));
        }
        return result(200,rows);
      }
      if(match?.[1]==='tasks'){
        const id=idValue(match[2]);const r=await ownTask(q,id,user);
        if(method==='DELETE'){
          if(version!=null&&(!/^\d+$/.test(String(version))||!safeInt(Number(version))))bad('Invalid task version');
          compareVersion(r,version==null?null:Number(version));
          const d=await q('DELETE FROM tasks WHERE id=? AND user_id=? AND task_version=?',[id,user,r.task_version]);
          if(d.affectedRows!==1)conflict();return result(204);
        }
        validateTask(body);
        if(body.version==null&&['category','dueDate','inProgress'].some(k=>has(body,k)))bad('Task version required for metadata updates');
        compareVersion(r,body.version);
        const previous=!!r.completed;
        r.name=body.name.trim();if(has(body,'completed'))r.completed=body.completed;
        if(has(body,'priority'))r.priority=body.priority.toLowerCase();extras(r,body);
        if(!r.completed)r.completed_at=null;else if(!previous)r.completed_at=nowUtc();
        return result(200,task(await saveTask(q,r,user)));
      }
      if(path==='/sessions'){
        const i=await q('INSERT INTO study_sessions (user_id,subject,date,time,duration,completed) VALUES (?,?,?,?,?,?)',[user,...sessionValues(body)]);
        return result(201,session(await ownSession(q,idValue(i.insertId),user,false)));
      }
      if(match?.[1]==='sessions'){
        const id=idValue(match[2]);await ownSession(q,id,user);
        if(method==='DELETE'){await q('DELETE FROM study_sessions WHERE id=? AND user_id=?',[id,user]);return result(204);}
        await q('UPDATE study_sessions SET subject=?,date=?,time=?,duration=?,completed=? WHERE id=? AND user_id=?',[...sessionValues(body),id,user]);
        return result(200,session(await ownSession(q,id,user,false)));
      }
      if(path==='/notes'){
        if(!object(body)||(body.content!=null&&typeof body.content!=='string'))bad('Invalid note');
        const c=body.content??'';
        if(Buffer.byteLength(c)>65535)bad('Note is too large');
        await q('INSERT INTO notes (user_id,content) VALUES (?,?) ON DUPLICATE KEY UPDATE content=?',[user,c,c]);
        const [r]=await q('SELECT id,content FROM notes WHERE user_id=? LIMIT 1',[user]);
        return result(200,{id:idValue(r.id),content:r.content});
      }
      if(path==='/notes/library'){
        const {clean,json}=library(body);
        await q("INSERT INTO note_libraries (user_id,revision,library_json) VALUES (?,0,'[]') ON DUPLICATE KEY UPDATE user_id=user_id",[user]);
        const d=await q('UPDATE note_libraries SET library_json=?,revision=revision+1 WHERE user_id=? AND revision=?',[json,user,body.revision]);
        if(d.affectedRows!==1)conflict();return result(200,{revision:body.revision+1,notebooks:clean});
      }
      return result(404,{message:'Not implemented in preview'});
    });
  }catch(e){if([400,404,409].includes(e.status))return result(e.status,{message:e.message});throw e;}
}
