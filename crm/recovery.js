import { initialiseCrmAuth } from "./auth.js";
import { createCrmStore } from "./store.js";
import { createRecovery } from "./recovery-store.js";
const $=id=>document.getElementById(id);
let recovery,records,items=[],versions=[],busy=false,authorised=false,selectionEpoch=0;
const mobile=innerWidth<=768||/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
function status(text){$("status").textContent=text;}
function confirmRestore(title,description){
 const dialog=$("restoreDialog");
 if(dialog.open)return Promise.resolve(false);
 $("restoreDialogTitle").textContent=title;
 $("restoreDialogDescription").textContent=description;
 dialog.returnValue="cancel";
 return new Promise(resolve=>{
  dialog.addEventListener("close",()=>resolve(dialog.returnValue==="restore"&&authorised),{once:true});
  dialog.showModal();
 });
}
$("restoreCancel").addEventListener("click",()=>$("restoreDialog").close("cancel"));
$("restoreConfirm").addEventListener("click",()=>$("restoreDialog").close("restore"));
$("restoreDialog").addEventListener("cancel",event=>{event.preventDefault();$("restoreDialog").close("cancel");});

function option(value,label){const o=document.createElement("option");o.value=value;o.textContent=label;return o;}
function stamp(value){return value?new Date(value).toLocaleString("en-GB"):"—";}
function snippet(value){return String(value||"").replace(/\s+/g," ").slice(0,90);}
function current(){return items.find(x=>x.key===$("record").value);}
function selectedVersion(){return versions.find(v=>String(v.revision)===$("version").value);}
function controls(){
 for(const id of ["filter","record","refresh","version"])$(id).disabled=busy;
 const item=current(),v=selectedVersion();
 $("restoreDeleted").disabled=busy||mobile||!item||item.parentDeleted;
 $("restoreVersion").disabled=busy||mobile||!item||!!item.row.deleted_at||item.parentDeleted||!v||Number(v.revision)>=Number(item.row.revision);
}
function buildList(){
 const previous=$("record").value,filter=$("filter").value;
 items=[];
 const students=[...records.students].sort((a,b)=>a.name.localeCompare(b.name));
 for(const s of students){
  items.push({kind:"students",key:"students:"+s.id,row:s,label:"Student · "+s.name+(s.deleted_at?" · Deleted":"")});
  for(const n of records.notes.filter(n=>n.student_id===s.id).sort((a,b)=>(b.lesson_at||b.created_at).localeCompare(a.lesson_at||a.created_at))){
   items.push({kind:"notes",key:"notes:"+n.id,row:n,parentDeleted:!!s.deleted_at,label:s.name+" · "+stamp(n.lesson_at||n.created_at)+" · "+snippet(n.body)+(n.deleted_at?" · Deleted":n.archived?" · Archived":"")+(s.deleted_at?" · Student deleted":"")});
  }
 }
 items=items.filter(x=>filter==="all"||(filter==="deleted"?!!x.row.deleted_at:!x.row.deleted_at&&!x.parentDeleted));
 $("record").replaceChildren(option("","Choose a record"),...items.map(x=>option(x.key,x.label)));
 if(items.some(x=>x.key===previous))$("record").value=previous;
}
function renderVersion(){
 const item=current(),v=selectedVersion();
 $("preview").textContent="";
 if(!item||!v){controls();return;}
 $("versionInfo").textContent="Saved "+stamp(v.recorded_at)+" · revision "+v.revision+(Number(v.revision)===Number(item.row.revision)?" (current)":"");
 const s=v.snapshot;
 $("preview").textContent=item.kind==="notes"?String(s.body||""):[
 "Name: "+(s.name||"—"),"Status: "+(s.status||"—"),"Module: "+(s.module||"—"),"Section: "+(s.section||"—"),
 "Profile note:\n"+(s.pinned_note||"—"),"Coaching profile:\n"+(s.coaching_profile||"—"),"Next lesson:\n"+(s.next_lesson?JSON.stringify(s.next_lesson,null,2):"—")].join("\n\n");
 controls();
}
async function showRecord(){
 const epoch=++selectionEpoch,item=current();
 versions=[];$("version").replaceChildren();$("preview").textContent="";$("versionInfo").textContent="";$("historyPanel").hidden=true;$("restoreDeleted").hidden=true;$("recordInfo").textContent="";
 if(!item){controls();return;}
 $("recordInfo").textContent=item.row.deleted_at?"Deleted "+stamp(item.row.deleted_at):item.parentDeleted?"Restore the student before restoring this note.":"Current revision "+item.row.revision;
 $("restoreDeleted").hidden=!item.row.deleted_at;
 controls();
 const h=await recovery.history(item.kind,item.row.id);
 if(!authorised||epoch!==selectionEpoch)return;
 versions=[...h].reverse();
 $("version").replaceChildren(...versions.map(v=>option(String(v.revision),"Revision "+v.revision+" · "+stamp(v.recorded_at)+(Number(v.revision)===Number(item.row.revision)?" · Current":""))));
 $("historyPanel").hidden=false;renderVersion();
}
async function run(action){
 if(busy||!authorised)return;
 busy=true;controls();
 try{await action();}catch(e){status(e.code==="conflict"?"Record changed elsewhere. Refresh before restoring.":"Operation could not be confirmed. Refresh records before trying again.");versions=[];$("historyPanel").hidden=true;$("restoreDeleted").hidden=true;}
 finally{busy=false;controls();}
}
async function refresh(message){
 records=await recovery.load();if(!authorised)return;buildList();await showRecord();status(message|| (mobile?"Recovery is view-only on mobile.":"Records loaded from the database."));
}
$("filter").addEventListener("change",()=>run(async()=>{buildList();await showRecord();}));
$("record").addEventListener("change",()=>run(showRecord));
$("version").addEventListener("change",renderVersion);
$("refresh").addEventListener("click",()=>run(()=>refresh()));
$("restoreDeleted").addEventListener("click",()=>run(async()=>{
 const item=current();if(mobile||!item||!item.row.deleted_at||item.parentDeleted)return;
 if(!await confirmRestore("Restore deleted record?","This record will return to your CRM. Its revision history will be preserved.")||!authorised)return;
 await recovery.restoreDeleted(item.kind,item.row.id,Number(item.row.revision));
 status("Restored. Refreshing…");await refresh("Record restored. A new revision has been saved.");
}));
$("restoreVersion").addEventListener("click",()=>run(async()=>{
 const item=current(),v=selectedVersion();if(mobile||!item||!v||item.row.deleted_at||item.parentDeleted||Number(v.revision)>=Number(item.row.revision))return;
 if(!await confirmRestore("Restore revision "+v.revision+"?","The selected version will become the current record. All subsequent versions remain in history.")||!authorised)return;
 await recovery.restoreVersion(item.kind,item.row.id,Number(item.row.revision),Number(v.revision));
 status("Restored. Refreshing…");await refresh("Earlier version restored as a new revision.");
}));
async function boot(){
 try{
  const {auth,client}=initialiseCrmAuth(window.supabase);
  client.auth.onAuthStateChange(event=>{if(event==="SIGNED_OUT"){authorised=false;if($("restoreDialog").open)$("restoreDialog").close("cancel");selectionEpoch++;items=[];versions=[];records=null;$("panel").hidden=true;$("record").replaceChildren();$("version").replaceChildren();$("preview").textContent="";status("Session ended. Return to CRM to sign in.");}});
  const result=await auth.verifyOwner();if(result.state!=="ready"){status("Sign in through the CRM before using recovery.");return;}
  recovery=createRecovery(createCrmStore(client,result.userId));authorised=true;$("panel").hidden=false;await run(()=>refresh());
 }catch{status("Secure recovery could not be opened. Return to the CRM and try again.");}
}
window.addEventListener("pageshow",event=>{if(event.persisted)location.reload();});
document.addEventListener("DOMContentLoaded",boot);
