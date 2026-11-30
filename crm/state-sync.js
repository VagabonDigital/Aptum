/* Translate the existing CRM view model into individual, versioned database writes. No whole-state database replacement. */
function createStateSync(store,loaded){
 const students=new Map(loaded.students.map(r=>[r.id,r])), notes=new Map(loaded.notes.map(r=>[r.id,r]));const draftRows=new Map((loaded.drafts||[]).map(r=>[r.id,r]));let settings=loaded.settings, pendingSettingsId=null, interrupted=null;
 const clone=x=>JSON.parse(JSON.stringify(x));
 const prefs=s=>({heroImageUrl:String(s?.heroImageUrl||""),heroImageEnabled:!!s?.heroImageEnabled});
 const profile=s=>({name:String(s.name||""),status:String(s.status||""),module:String(s.module||""),section:String(s.section||""),pinned_note:String(s.pinnedNote||""),coaching_profile:String(s.coachingProfile||""),next_lesson:s.nextLesson??null});
 const noteFields=n=>({body:String(n.body||""),archived:!!n.archived,lesson_at:n.createdAt||null});
 function equal(a,b){if(a===b)return true;if(!a||!b||typeof a!=="object"||typeof b!=="object")return false;if(Array.isArray(a)!==Array.isArray(b))return false;const k=Object.keys(a),j=Object.keys(b);return k.length===j.length&&k.every(x=>Object.hasOwn(b,x)&&equal(a[x],b[x]));}
 function diff(row,fields){return Object.fromEntries(Object.entries(fields).filter(([k,v])=>!equal(row[k],v)));}
 function initialDrafts(){
   return [...draftRows.values()].filter(r=>r.body.trim()&&students.has(r.id)&&!students.get(r.id).deleted_at).flatMap(r=>{
     const note=notes.get(r.note_id);
     if(note&&note.student_id===r.id&&note.body===r.body.trim())return [];
     return [[r.id,{body:r.body,noteId:note?crypto.randomUUID():r.note_id,lessonAt:r.lesson_at}]];
   });
 }
 async function putDraft(id,d,body=d.body){
   const fields={body,note_id:d.noteId,lesson_at:d.lessonAt};const row=draftRows.get(id);
   if(!row){if(body.trim())draftRows.set(id,await store.create("drafts",{id,...fields}));return;}
   if(Date.parse(fields.lesson_at)===Date.parse(row.lesson_at))fields.lesson_at=row.lesson_at;
   if(Object.keys(diff(row,fields)).length)draftRows.set(id,await store.update("drafts",id,Number(row.revision),fields));
 }
 function initial(){
   const byStudent=new Map();
   for(const n of notes.values())if(!n.deleted_at){const arr=byStudent.get(n.student_id)||[];arr.push({id:n.id,body:n.body,archived:n.archived,createdAt:n.lesson_at||n.created_at,editedAt:n.updated_at});byStudent.set(n.student_id,arr);}
   return {students:[...students.values()].filter(s=>!s.deleted_at).map(s=>({id:s.id,name:s.name,status:s.status,module:s.module,section:s.section,pinnedNote:s.pinned_note,coachingProfile:s.coaching_profile,nextLesson:s.next_lesson,createdAt:s.created_at,updatedAt:s.updated_at,notes:(byStudent.get(s.id)||[]).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))})),settings:prefs(settings?.preferences)};
 }
 async function apply(snapshot){
   const desired=new Map(snapshot.students.map(s=>[s.id,s]));
   // Create parents before notes. Never overwrite records with stale revisions.
   for(const s of desired.values()){
     const fields=profile(s);
     if(!fields.name.trim()||fields.name.length>300)throw new Error("Student name must contain 1–300 characters.");
     const row=students.get(s.id);
     if(!row)students.set(s.id,await store.create("students",{id:s.id,...fields}));
     else if(row.deleted_at)throw Object.assign(new Error("Student is deleted; restore before editing."),{code:"conflict"});
   }
   // A submitted note first receives a durable draft with its stable note ID.
   // Clear it only after the final note is acknowledged by the server.
   for(const [id,d] of Object.entries(snapshot.drafts||{})){
     if(!desired.has(id))continue;
     const existing=notes.get(d.noteId);
     if(d.submitted&&existing&&existing.student_id===id)continue;
     await putDraft(id,d);
   }
   for(const s of desired.values()){
     const desiredNotes=new Map((s.notes||[]).map(n=>[n.id,n]));
     for(const n of desiredNotes.values()){
       const fields=noteFields(n),row=notes.get(n.id);
       if(!fields.body.trim())throw new Error("Lesson note cannot be empty.");
       if(!row)notes.set(n.id,await store.create("notes",{id:n.id,student_id:s.id,...fields}));
       else{
         if(row.student_id!==s.id||row.deleted_at)throw Object.assign(new Error("Note changed or was deleted."),{code:"conflict"});
         // lesson_at is server returned in UTC; avoid comparing differently formatted equivalent dates.
         if(fields.lesson_at&&row.lesson_at&&Date.parse(fields.lesson_at)===Date.parse(row.lesson_at))fields.lesson_at=row.lesson_at;
         const patch=diff(row,fields);if(Object.keys(patch).length)notes.set(n.id,await store.update("notes",n.id,Number(row.revision),patch));
       }
     }
     for(const row of notes.values())if(row.student_id===s.id&&!row.deleted_at&&!desiredNotes.has(row.id))notes.set(row.id,await store.trash("notes",row.id,Number(row.revision)));
     const row=students.get(s.id),patch=diff(row,profile(s));
     if(Object.keys(patch).length)students.set(s.id,await store.update("students",s.id,Number(row.revision),patch));
   }
   for(const [id,d] of Object.entries(snapshot.drafts||{})){
     if(!d.submitted||!desired.has(id))continue;
     const note=notes.get(d.noteId), row=draftRows.get(id);
     if(!note||note.student_id!==id)throw new Error("Submitted draft has not been confirmed as a lesson note.");
     if(row&&row.note_id===d.noteId&&row.body.trim()===d.body.trim())await putDraft(id,d,"");
   }
   for(const row of students.values())if(!row.deleted_at&&!desired.has(row.id))students.set(row.id,await store.trash("students",row.id,Number(row.revision)));
   const preferences=prefs(snapshot.settings);
   if(!equal(preferences,prefs(settings?.preferences))){
     if(settings)settings=await store.update("settings",settings.id,Number(settings.revision),{preferences});
     else {pendingSettingsId??=crypto.randomUUID();settings=await store.create("settings",{id:pendingSettingsId,preferences});pendingSettingsId=null;}
   }
 }
 // Replay the precise interrupted intent before newer edits. Otherwise a
 // changed field could turn a safe retry into a false conflict or lost edit.
 function validate(snapshot){
   for(const s of snapshot.students){
     const fields=profile(s);
     if(!fields.name.trim()||fields.name.length>300)throw new Error("Student name must contain 1–300 characters.");
     for(const n of s.notes||[])if(!noteFields(n).body.trim())throw new Error("Lesson note cannot be empty.");
   }
 }
 async function persist(snapshot){
   if(interrupted){
     const prior=interrupted;
     try{await apply(prior);interrupted=null;}
     catch(error){if(!store.hasPendingWrites?.())interrupted=null;throw error;}
   }
   validate(snapshot);
   try{await apply(snapshot);}
   catch(error){if(store.hasPendingWrites?.())interrupted=clone(snapshot);throw error;}
 }
 return {initial:()=>clone(initial()),initialDrafts:()=>clone(initialDrafts()),persist};
}
export { createStateSync };
