"use strict";

const fieldTypes=["Текст","Число","Дата","Изображение","Ссылка","Источник","Координаты","Категория","Таблица","Список","Связь"];
const blank=v=>v===""||v==null;
const photoData=v=>/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v);
const webLink=v=>/^https?:\/\//i.test(v);
function readPicture(file){
  if(!file)return Promise.resolve(undefined);
  if(!["image/png","image/jpeg","image/webp","image/gif"].includes(file.type))throw Error("Выберите PNG, JPEG, WebP или GIF");
  return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error("Ошибка чтения изображения"));reader.readAsDataURL(file)});
}
async function readAudio(file){
  if(!file)return undefined;
  if(!["audio/mpeg","audio/ogg","audio/wav","audio/x-wav"].includes(file.type))throw Error("Выберите MP3, OGG или WAV");
  return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error("Ошибка чтения аудио"));r.readAsDataURL(file)});
}
function openForm(platform,title,spec,apply){
  const dialog=node("dialog","",platform.root,{class:"workspace-dialog"}),form=node("form","",dialog);
  node("h2",title,form);
  const fields=spec.map(([key,name,type,value,options])=>{
    const label=node("label",name,form),tag=options?"select":type==="textarea"?"textarea":"input",i=node(tag,"",label);
    i.name=key;if(options)for(const o of options){const [v,n]=Array.isArray(o)?o:[o,o];node("option",n,i,{value:v})}
    if(tag==="input")i.type=type;
    if(type==="number")i.step="any";
    if(type==="file")i.accept=key==="audio"?"audio/mpeg,audio/ogg,audio/wav":"image/png,image/jpeg,image/webp,image/gif";
    else if(type==="checkbox")i.checked=!!value;
    else i.value=value??"";
    return [key,i];
  });
  const error=node("p","",form,{role:"alert"}),ok=node("button","Сохранить",form,{type:"submit"});
  node("button","Отмена",form,{type:"button"}).onclick=()=>dialog.close();
  platform.busy=true;dialog.onclose=()=>{dialog.remove();platform.busy=false;platform.app.idleController.reset()};
  dialog.onclick=e=>{if(e.target===dialog)dialog.close()};
  form.onsubmit=async e=>{e.preventDefault();ok.disabled=true;
    try{const data={};for(const [key,i] of fields)data[key]=i.type==="file"?(key==="audio"?await readAudio(i.files[0]):await readPicture(i.files[0])):i.type==="checkbox"?i.checked:i.value;
      await apply(data);dialog.close()}catch(ex){error.textContent=ex.message}finally{ok.disabled=false}};
  dialog.showModal();
}
function layerForm(p,l){
  const types=["Любая","Point","LineString","Polygon"];
  const opts=[["name","Название","text",l.name],["description","Описание","textarea",l.description],["category","Категория","text",l.category],["geometry","Тип геометрии","select",l.geometry||types[0],types],["source","Источник","text",l.source],["asOf","Дата актуальности","date",l.asOf],["minZoom","Минимальный масштаб, ×","number",l.minZoom],["maxZoom","Максимальный масштаб, ×","number",l.maxZoom],["start","Начальный год","number",l.start],["end","Конечный год","number",l.end],["width","Толщина линии","number",l.width||2],["size","Размер маркера","number",l.size||4],["icon","Иконка маркера","file"],["dash","Пунктир","checkbox",l.dash]];
  openForm(p,"Свойства слоя",opts,r=>{
    if(!r.name.trim())throw Error("Введите название");
    for(const key of ["minZoom","maxZoom","width","size","start","end"])r[key]=blank(r[key])?null:Number(r[key]);
    for(const key of ["minZoom","maxZoom","width","size"])if(r[key]!=null&&r[key]<=0)throw Error("Размер и масштаб должны быть положительными");
    if(r.start!=null&&r.end!=null&&r.start>r.end||r.minZoom!=null&&r.maxZoom!=null&&r.minZoom>r.maxZoom)throw Error("Проверьте границы диапазона");
    if(r.geometry!=="Любая"&&p.project.features.some(f=>f.layer===l.id&&f.geometry.type!==r.geometry))throw Error("Слой уже содержит другую геометрию");
    if(!r.icon)delete r.icon;
    p.change(()=>Object.assign(l,r))});
}
function schemaEditor(p,l){
  const fields=l.fields||[];
  const opts=[["key","Ключ поля","text",""],["label","Название","text",""],["kind","Тип","select",fieldTypes[0],fieldTypes],["visible","Показывать в карточке","checkbox",true],["pos","Позиция","number",fields.length+1]];
  const selected=p.select("Поля карточки",[["","Новое поле"],...fields.map(f=>[f.key,f.label])],"",()=>{});
  p.button("Настроить поле",()=>{
    const old=fields.find(f=>f.key===selected.value);
    const spec=opts.map(([k,n,t,v,o])=>[k,n,t,old?(k==="pos"?fields.indexOf(old)+1:old[k]):v,o]);
    openForm(p,"Поле карточки",spec,r=>{
      r.key=r.key.trim();if(!/^[\p{L}\d_-]+$/u.test(r.key)||["__proto__","constructor","prototype","name","description","start","end","source","style","photo"].includes(r.key)||!r.label.trim()||fields.some(f=>f!==old&&f.key===r.key))throw Error("Укажите свободный ключ и название");
      if(old&&old.key!==r.key)throw Error("Ключ уже созданного поля закреплён за записями");
      p.change(()=>{l.fields=fields.filter(f=>f!==old);l.fields.splice(Math.max(0,Number(r.pos)-1),0,{key:r.key,label:r.label,kind:r.kind,visible:r.visible})})})});
  p.button("Убрать поле из шаблона",()=>{if(selected.value)p.change(()=>l.fields=fields.filter(f=>f.key!==selected.value))});
}
function objectForm(p,f){
  const l=p.project.layers.find(l=>l.id===f.layer),v=f.properties;
  const spec=[["name","Название","text",v.name],["description","Описание","textarea",v.description],["source","Источник","text",v.source],["asOf","Актуальность","date",v.asOf],["start","С года","number",v.start],["end","По год","number",v.end],["photo","Фотография","file"],["color","Цвет объекта","color",v.color||l.color],["size","Размер маркера","number",v.size||l.size||4],["width","Толщина линии","number",v.width||l.width||2],["opacity","Прозрачность, %","number",Math.round((v.opacity??1)*100)],["geom","Координаты GeoJSON","textarea",JSON.stringify(f.geometry.coordinates)]];
  for(const field of l.fields||[]){const type=({"Число":"number","Дата":"date","Изображение":"file","Ссылка":"url","Таблица":"textarea","Список":"textarea"})[field.kind]||"text";
    const val=v[field.key];const opts=field.kind==="Связь"?[["","—"],...p.project.features.filter(x=>x!==f).map(x=>[x.id,x.properties.name||x.id])]:undefined;
    spec.push([field.key,field.label,type,typeof val==="object"?JSON.stringify(val):val,opts])}
  openForm(p,"Свойства объекта",spec,r=>{
    const geometry={type:f.geometry.type,coordinates:JSON.parse(r.geom)};delete r.geom;
    for(const k of ["start","end"])r[k]=blank(r[k])?null:Number(r[k]);
    for(const field of l.fields||[]){const k=field.key;if(blank(r[k]))continue;
      if(field.kind==="Число")r[k]=Number(r[k]);
      if(["Координаты","Список","Таблица"].includes(field.kind)){r[k]=JSON.parse(r[k]);if(!Array.isArray(r[k]))throw Error(field.label+": нужен массив");if(field.kind==="Координаты"&&!geometryOK({type:"Point",coordinates:r[k]}))throw Error("Проверьте координаты поля")}}
    r.size=Number(r.size);r.width=Number(r.width);r.opacity=Number(r.opacity)/100;if(r.size<=0||r.width<=0||r.opacity<0||r.opacity>1)throw Error("Проверьте размер, толщину и прозрачность");
    const properties={...v,...Object.fromEntries(Object.entries(r).filter(([,x])=>x!==undefined))};
    validFeature({...f,geometry,properties});p.change(()=>Object.assign(f,{geometry,properties}));p.app.closeDossier();
  });
}
function renderProperties(p,f){
  const root=p.app.dossierContent,l=p.project.layers.find(l=>l.id===f.layer),v=f.properties;
  const heading=node("header","",root,{class:"dossier-header"});node("h2",v.name||f.id,heading,{id:"dossier-title"});
  const schema=l?.fields||[],reserved=new Set(["name","style","size","width","color","opacity","territory",...schema.map(x=>x.key)]);
  const baseLabels={description:"Описание",source:"Источник",asOf:"Актуальность",start:"С года",end:"По год",photo:"Фотография"};
  for(const [k,label,kind] of [...Object.keys(v).filter(k=>!reserved.has(k)).map(k=>[k,baseLabels[k]||k,k==="photo"?"Изображение":""]),...schema.filter(x=>x.visible!==false).map(x=>[x.key,x.label,x.kind])]){
    const val=v[k];if(blank(val))continue;const section=node("section","",root,{class:"dossier-block"});node("h3",label,section);
    if(kind==="Изображение"&&photoData(val))node("img","",section,{src:val,alt:label,style:"max-width:100%;max-height:280px"});
    else if((kind==="Ссылка"||kind==="Источник"||k==="source")&&webLink(val))node("a",val,section,{href:val,target:"_blank",rel:"noopener noreferrer"});
    else if(kind==="Связь"&&p.project.features.some(x=>x.id===val)){const next=p.project.features.find(x=>x.id===val);p.button(next.properties.name||next.id,()=>{p.app.closeDossier();p.card(next)},section)}
    else if(kind==="Таблица"&&Array.isArray(val)){const t=node("table","",section);val.forEach(row=>{const tr=node("tr","",t);Object.values(Object(row)).forEach(c=>node("td",String(c),tr))})}
    else if(Array.isArray(val)){const ul=node("ul","",section);val.forEach(x=>node("li",String(x),ul))}
    else node("p",typeof val==="object"?JSON.stringify(val):String(val),section);
  }
}
