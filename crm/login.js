import { initialiseCrmAuth } from "./auth.js";
const form=document.getElementById("login"), email=document.getElementById("email"), password=document.getElementById("password");
const submit=document.getElementById("submit"), logout=document.getElementById("logout"), retry=document.getElementById("retry"), status=document.getElementById("status");
let auth, client, busy=false;
function show(result) {
  const state=result.state;
  form.hidden=!["signed-out","failed","denied"].includes(state);
  logout.hidden=state!=="ready";
  retry.hidden=state!=="unavailable";
  status.textContent=({
    "ready":"Owner access verified. The database is ready; this is an authentication check only.",
    "signed-out":"Sign in with your private CRM account.",
    "failed":"Sign-in failed. Check your credentials or connection.",
    "denied":"This account is not authorised for Aptum CRM.",
    "unavailable":"Owner access could not be verified. No records have been loaded."
  })[state]||"Authentication unavailable.";
}
async function run(action) {
  if(busy)return;
  busy=true;submit.disabled=logout.disabled=retry.disabled=true;
  try{show(await action());}catch{show({state:"unavailable"});}
  finally{busy=false;submit.disabled=logout.disabled=retry.disabled=false;}
}
form.addEventListener("submit",ev=>{
  ev.preventDefault();
  if(busy||!auth)return;
  const secret=password.value;password.value="";
  run(()=>auth.signIn(email.value,secret));
});
logout.addEventListener("click",()=>run(()=>auth.signOut()));
retry.addEventListener("click",()=>{if(auth)run(()=>auth.verifyOwner());else location.reload();});
try{
  ({auth,client}=initialiseCrmAuth(window.supabase));
  client.auth.onAuthStateChange((event)=>{if(event==="SIGNED_OUT"&&!busy)show({state:"signed-out"});});
  run(()=>auth.verifyOwner());
}catch{show({state:"unavailable"});}
