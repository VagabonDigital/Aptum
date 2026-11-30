/* Owner-only recovery uses existing version-checked persistence. */
function createRecovery(store){
 const fields={students:["name","status","module","section","pinned_note","coaching_profile","next_lesson"],notes:["body"]};
 let records=null;
 async function load(){records=await store.load();return records;}
 function lookup(kind,id){if(!Object.hasOwn(fields,kind)||!records)throw Error("Recovery records not loaded.");const r=records[kind].find(x=>x.id===id);if(!r)throw Error("Record not found.");return r;}
 function parentActive(row){return records.students.some(s=>s.id===row.student_id&&!s.deleted_at);}
 async function history(kind,id){
  const r=lookup(kind,id), rows=await store.history(kind,id);
  if(!rows.length||Number(rows.at(-1).revision)!==Number(r.revision))throw Object.assign(Error("Record changed. Refresh recovery records."),{code:"conflict"});
  return rows;
 }
 async function restoreDeleted(kind,id,revision){
  const row=lookup(kind,id);
  if(!row.deleted_at||Number(row.revision)!==revision)throw Error("Record is not eligible for restoration.");
  if(kind==="notes"&&!parentActive(row))throw Error("Restore the student's profile first.");
  const result=await store.restore(kind,id,revision);
  records=null;return result;
 }
 async function restoreVersion(kind,id,revision,target){
  const row=lookup(kind,id);
  if(row.deleted_at||Number(row.revision)!==revision||target>=revision||target<1)throw Error("Choose a previous version of an active record.");
  if(kind==="notes"&&!parentActive(row))throw Error("Restore the student's profile first.");
  const versions=await history(kind,id);
  const prior=versions.find(v=>Number(v.revision)===target);
  if(!prior||prior.snapshot.id!==id||prior.snapshot.owner_id!==row.owner_id)throw Error("Revision could not be verified.");
  const patch=Object.fromEntries(fields[kind].map(k=>[k,prior.snapshot[k]]));
  if(Object.values(patch).some(v=>v===undefined))throw Error("Revision is incomplete.");
  const result=await store.update(kind,id,revision,patch);
  records=null;return result;
 }
 return Object.freeze({load,history,restoreDeleted,restoreVersion});
}
export { createRecovery };
