"use strict";

class WorkspaceStore {
  static async open(){
    const store=new WorkspaceStore();
    if(!("indexedDB" in window))return store;
    try{
      store.db=await new Promise((resolve,reject)=>{
        const request=indexedDB.open("geosphere-workspace",1);
        request.onupgradeneeded=()=>request.result.createObjectStore("workspaces");
        request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
      });
      store.db.onversionchange=()=>store.db.close();
    }catch{store.db=null}
    return store;
  }
  async read(){
    if(this.db){const stored=await new Promise((resolve,reject)=>{
      const request=this.db.transaction("workspaces").objectStore("workspaces").get("active");
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    });if(stored){this.revision=stored.revision;return stored.data}}
    return JSON.parse(localStorage.getItem("geosphere.workspace"));
  }
  write(data){
    if(!this.db){localStorage.setItem("geosphere.workspace",JSON.stringify(data));return Promise.resolve()}
    const snapshot=structuredClone(data);
    const commit=()=>new Promise((resolve,reject)=>{
      const tx=this.db.transaction("workspaces","readwrite"),table=tx.objectStore("workspaces"),read=table.get("active");
      const next=(this.revision||0)+1;let conflict=false;
      read.onsuccess=()=>{if((read.result?.revision||0)!==(this.revision||0)){conflict=true;tx.abort();return}table.put({revision:next,data:snapshot},"active")};
      tx.oncomplete=()=>{this.revision=next;resolve()};
      tx.onabort=()=>reject(Error(conflict?"Другая вкладка изменила проект. Экспортируйте свою копию и откройте приложение заново.":"Запись прервана. Экспортируйте резервную копию."));
      tx.onerror=()=>reject(tx.error);
    });
    this.pending=(this.pending||Promise.resolve()).catch(()=>{}).then(commit);return this.pending;
  }
}
