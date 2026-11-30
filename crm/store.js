/* Aptum CRM: owner-scoped, version-checked database operations. No browser data storage. */
function createCrmStore(client,ownerId) {
  const schemas={
    students:{table:"crm_students",insert:["id","name","status","module","section","pinned_note","coaching_profile","next_lesson"],update:["name","status","module","section","pinned_note","coaching_profile","next_lesson","deleted_at"]},
    notes:{table:"crm_notes",insert:["id","student_id","body","archived","lesson_at"],update:["body","archived","lesson_at","deleted_at"]},
    drafts:{table:"crm_drafts",insert:["id","body","note_id","lesson_at"],update:["body","note_id","lesson_at"]},
    settings:{table:"crm_settings",insert:["id","preferences"],update:["preferences"]}
  };
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if(!uuid.test(ownerId))throw new Error("An authorised owner is required.");
  function fail(code,message){return Object.assign(new Error(message),{code});}
  function check(result){
    if(result.error){const code=result.error.code;throw Object.assign(fail(code==="40001"||code==="23505"?"conflict":"database",code==="40001"||code==="23505"?"Record changed on another device. Reload before saving.":"Database operation could not be confirmed."),{definite:/^(22|23|40|42)[0-9A-Z]{3}$/.test(code||"")});}
    return result.data;
  }
  function schema(kind){if(!Object.hasOwn(schemas,kind))throw fail("invalid","Unknown record type.");return schemas[kind];}
  function assertId(id){if(typeof id!=="string"||!uuid.test(id))throw fail("invalid","Invalid record identifier.");}
  function payload(value,allowed){
    if(!value||typeof value!=="object"||Array.isArray(value))throw fail("invalid","Invalid record fields.");
    for(const k of Object.keys(value))if(!allowed.includes(k))throw fail("invalid","Unsupported record field.");
    return Object.fromEntries(Object.entries(value));
  }
  async function ensureOwner(){
    const {data,error}=await client.auth.getUser();
    if(error||data?.user?.id!==ownerId)throw fail("auth","Owner session unavailable.");
    const row=check(await client.from("crm_owners").select("owner_id").eq("owner_id",ownerId).maybeSingle());
    if(row?.owner_id!==ownerId)throw fail("auth","Owner access denied.");
  }
  async function listRows(table,filters={},sort="id"){
    const all=[];let cursor=null;
    for(;;){
      let q=client.from(table).select("*").eq("owner_id",ownerId);
      for(const [key,val] of Object.entries(filters))q=q.eq(key,val);
      if(cursor!==null)q=q.gt(sort,cursor);
      const rows=check(await q.order(sort,{ascending:true}).limit(200));
      if(!Array.isArray(rows))throw fail("database","Unexpected database response.");
      for(const row of rows)if(row.owner_id!==ownerId)throw fail("auth","Record owner mismatch.");
      all.push(...rows);
      if(rows.length<200)return all;
      const next=rows[rows.length-1][sort];
      if(next===cursor||next==null)throw fail("database","Pagination did not advance.");
      cursor=next;
    }
  }
  async function load(){
    await ensureOwner();
    const [students,notes,settings,drafts]=await Promise.all([listRows("crm_students"),listRows("crm_notes"),listRows("crm_settings"),listRows("crm_drafts")]);
    await ensureOwner();
    return {students,notes,drafts,settings:settings[0]??null};
  }
  // A write may commit even when its acknowledgement is lost.
  const pending=new Map();
  function equal(a,b){
    if(a===b)return true;
    if(!a||!b||typeof a!=="object"||typeof b!=="object"||Array.isArray(a)!==Array.isArray(b))return false;
    const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&equal(a[k],b[k]));
  }
  function fieldEqual(k,a,b){
    return (k==="lesson_at"||k==="deleted_at")&&a&&b?Date.parse(a)===Date.parse(b):equal(a,b);
  }
  function matches(row,body){return Object.entries(body).every(([k,v])=>fieldEqual(k,row[k],v));}
  function conflict(){return fail("conflict","Record changed or is unavailable. Reload before saving.");}
  async function reconcile(op){
    await ensureOwner();
    const row=check(await client.from(op.table).select("*").eq("id",op.id).eq("owner_id",ownerId).maybeSingle());
    if(!row){if(op.version===0)return null;throw conflict();}
    if(row.id!==op.id||row.owner_id!==ownerId)throw fail("auth","Record owner mismatch.");
    if(op.version>0&&Number(row.revision)===op.version)return null;
    if(Number(row.revision)!==op.version+1||!matches(row,op.body))throw conflict();
    if(op.version===0){if(row.deleted_at!=null)throw conflict();return row;}
    // Draft updates always supply all mutable fields; no historical revisions are needed.
    if(op.table==="crm_drafts")return row;
    const prior=check(await client.from("crm_revisions").select("snapshot").eq("owner_id",ownerId).eq("record_type",op.table).eq("record_id",op.id).eq("revision",op.version).maybeSingle());
    if(!prior?.snapshot||prior.snapshot.id!==op.id||prior.snapshot.owner_id!==ownerId||Number(prior.snapshot.revision)!==op.version)throw conflict();
    const expected={...prior.snapshot,...op.body,revision:op.version+1};
    const keys=Object.keys(expected).filter(k=>k!=="updated_at");
    if(keys.length!==Object.keys(row).filter(k=>k!=="updated_at").length||!keys.every(k=>fieldEqual(k,row[k],expected[k])))throw conflict();
    return row;
  }
  async function mutate(op,write){
    const key=op.table+":"+op.id;
    const previous=pending.get(key);
    if(previous){
      if(previous.version!==op.version||!equal(previous.body,op.body))throw conflict();
      const recovered=await reconcile(previous);
      if(recovered){pending.delete(key);return recovered;}
    }
    pending.set(key,op);
    try{
      const row=await write();
      if(!row){pending.delete(key);throw conflict();}
      if(row.id!==op.id||row.owner_id!==ownerId||Number(row.revision)!==op.version+1||!matches(row,op.body))throw fail("unconfirmed","Write was not confirmed.");
      pending.delete(key);return row;
    }catch(error){
      if(!pending.has(key))throw error;
      // Known database rejections cannot have committed.
      if(error.definite){pending.delete(key);throw error;}
      // If read-back also fails, retain the exact intent for the next retry.
      const recovered=await reconcile(op);
      if(recovered){pending.delete(key);return recovered;}
      if(error.code==="conflict"){pending.delete(key);throw error;}
      throw error;
    }
  }
  async function create(kind,fields){
    const s=schema(kind),body=payload(fields,s.insert);
    assertId(body.id);
    await ensureOwner();
    return mutate({table:s.table,id:body.id,version:0,body},async()=>check(await client.from(s.table).insert(body).select("*").single()));
  }
  async function update(kind,id,expectedRevision,fields){
    const s=schema(kind),body=payload(fields,s.update);assertId(id);
    if(kind==="drafts"&&!s.update.every(k=>Object.hasOwn(body,k)))throw fail("invalid","Draft updates require the complete draft.");
    if(!Number.isSafeInteger(expectedRevision)||expectedRevision<1||expectedRevision===Number.MAX_SAFE_INTEGER||!Object.keys(body).length)throw fail("invalid","Invalid record version or empty update.");
    await ensureOwner();
    return mutate({table:s.table,id,version:expectedRevision,body},async()=>check(await client.from(s.table).update({...body,revision:expectedRevision+1}).eq("id",id).eq("owner_id",ownerId).eq("revision",expectedRevision).select("*").maybeSingle()));
  }
  async function history(kind,id){
    const s=schema(kind);assertId(id);await ensureOwner();
    const rows=await listRows("crm_revisions",{record_type:s.table,record_id:id},"revision");
    await ensureOwner();return rows;
  }
  function trash(kind,id,revision){if(kind==="settings"||kind==="drafts")throw fail("invalid","Record cannot be deleted.");const prior=pending.get(schema(kind).table+":"+id);return update(kind,id,revision,{deleted_at:prior?.version===revision&&prior.body.deleted_at?prior.body.deleted_at:new Date().toISOString()});}
  function restore(kind,id,revision){if(kind==="settings"||kind==="drafts")throw fail("invalid","Record cannot be deleted.");return update(kind,id,revision,{deleted_at:null});}
  return Object.freeze({load,create,update,history,trash,restore,hasPendingWrites:()=>pending.size>0});
}
export { createCrmStore };
