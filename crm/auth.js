/* Aptum CRM owner authentication. Public configuration only; no student data or private keys. */
const projectUrl = "https://jlxisljsttzenjsqmoau.supabase.co";
const publishableKey = "sb_publishable_JjLP94riUvoKud4SS6rsmQ_eJQz3llh";
function createOwnerAuth(client) {
  async function verifyOwner() {
    const {data, error} = await client.auth.getUser();
    if (error || !data?.user) return {state:"signed-out"};
    const {data:owner,error:ownerError}=await client.from("crm_owners").select("owner_id").eq("owner_id",data.user.id).maybeSingle();
    if(ownerError) return {state:"unavailable"};
    if(!owner || owner.owner_id!==data.user.id) return {state:"denied"};
    return {state:"ready",userId:data.user.id};
  }
  async function signIn(email,password) {
    const {error}=await client.auth.signInWithPassword({email:email.trim(),password});
    if(error)return {state:"failed"};
    const result=await verifyOwner();
    if(result.state==="denied")await client.auth.signOut({scope:"local"});
    return result;
  }
  async function signOut() {
    const {error}=await client.auth.signOut({scope:"local"});
    if(error)throw new Error("Sign-out could not be confirmed.");
    return {state:"signed-out"};
  }
  return Object.freeze({verifyOwner,signIn,signOut});
}
export { createOwnerAuth };
export function initialiseCrmAuth(supabaseSdk) {
  if (!supabaseSdk?.createClient) throw new Error("Authentication library unavailable.");
  const client = supabaseSdk.createClient(projectUrl, publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: "aptum-crm-auth-v2" }
  });
  return { client, auth: createOwnerAuth(client) };
}
