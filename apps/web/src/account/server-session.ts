export interface ServerSessionStatus{configured:boolean;signedIn:boolean;role:'user'|'admin'|null;email?:string|null}
export async function fetchServerSession(http:typeof fetch=fetch):Promise<ServerSessionStatus>{
 try{const r=await http('/api/session',{headers:{accept:'application/json'}});const d=await r.json();return typeof d?.configured==='boolean'?d:{configured:false,signedIn:false,role:null};}catch{return{configured:false,signedIn:false,role:null};}
}
export async function clearServerSession(http:typeof fetch=fetch){try{await http('/api/session',{method:'DELETE',headers:{'x-ac-request':'1'}});}catch{}}
