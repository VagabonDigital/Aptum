/* Aptum CRM: owner-scoped, version-checked database operations. No browser data storage. */
function createCrmStore(client,ownerId) {
  const schemas={
    students:{table:"crm_students",insert:["id","name","status","module","section","pinned_note","coaching_profile","next_lesson"],update:["name","status","module","section","pinned_note","coaching_profile","next_lesson","deleted_at"]},
    notes:{table:"crm_notes",insert:["id","student_id","body","archived","lesson_at"],update:["body","archived","lesson_at","deleted_at"]},
    settings:{table:"crm_settings",insert:["id","preferences"],update:["preferences"]}
  };
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if(!uuid.test(ownerId))throw new Error("An authorised owner is required.");
  function fail(code,message){return Object.assign(new Error(message),{code});}
  function check(result){
    if(result.error)throw fail(result.error.code==="40001"?"conflict":"database",result.error.code==="40001"?"Record changed on another device. Reload before saving.":"Database operation could not be confirmed.");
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
    const [students,notes,settings]=await Promise.all([listRows("crm_students"),listRows("crm_notes"),listRows("crm_settings")]);
    await ensureOwner();
    return {students,notes,settings:settings[0]??null};
  }
  async function create(kind,fields){
    const s=schema(kind),body=payload(fields,s.insert);
    assertId(body.id);
    await ensureOwner();
    const row=check(await client.from(s.table).insert(body).select("*").single());
    if(!row||row.id!==body.id||row.owner_id!==ownerId||Number(row.revision)!==1)throw fail("unconfirmed","Creation was not confirmed.");
    return row;
  }
  async function update(kind,id,expectedRevision,fields){
    const s=schema(kind),body=payload(fields,s.update);assertId(id);
    if(!Number.isSafeInteger(expectedRevision)||expectedRevision<1||expectedRevision===Number.MAX_SAFE_INTEGER||!Object.keys(body).length)throw fail("invalid","Invalid record version or empty update.");
    await ensureOwner();
    const row=check(await client.from(s.table).update({...body,revision:expectedRevision+1}).eq("id",id).eq("owner_id",ownerId).eq("revision",expectedRevision).select("*").maybeSingle());
    if(!row)throw fail("conflict","Record changed or is unavailable. Reload before saving.");
    if(row.id!==id||row.owner_id!==ownerId||Number(row.revision)!==expectedRevision+1)throw fail("unconfirmed","Update was not confirmed.");
    return row;
  }
  async function history(kind,id){
    const s=schema(kind);assertId(id);await ensureOwner();
    const rows=await listRows("crm_revisions",{record_type:s.table,record_id:id},"revision");
    await ensureOwner();return rows;
  }
  function trash(kind,id,revision){if(kind==="settings")throw fail("invalid","Settings cannot be deleted.");return update(kind,id,revision,{deleted_at:new Date().toISOString()});}
  function restore(kind,id,revision){if(kind==="settings")throw fail("invalid","Settings cannot be deleted.");return update(kind,id,revision,{deleted_at:null});}
  return Object.freeze({load,create,update,history,trash,restore});
}
export { createCrmStore };
