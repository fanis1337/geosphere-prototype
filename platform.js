"use strict";
const modes = {
  atlas:["◉","Атлас","Каталог тематических карт"], editor:["✎","Редактор","Проекты и геометрия"],
  free:["⌖","Свободный режим","Исследование и измерения"], history:["◷","История","Карта во времени"],
  decks:["▤","Презентации","Каталог лекций"], settings:["⚙","Настройки","Экран, звук и данные"]
};
const uid = () => crypto.randomUUID();
const emptyProject = name => ({id:uid(),name,layers:[],features:[]});
function node(tag,text="",parent,attrs={}) {
  const e=document.createElement(tag); e.textContent=text;
  for(const [k,v] of Object.entries(attrs)) e.setAttribute(k,v);
  parent?.append(e); return e;
}
function download(name,data,type="application/json") {
  const a=node("a"); a.href=URL.createObjectURL(new Blob([type==="application/json"?JSON.stringify(data,null,2):data],{type})); a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
function readCSV(text){
  const rows=[];let row=[],value="",quoted=false,afterQuote=false;text=text.replace(/^\uFEFF/,"");
  for(let i=0;i<text.length;i++){const ch=text[i];
    if(quoted){if(ch!=='"')value+=ch;else if(text[i+1]==='"'){value+='"';i++}else{quoted=false;afterQuote=true}continue}
    if(ch===","){row.push(value);value="";afterQuote=false;continue}
    if(ch==="\n"||ch==="\r"){if(ch==="\r"&&text[i+1]==="\n")i++;row.push(value);if(row.some(v=>v!==""))rows.push(row);row=[];value="";afterQuote=false;continue}
    if(afterQuote)throw Error("Лишний символ после кавычек CSV");
    if(ch==='"'){if(value!=="")throw Error("Проверьте кавычки CSV");quoted=true}else value+=ch
  }
  if(quoted)throw Error("Незакрытая строка CSV");row.push(value);if(row.some(v=>v!==""))rows.push(row);return rows;
}
function geometryOK(g){
  const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90;
  const line=l=>Array.isArray(l)&&l.length>=2&&l.every(point);
  const ring=l=>line(l)&&l.length>=4&&String(l[0])===String(l.at(-1));
  if(!g||!Array.isArray(g.coordinates))return false;
  const c=g.coordinates;
  return g.type==="Point"?point(c):g.type==="LineString"?line(c):g.type==="Polygon"?c.length>0&&c.every(ring):false;
}
function validFeature(f){
  if(Array.isArray(f?.properties)||!f||f.type!=="Feature"||!geometryOK(f.geometry)||!f.properties||typeof f.properties!=="object")throw Error("Проверьте геометрию и свойства объекта");
  for(const k of ["start","end"])if(f.properties[k]!=null&&!Number.isInteger(f.properties[k]))throw Error("Год должен быть целым числом");
  if(f.properties.start!=null&&f.properties.end!=null&&f.properties.start>f.properties.end)throw Error("Период задан в обратном порядке");
}
class Platform {
  constructor(app,store){
    this.store=store;this.navigationKey="geosphere.nav:"+location.pathname;
    this.categories=["Физическая география","Политическая география","Экономическая география","Транспортная география","Демография","Геополитика"];
    this.app=app;this.root=app.root;this.panel=document.querySelector("#workspace");this.home=document.querySelector("#home-mode");
    this.base=app.data;this.deckId="original";this.positions={};this.cameras={};this.draft=[];this.undo=[];this.redo=[];
    this.db={version:1,projects:[emptyProject("Мой проект")],active:0,decks:[],settings:{idle:app.config.idleSeconds,quality:"Авто",theme:"Тёмная",scale:100},year:2026};

    this.group=document.createElementNS(SVG_NS,"g");app.svg.append(this.group);
    const nav=document.querySelector(".intro-actions");
    for(const [id,[icon,title,desc]] of Object.entries(modes)){
      const b=node("button","",nav,{type:"button"});node("i",icon,b,{"aria-hidden":"true"});node("b",title,b);node("small",desc,b);
      b.onclick=e=>{e.stopPropagation();this.route(id)};
    }
    document.querySelector("#platform-name").textContent=app.config.name||"GEOSPHERE";
    this.home.onclick=()=>this.route(this.mode==="player"?"decks":"menu");
    this.applySettings();
    this.panel.onclick=e=>e.stopPropagation();
    window.addEventListener("pagehide",()=>this.saveNavigation());
    this.root.addEventListener("click",e=>{if(!this.db.settings.sounds||!e.isTrusted||!e.target.closest("button"))return;
      try{this.soundContext??=new AudioContext();const ac=this.soundContext;ac.resume().catch(()=>{});const tone=ac.createOscillator(),gain=ac.createGain();gain.gain.setValueAtTime((this.app.audioController?.volume??.35)*.035,ac.currentTime);gain.gain.exponentialRampToValueAtTime(.00001,ac.currentTime+.06);tone.connect(gain);gain.connect(ac.destination);tone.start();tone.stop(ac.currentTime+.06)}catch{}});

    this.root.addEventListener("pointerdown",e=>{if(this.tool&&app.mapStage.contains(e.target))e.stopPropagation()},true);
    app.svg.addEventListener("click",e=>{
      if(!this.tool)return;
      e.stopImmediatePropagation();const p=this.coords(e);
      if(this.tool==="Territory"){const country=e.target.closest(".country[data-iso]");if(!country)return;this.territoryIso=country.dataset.iso}
      this.draft.push(p);
      if(["Point","Text","Territory"].includes(this.tool))this.finishDraw();else this.draw();
    },true);
    app.svg.addEventListener("pointermove",e=>{if(this.coordsOut)this.coordsOut.textContent=this.coords(e).map(x=>x.toFixed(2)).join("°, ")+"° · ×"+(2000/app.currentCamera.width).toFixed(1)});
    for(const event of ["pointermove","pointerdown","wheel","keydown","touchstart","click"])window.addEventListener(event,e=>{
      if(!this.asleep)return;e.preventDefault();e.stopImmediatePropagation();this.wake();
      if(event==="pointerdown"||event==="touchstart"){this.swallowClick=true;setTimeout(()=>this.swallowClick=false,750)}
    },{capture:true,passive:false});
    window.addEventListener("click",e=>{if(this.swallowClick){e.stopImmediatePropagation();this.swallowClick=false}},true);
  }
  async restore(){try{const saved=await this.store.read();if(saved){this.validate(saved);this.db=saved;this.cameras=saved.cameras||{}}}catch(e){this.storageError=e.message;this.readError=true}
    try{const nav=JSON.parse(localStorage.getItem(this.navigationKey));if(nav){if(Number.isInteger(nav.year))this.db.year=nav.year;Object.assign(this.cameras,nav.cameras);this.positions=Object.assign(this.db.positions||{},nav.positions)}}catch{}}
  saveNavigation(){if(this.mode==="player")this.positions[this.deckId]=this.app.index;if(this.mode)this.cameras[this.mode]={...this.app.currentCamera};
    try{localStorage.setItem(this.navigationKey,JSON.stringify({positions:this.positions,cameras:this.cameras,year:this.db.year}))}catch{}}
  validate(db){
    if(db.version!==1||!db.projects?.length||!db.projects[db.active]||!Array.isArray(db.decks)||!db.settings)throw Error("Формат проекта не поддерживается");
    this.checkSettings(db.settings);
    for(const p of db.projects){
      if(p.dem)validateDEM(p.dem);
      if(typeof p.name!=="string"||!Array.isArray(p.layers)||!Array.isArray(p.features))throw Error("Неверная структура проекта");
      for(const l of p.layers){if(!l||typeof l.id!=="string"||!l.id||typeof l.name!=="string"||(l.opacity!=null&&(!Number.isFinite(l.opacity)||l.opacity<0||l.opacity>1)))throw Error("Проверьте настройки слоя");
        if(l.fields&&(!Array.isArray(l.fields)||new Set(l.fields.map(f=>f.key)).size!==l.fields.length||!l.fields.every(f=>typeof f.key==="string"&&typeof f.label==="string"&&fieldTypes.includes(f.kind))))throw Error("Некорректная схема полей");
        if(l.raster){if(!photoData(l.raster.image))throw Error("Некорректное изображение");validateDEM({bounds:l.raster.bounds,heights:[[0,0],[0,0]]})}}
      if(p.assignments&&(!Array.isArray(p.assignments)||!p.assignments.every(t=>typeof t.question==="string"&&typeof t.answer==="string")))throw Error("Проверьте учебные задания");
      const layers=new Set(p.layers.map(l=>l.id)),ids=new Set();
      if(layers.size!==p.layers.length)throw Error("Повтор слоя");
      for(const f of p.features){validFeature(f);if(!f.id||ids.has(f.id)||!layers.has(f.layer))throw Error("Проверьте ID и слои");ids.add(f.id)}
    }
    if(new Set(db.projects.map(p=>p.id)).size!==db.projects.length||new Set(db.decks.map(d=>d.id)).size!==db.decks.length)throw Error("Повтор ID проекта или лекции");
    db.decks.forEach(d=>this.checkDeck(d));
  }
  checkSettings(s){if(!s||!Number.isFinite(s.idle)||s.idle<0||s.idle>86400||!Number.isFinite(s.scale)||s.scale<75||s.scale>180||!["Тёмная","Светлая"].includes(s.theme)||!["Авто","Низкое","Среднее","Высокое"].includes(s.quality))throw Error("Некорректные настройки")}
  checkDeck(d){
    if(typeof d.name!=="string"||!Array.isArray(d.slides)||!d.slides.length)throw Error("Нет слайдов");
    for(const s of d.slides){if(s?.audio&&!/^data:audio\/(?:mpeg|ogg|wav|x-wav);base64,[A-Za-z0-9+/=]+$/.test(s.audio))throw Error("Проверьте аудио сцены");if(!s||!Object.keys(s).every(k=>["id","title","subtitle","eyebrow","layout","camera","photos","mapProject","audio","duration","sources","featureTiming"].includes(k)))throw Error("Проверьте формат пользовательской сцены");if(s.mapProject)this.validate({version:1,projects:[s.mapProject],active:0,decks:[],settings:this.db.settings});if(s.photos&&(!Array.isArray(s.photos)||!s.photos.every(p=>photoData(p.src))))throw Error("Фотографии пользовательской сцены должны быть встроены");}
    d.slides.forEach(s=>{if(typeof s.title!=="string"||!["x","y","width","height"].every(k=>Number.isFinite(s.camera?.[k]))||s.camera.width<=0||s.camera.height<=0)throw Error("Некорректная сцена")});
  }
  get project(){return this.mode==="player"&&this.deckId!=="original"&&this.app.data.slides[this.app.index]?.mapProject||this.db.projects[this.db.active]}
  save(){if(this.readError)return;const fail=e=>{if(this.storageError!==e.message){this.storageError=e.message;alert("Ошибка сохранения. "+e.message)}};try{this.store.write(this.db).catch(fail)}catch(e){fail(e)}}
  change(fn){const before=JSON.stringify(this.db);fn();this.undo.push(before);if(this.undo.length>35)this.undo.shift();this.redo=[];this.save();this.refresh()}
  travel(from,to){if(!from.length)return;to.push(JSON.stringify(this.db));this.db=JSON.parse(from.pop());this.save();this.refresh()}
  coords(e){const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(this.app.svg.getScreenCTM().inverse());return [Math.max(-180,Math.min(180,p.x*.18-180)),Math.max(-90,Math.min(90,90-p.y*.18))]}
  route(mode){
    if(this.draft.length&&!confirm("Выйти и отменить незавершённый контур?"))return;
    const a=this.app;if(this.mode){this.saveNavigation();this.db.cameras=this.cameras}
    if(this.mode==="player"){this.db.positions=this.positions}
    clearInterval(this.play);this.play=0;this.stopScene();this.period=null;this.tool=null;this.draft=[];this.coordsOut=null;this.territoryIso=null;
    a.closeDossier();a.editor?.close();a.atlas?.setOpen(false);a.clearSequence();cancelAnimationFrame(a.animationFrame);
    this.mode=mode;this.root.dataset.mode=mode;this.root.dataset.customDeck=String(this.deckId!=="original");this.positions=this.db.positions||this.positions;
    document.title=(this.app.config.name||"GEOSPHERE")+(modes[mode]?" · "+modes[mode][1]:"");
    a.introActive=mode==="menu";a.introScreen.hidden=!a.introActive;a.introScreen.classList.remove("leaving");this.root.classList.toggle("intro-active",a.introActive);
    clearInterval(a.introTimer);if(a.introActive)a.initIntroQuotesOnly();
    const map=["atlas","free","editor","history"].includes(mode);
    if(a.freeMode!==map)a.toggleFreeMode();
    if(map){a.resetMap();a.animateCamera(this.cameras[mode]||{x:0,y:0,width:2000,height:1000},true)}
    this.home.hidden=mode==="menu";this.home.textContent=mode==="player"?"← Каталог":"← Главное меню";
    this.panel.hidden=mode==="menu"||mode==="player";
    if(mode==="player"){
      const deck=this.db.decks.find(d=>d.id===this.deckId);
      a.data=deck?{...this.base,slides:deck.slides}:this.base;a.buildProgress();a.totalNumber.textContent=String(a.data.slides.length).padStart(2,"0");a.goTo(Math.min(this.positions[this.deckId]||0,a.data.slides.length-1),true);
    }
    this.refresh();this.applySettings();this.app.mapStage.inert=!map&&mode!=="player";this.home.hidden?document.querySelector(".intro-actions button").focus():this.home.focus();
  }
  sleep(){
    if(this.asleep||this.busy||this.play||!this.db.settings.idle||["player","editor"].includes(this.mode))return;
    this.asleep=true;this.focus=document.activeElement;this.root.classList.add("sleeping");this.app.introScreen.hidden=false;this.app.initIntroQuotesOnly();
    const audio=this.app.audioController;if(audio?.enabled&&audio.audio?.paused){this.sleepAudio=true;audio.audio.play().catch(()=>{})}
  }
  wake(){this.asleep=false;this.root.classList.remove("sleeping");this.app.introScreen.hidden=this.mode!=="menu";if(this.mode!=="menu")clearInterval(this.app.introTimer);if(this.sleepAudio)this.app.audioController.audio.pause();this.sleepAudio=false;this.focus?.focus();this.app.idleController.reset()}
  applySettings(){const s=this.db.settings;this.root.dataset.theme=s.theme;this.root.dataset.basemap=s.basemap||"political";this.root.dataset.motion=s.motion===false?"off":"on";this.root.dataset.quality=s.quality==="Авто"?(navigator.hardwareConcurrency<=4?"Низкое":"Высокое"):s.quality;this.panel.style.fontSize=(s.scale||100)+"%";if(this.app.idleController){this.app.idleController.delay=1000*(s.idle||60);this.app.idleController.reset()}}
  button(label,fn,parent=this.panel){const b=node("button",label,parent,{type:"button"});b.onclick=()=>{try{Promise.resolve(fn()).catch(e=>alert(e.message))}catch(e){alert(e.message)}};return b}
  field(label,value,type="text"){const l=node("label",label,this.panel),i=node("input","",l,{type});i.value=value??"";return i}
  select(label,options,current,fn){const l=node("label",label,this.panel),s=node("select","",l);options.forEach(([id,name])=>{node("option",name,s,{value:id})});s.value=String(current);s.onchange=()=>fn(s.value);return s}
  file(label,accept,fn){const l=node("label",label,this.panel),i=node("input","",l,{type:"file",accept});i.onchange=async()=>{if(!i.files.length)return;this.busy=true;try{await fn(await i.files[0].text(),i.files[0].name)}catch(e){alert(e.message)}finally{this.busy=false;i.value=""}}}
  refresh(){
    this.panel.replaceChildren();this.coordsOut=null;this.draw();
    if(this.panel.hidden)return;
    node("h2",modes[this.mode][1],this.panel);
    if(this.storageError){node("p","Ошибка сохранённого проекта: "+this.storageError,this.panel)}
    if(this.mode==="settings")return this.settings();
    if(this.mode==="decks")return this.decks();
    this.select("Проект",this.db.projects.map((p,i)=>[i,p.name]),this.db.active,v=>{this.db.active=Number(v);this.save();this.refresh()});
    if(this.mode==="editor")this.edit();
    if(this.mode==="history")this.history();
    if(this.mode==="atlas")this.atlasCatalog();
    if(["atlas","free"].includes(this.mode))this.select("Подложка",[["political","Политическая"],["contour","Контурная"]],this.db.settings.basemap||"political",v=>{this.db.settings.basemap=v;this.root.dataset.basemap=v;this.save()});
    this.layers();
    if(["atlas","free"].includes(this.mode)&&this.db.settings.globe!==false)this.button("3D-глобус",()=>showGlobe(this));
    if(this.mode==="free"){this.compareCountries();this.measure();this.button("Полный экран",()=>this.app.toggleFullscreen())}
    if(this.mode==="atlas"||this.mode==="free")this.search();
    if(this.mode==="atlas"||this.mode==="editor")this.assignments();
    this.coordsOut=node("output","",this.panel);
  }
  settings(){
    const s=this.db.settings;
    const idle=this.field("Заставка через, секунд (0 — отключена)",s.idle,"number");idle.min=0;idle.max=86400;
    const scale=this.field("Размер текста инструментов, %",s.scale,"number");scale.min=75;scale.max=180;
    const globe=this.field("Разрешить 3D",null,"checkbox");globe.checked=s.globe!==false;globe.onchange=()=>{s.globe=globe.checked;this.save()};
    const sounds=this.field("Звуки кнопок",null,"checkbox");sounds.checked=!!s.sounds;sounds.onchange=()=>{s.sounds=sounds.checked;this.save()};
    const motion=this.field("Анимации",null,"checkbox");motion.checked=s.motion!==false;motion.onchange=()=>{s.motion=motion.checked;this.applySettings();this.save()};
    const pick=(key,title,choices)=>this.select(title,choices.map(v=>[v,v]),s[key],v=>{s[key]=v;this.applySettings();this.save()});
    pick("theme","Тема",["Тёмная","Светлая"]);pick("quality","Графика",["Авто","Низкое","Среднее","Высокое"]);
    this.button("Сохранить настройки",()=>{if(!idle.reportValidity()||!scale.reportValidity())return;s.idle=Number(idle.value);s.scale=Number(scale.value);this.applySettings();this.save()});
    const ac=this.app.audioController;if(ac?.audio){const sound=this.button(ac.audio.paused?"Включить музыку":"Выключить музыку",async()=>{await ac.toggle();sound.textContent=ac.audio.paused?"Включить музыку":"Выключить музыку"});const v=this.field("Громкость, %",ac.volume*100,"range");v.oninput=()=>{ac.setVolume(Number(v.value)/100);ac.range.value=v.value}}
    this.file("Импорт настроек",".json",t=>{const settings=JSON.parse(t);this.checkSettings(settings);this.change(()=>{this.db.settings={...s,...settings};this.applySettings()})});
    if(location.protocol!=="file:"&&"caches" in window)this.button("Обновить офлайн-набор",async()=>{const reg=await navigator.serviceWorker.ready;const url=new URL("asset-manifest.json",reg.scope);const response=await fetch(url,{cache:"reload"});if(!response.ok)throw Error("Набор недоступен");const manifest=await response.json();const cache=await caches.open("geosphere:"+reg.scope+":v2");await cache.addAll(manifest.assets.map(p=>new Request(new URL(p,reg.scope),{cache:"reload"})));alert("Офлайн-набор обновлён")});
    if(!ac?.audio)node("p",ac?.status?.textContent||"Аудиофайл загружается",this.panel);
    this.button("Экспорт настроек",()=>download("settings.json",s));
    this.button("Скачать резервную копию",()=>download("geosphere.json",this.db));
    this.file("Восстановить копию",".json",t=>{const db=JSON.parse(t);this.validate(db);if(confirm("Заменить пользовательские проекты данными копии?"))this.change(()=>{this.readError=false;this.storageError=null;this.db=db;this.applySettings()})});
  }
  atlasCatalog(){
    const categories=[...new Set([...this.categories,...this.project.layers.map(l=>l.category).filter(Boolean)])];
    this.select("Раздел атласа",[["","Все разделы"],...categories.map(c=>[c,c])],this.atlasCategory||"",v=>{this.atlasCategory=v;this.atlasLayer=null;this.refresh()});
    const matching=this.project.layers.filter(l=>!this.atlasCategory||l.category===this.atlasCategory);
    this.select("Тематическая карта",[["","Обзор"],...matching.map(l=>[l.id,l.name])],this.atlasLayer||"",id=>{this.atlasLayer=id;const l=matching.find(layer=>layer.id===id);
      if(l){const coords=[];const collect=c=>{if(typeof c[0]==="number")coords.push(this.app.toMap(...c));else c.forEach(collect)};
        for(const f of this.project.features)if(f.layer===id)collect(f.geometry.coordinates);
        if(coords.length){let x=2000,y=1000,r=0,b=0;for(const [u,v] of coords){x=Math.min(x,u);r=Math.max(r,u);y=Math.min(y,v);b=Math.max(b,v)}const width=Math.min(2000,Math.max(260,(r-x)*1.3,(b-y)*2.6));this.app.animateCamera({x:Math.max(0,Math.min(2000-width,(x+r-width)/2)),y:Math.max(0,Math.min(1000-width/2,(y+b-width/2)/2)),width,height:width/2},true)}}
      this.refresh()});
    if(!matching.length&&this.project.layers.length)node("p","Данные не добавлены",this.panel);
    const l=matching.find(l=>l.id===this.atlasLayer);if(l){for(const value of [l.description,l.source,l.asOf])if(value)node("p",value,this.panel)}
  }
  activeLayer(l){return l.visible!==false&&(this.mode!=="atlas"||(!this.atlasCategory||l.category===this.atlasCategory)&&(!this.atlasLayer||this.atlasLayer===l.id))}
  layers(){
    node("h3","Слои",this.panel);
    if(!this.project.layers.length)node("p","Данные не добавлены",this.panel);
    for(const l of this.project.layers){
      if(this.mode==="atlas"&&((this.atlasCategory&&l.category!==this.atlasCategory)||(this.atlasLayer&&this.atlasLayer!==l.id)))continue;
      const row=node("label",l.name,this.panel);row.style.borderLeft="4px solid "+l.color;row.style.paddingLeft="8px";const c=node("input","",row,{type:"checkbox"});c.checked=l.visible!==false;c.onchange=()=>{l.visible=c.checked;this.save();this.draw()};
      const opacity=node("input","",row,{type:"range",min:0,max:1,step:0.05,"aria-label":"Прозрачность"});opacity.value=l.opacity??1;opacity.oninput=()=>{l.opacity=+opacity.value;this.draw();this.save()};
    }
    if(this.mode!=="editor")this.button("Управление данными",()=>this.route("editor"));
  }
  layer(){return this.project.layers.find(l=>l.id===this.layerId)||this.project.layers[0]}
  edit(){
    const p=this.project;
    node("h3","Управление данными",this.panel);
    this.button("Новый проект",()=>{const n=prompt("Название проекта");if(n)this.change(()=>{this.db.active=this.db.projects.push(emptyProject(n))-1})});
    this.button("Параметры проекта",()=>openForm(this,"Проект",[["name","Название","text",p.name]],r=>{if(!r.name.trim())throw Error("Введите название проекта");this.change(()=>p.name=r.name)}));
    this.button("Копия проекта",()=>this.change(()=>{const copy=structuredClone(p);copy.id=uid();copy.name+=" (копия)";this.db.active=this.db.projects.push(copy)-1}));
    this.button("Создать слой",()=>{const n=prompt("Название слоя");if(n)this.change(()=>{this.layerId=uid();p.layers.push({id:this.layerId,name:n,visible:true,color:"#ffca75",opacity:1})})});
    this.button("Отмена",()=>this.travel(this.undo,this.redo));this.button("Повтор",()=>this.travel(this.redo,this.undo));
    if(!p.layers.length){this.file("Импортировать файл в новый слой",".geojson,.csv,.json",(t,n)=>{const l={id:uid(),name:n.replace(/\.[^.]+$/,""),visible:true,color:"#ffca75",opacity:1};p.layers.push(l);try{this.importFeatures(t,n,l)}catch(e){p.layers.pop();throw e}});return}
    const l=this.layer();
    this.select("Активный слой",p.layers.map(l=>[l.id,l.name]),l.id,v=>{this.layerId=v;this.draft=[];this.tool=null;this.refresh()});
    this.button("Переименовать",()=>{const n=prompt("Название",l.name);if(n)this.change(()=>l.name=n)});
    this.button("Выше",()=>this.change(()=>{const i=p.layers.indexOf(l);p.layers.splice(i,1);p.layers.splice(Math.min(i+1,p.layers.length),0,l)}));
    this.button("Ниже",()=>this.change(()=>{const i=p.layers.indexOf(l);p.layers.splice(i,1);p.layers.splice(Math.max(i-1,0),0,l)}));
    this.button(l.locked?"Разблокировать":"Блокировать",()=>this.change(()=>l.locked=!l.locked));
    if(l.locked)return;
    this.file("Подключить модель высот",".json",t=>{const dem=JSON.parse(t);validateDEM(dem);this.change(()=>p.dem=dem)});
    this.button("Растровая подложка",()=>openForm(this,"Геопривязка изображения",[
      ["image","Растровое изображение","file"],...["west","south","east","north"].map((k,i)=>[k,["Запад","Юг","Восток","Север"][i],"number",l.raster?.bounds[i]])],r=>{
        const bounds=[r.west,r.south,r.east,r.north].map(Number),image=r.image||l.raster?.image;if(!image)throw Error("Выберите изображение");
        validateDEM({bounds,heights:[[0,0],[0,0]]});this.change(()=>l.raster={image,bounds})}));
    this.button("Свойства слоя",()=>layerForm(this,l));schemaEditor(this,l);
    this.button("Удалить слой",()=>{if(confirm("Удалить слой с объектами?"))this.change(()=>{p.layers=p.layers.filter(x=>x!==l);p.features=p.features.filter(f=>f.layer!==l.id)})});
    const color=this.field("Цвет слоя",l.color,"color");color.onchange=()=>this.change(()=>l.color=color.value);
    for(const [type,name] of [["Point","Точка"],["Territory","Выделить страну"],["Text","Надпись"],["LineString","Линия"],["Arrow","Стрелка"],["Curve","Кривая"],["Polygon","Полигон"]])this.button(name,()=>this.begin(type));
    this.measure();this.button("Завершить построение",()=>this.finishDraw());this.button("Отменить построение",()=>{this.tool=null;this.draft=[];this.refresh()});
    this.file("Импорт GeoJSON / JSON / CSV",".csv,.json,.geojson",(t,n)=>this.importFeatures(t,n,l));
    this.button("Экспорт слоя",()=>download("layer.geojson",{type:"FeatureCollection",features:p.features.filter(f=>f.layer===l.id)}));
    this.button("Скачать карту SVG",()=>download("map.svg",mapImage(this.app),"image/svg+xml"));
    this.search();
  }
  importFeatures(t,n,l){
    const csv=n.toLowerCase().endsWith(".csv");let items;
    if(csv){const [head,...rows]=readCSV(t);if(!head||!["lon","lat","name"].every(k=>head.includes(k))||new Set(head).size!==head.length)throw Error("CSV требует уникальные заголовки name,lon,lat");
      items=rows.map(values=>{if(values.length!==head.length)throw Error("Неверное число полей CSV");const {lon,lat,id,...properties}=Object.fromEntries(head.map((k,i)=>[k,values[i]]));if([lon,lat,properties.name].some(x=>!x.trim()))throw Error("Заполните название и координаты");
        for(const k of ["start","end"])if(k in properties)properties[k]=properties[k]===""?null:Number(properties[k]);return {type:"Feature",id:id||undefined,geometry:{type:"Point",coordinates:[Number(lon),Number(lat)]},properties}})}
    else{const data=JSON.parse(t);items=data.type==="FeatureCollection"?data.features:[data]}
    if(!Array.isArray(items))throw Error("Ожидается коллекция объектов");
    const ids=new Set(this.project.features.map(f=>f.id));const batch=items.map(f=>{validFeature(f);if(l.geometry&&l.geometry!=="Любая"&&l.geometry!==f.geometry.type)throw Error("Тип геометрии не соответствует слою");const id=String(f.id??uid());if(ids.has(id))throw Error("Повтор ID: "+id);ids.add(id);return {...f,id,layer:l.id}});
    this.change(()=>{this.project.features=this.project.features.concat(batch)});
  }
  begin(type){this.tool=type;this.draft=[];this.draw();this.coordsOut&&(this.coordsOut.textContent="Выберите точки на карте")}
  measure(){this.button("Расстояние",()=>this.begin("distance"));this.button("Площадь",()=>this.begin("area"));if(this.mode==="free")this.button("Завершить измерение",()=>this.finishDraw())}
  finishDraw(){
    if(!this.tool)return;const t=this.tool,c=this.draft.slice();const poly=["Polygon","area"].includes(t),pt=["Point","Text","Territory"].includes(t);
    if(c.length<(poly?3:pt?1:2)){alert("Выберите ещё точки на карте");return}
    if(t==="distance"||t==="area"){
      const rad=Math.PI/180,R=6371.0088;let sum=0;
      for(let i=0;i<(poly?c.length:c.length-1);i++){const [x,y]=c[i].map(v=>v*rad),[u,v]=c[(i+1)%c.length].map(v=>v*rad),dl=Math.atan2(Math.sin(u-x),Math.cos(u-x));sum+=poly?dl*(Math.sin(y)+Math.sin(v))*R*R/2:2*R*Math.asin(Math.sqrt(Math.min(1,Math.sin((v-y)/2)**2+Math.cos(y)*Math.cos(v)*Math.sin(dl/2)**2)))}
      alert(Math.abs(sum).toFixed(2)+(poly?" км²":" км"));this.tool=null;this.draft=[];this.draw();return;
    }
    const name=prompt("Подпись объекта");if(name===null){this.draft=[];this.tool=null;this.draw();return}
    const geometry={type:pt?"Point":poly?"Polygon":"LineString",coordinates:pt?c[0]:poly?[[...c,c[0]]]:c};
    if(this.layer().geometry&&this.layer().geometry!=="Любая"&&geometry.type!==this.layer().geometry){alert("Тип геометрии не соответствует слою");return}
    this.tool=null;this.draft=[];this.change(()=>this.project.features.push({type:"Feature",id:uid(),layer:this.layer().id,geometry,properties:{name,style:t,...(t==="Territory"?{territory:this.territoryIso}:{})}}));
  }
  assignments(){
    const p=this.project;node("h3","Учебные задания",this.panel);
    if(this.mode==="editor")this.button("Создать задание",()=>openForm(this,"Учебное задание",[["question","Вопрос","textarea",""],["answer","Верный ответ","text",""],["feature","Объект на карте","select","",[["","—"],...p.features.map(f=>[f.id,f.properties.name||f.id])]]],r=>{if(!r.question.trim()||!r.answer.trim())throw Error("Заполните вопрос и ответ");this.change(()=>{(p.assignments??=[]).push({...r,id:uid()})})}));
    for(const task of p.assignments||[]){node("p",task.question,this.panel);const v=this.field("Ваш ответ",""),status=node("output","",this.panel);this.button("Проверить ответ",()=>{status.textContent=v.value.trim().toLocaleLowerCase()===task.answer.trim().toLocaleLowerCase()?"Верно":"Попробуйте ещё раз"});
      const f=p.features.find(f=>f.id===task.feature);if(f)this.button("Открыть объект",()=>this.card(f));
      if(this.mode==="editor")this.button("Удалить задание",()=>{if(confirm("Удалить задание?"))this.change(()=>p.assignments=p.assignments.filter(t=>t!==task))})}
  }
  compareCountries(){
    const choices=Object.entries(this.app.countryProfiles).map(([iso,c])=>[iso,c.officialName]).sort((a,b)=>a[1].localeCompare(b[1],"ru"));
    const a=this.select("Сравнение государств",choices,choices[0]?.[0],()=>{}),b=this.select("Вторая страна",choices,choices[1]?.[0],()=>{});
    this.button("Сравнить",()=>{this.app.showCard("",document.activeElement);const root=this.app.dossierContent;node("h2","Сравнение государств",root,{id:"dossier-title"});const table=node("table","",root);for(const [title,get] of [["Государство",c=>c.officialName],["Столица",c=>c.capital],["Форма правления",c=>c.government.form],["Организации",c=>c.memberships.join(", ")],["Актуальность",c=>c.asOf]]){const row=node("tr","",table);node("th",title,row);for(const iso of [a.value,b.value])node("td",get(this.app.countryProfiles[iso]),row)}})
  }
  search(){
    const q=this.field("Поиск объектов и стран","","search");const list=node("div","",this.panel);
    const update=()=>{list.replaceChildren();const term=q.value.toLocaleLowerCase();
      const matches=this.visible().filter(f=>String(f.properties.name||f.id).toLocaleLowerCase().includes(term));
      matches.slice(0,50).forEach(f=>this.button(f.properties.name||f.id,()=>this.card(f),list));
      if(term&&this.mode!=="history")Object.entries(this.app.countryProfiles).filter(([id,c])=>(id+" "+c.officialName+" "+c.capital).toLocaleLowerCase().includes(term)).slice(0,15).forEach(([id,c])=>this.button(c.officialName,()=>this.app.openDossier(id,q),list))};
    q.oninput=update;update();
  }
  visible(year=this.db.year){const zoom=2000/this.app.currentCamera.width;
    const enabled=new Set(this.project.layers.filter(l=>this.activeLayer(l)&&zoom>=(l.minZoom??0)&&zoom<=(l.maxZoom??Infinity)&&(this.mode!=="history"||(l.start??-Infinity)<=year&&(l.end??Infinity)>=year)).map(l=>l.id));
    const interval=this.period&&year===this.db.year?this.period:[year,year];return this.project.features.filter(f=>enabled.has(f.layer)&&(this.mode!=="history"||((f.properties.start!=null||f.properties.end!=null)&&(f.properties.start??-Infinity)<=interval[1]&&(f.properties.end??Infinity)>=interval[0])))}
  history(){
    node("p","Подложка показывает современные границы. Временные слои отображаются по датам объектов.",this.panel);
    const years=this.project.features.flatMap(f=>[f.properties.start,f.properties.end]).filter(Number.isFinite).sort((a,b)=>a-b);
    const year=this.field("Год",this.db.year,"number"),slider=this.field("Шкала",this.db.year,"range");slider.min=Math.min(years[0]??1,this.db.year);slider.max=Math.max(years.at(-1)??2026,this.db.year);slider.value=this.db.year;
    const set=v=>{if(!Number.isSafeInteger(v))return;this.period=null;this.db.year=v;year.value=v;slider.min=Math.min(v,+slider.min);slider.max=Math.max(v,+slider.max);slider.value=v;this.draw();this.saveNavigation()};
    const century=this.field("Век",Math.ceil(this.db.year/100),"number");century.onchange=()=>{const v=Number(century.value);if(v)set(v>0?(v-1)*100+1:v*100)};
    slider.oninput=()=>set(+slider.value);year.onchange=()=>set(+year.value);
    const begin=this.field("Начало периода",slider.min,"number"),end=this.field("Конец периода",slider.max,"number");
    this.button("Показать период",()=>{const from=Number(begin.value),to=Number(end.value);if(!Number.isInteger(from)||!Number.isInteger(to)||from>to)throw Error("Проверьте годы");this.period=[from,to];slider.min=from;slider.max=to;set(from);this.period=[from,to];this.draw()});
    this.button("Предыдущее событие",()=>set(years.filter(v=>v<this.db.year).at(-1)));this.button("Следующее событие",()=>set(years.find(v=>v>this.db.year)));
    const speed=this.field("Шаг, лет",1,"number");const play=this.button("Пуск",()=>{if(this.play){clearInterval(this.play);this.play=0;play.textContent="Пуск"}else{this.play=setInterval(()=>set(this.db.year>=+slider.max?+slider.min:Math.min(+slider.max,this.db.year+Math.max(1,+speed.value))),500);play.textContent="Пауза"}});
    const period=this.field("Сравнить с годом",this.db.year-1,"number");this.button("Сравнить периоды",()=>{const earlier=this.visible(+period.value),now=this.visible(),diff=(a,b)=>a.filter(x=>!b.includes(x)).map(f=>f.properties.name||f.id).join(", ")||"—";alert("Появились: "+diff(now,earlier)+"\nИсчезли: "+diff(earlier,now))});
    if(!years.length)node("p","Данные не добавлены",this.panel);
  }
  card(f){
    const a=this.app;a.showCard("",document.activeElement);renderProperties(this,f);
    if(this.mode==="editor"&&!this.project.layers.find(l=>l.id===f.layer)?.locked){
      this.button("Редактировать поля",()=>objectForm(this,f),a.dossierContent);
      const targets=this.project.layers.filter(l=>l.id!==f.layer&&!l.locked&&(!l.geometry||l.geometry==="Любая"||l.geometry===f.geometry.type));
      if(targets.length){const target=node("select","",a.dossierContent,{"aria-label":"Целевой слой"});targets.forEach(l=>node("option",l.name,target,{value:l.id}));
        this.button("Скопировать в слой",()=>{this.change(()=>this.project.features.push({...structuredClone(f),id:uid(),layer:target.value}));a.closeDossier()},a.dossierContent)}
      this.button("На передний план",()=>{this.change(()=>{const features=this.project.features;features.splice(features.indexOf(f),1);features.push(f)});a.closeDossier()},a.dossierContent);
      this.button("Удалить объект",()=>{if(confirm("Удалить объект?")){a.closeDossier();this.change(()=>this.project.features=this.project.features.filter(v=>v!==f))}},a.dossierContent);
    }
  }
  scheduleDraw(){if(this.renderFrame)return;this.renderFrame=requestAnimationFrame(()=>{this.renderFrame=0;this.draw()})}
  draw(){
    this.group.replaceChildren();if(!["free","atlas","history","editor"].includes(this.mode)&&!(this.mode==="player"&&this.deckId!=="original"&&this.app.data.slides[this.app.index]?.mapProject))return;
    const add=(type,attrs,parent=this.group)=>{const e=document.createElementNS(SVG_NS,type);Object.entries(attrs).forEach(([k,v])=>e.setAttribute(k,v));parent.append(e);return e};
    let appearance=0;
    const paint=(g,l,f)=>{const c=g.coordinates,pt=v=>this.app.toMap(...v).join(",");l={...l,...Object.fromEntries(Object.entries(f?.properties||{}).filter(([k])=>["width","size","color"].includes(k)))};const color=/^#[0-9a-f]{6}$/i.test(l.color)?l.color:"#ffca75";let e;
      if(g.type==="Point"){const [x,y]=this.app.toMap(...c),size=l.size||4;
        if(f?.properties.territory&&this.app.svg.querySelector("#country-"+CSS.escape(f.properties.territory))){const country=this.app.svg.querySelector("#country-"+CSS.escape(f.properties.territory));e=add("path",{d:country.getAttribute("d"),fill:color,stroke:color,"fill-opacity":.62})}
        else if(f?.properties.style==="Text"){e=add("text",{x,y,fill:color,"font-size":Math.max(8,size*2)});e.textContent=f.properties.name}
        else if(photoData(l.icon||""))e=add("image",{x:x-size,y:y-size,width:size*2,height:size*2,href:l.icon});
        else e=add("circle",{cx:x,cy:y,r:size,fill:color});
      }
      else{const poly=g.type==="Polygon";let d=(poly?c:[c]).map(r=>"M"+r.map(pt).join(" L")+(poly?" Z":"")).join(" ");
        if(f?.properties.style==="Curve"&&c.length>=3)d="M"+pt(c[0])+" Q"+pt(c[1])+" "+pt(c[2])+c.slice(3).map(v=>" L"+pt(v)).join("");
        e=add("path",{d,fill:poly?color:"none","fill-opacity":.35,"fill-rule":"evenodd",stroke:color,"stroke-width":l.width||2,"stroke-dasharray":l.dash?"6 4":"none"});
        if(f?.properties.style==="Arrow"){const b=this.app.toMap(...c.at(-1)),a=this.app.toMap(...c.at(-2));add("path",{d:"M0,0 L-9,-4 L-9,4 Z",fill:color,transform:"translate("+b+") rotate("+Math.atan2(b[1]-a[1],b[0]-a[0])*180/Math.PI+")"})}}
      e.style.opacity=(l.opacity??1)*(f?.properties.opacity??1);
      const timing=this.mode==="player"&&this.app.data.slides[this.app.index]?.featureTiming;if(timing&&this.db.settings.motion!==false&&!matchMedia("(prefers-reduced-motion:reduce)").matches)e.animate([{opacity:0},{opacity:Number(e.style.opacity)}],{duration:250,delay:appearance++*timing,fill:"backwards"});
      if(f){e.style.cursor="pointer";e.onpointerdown=ev=>ev.stopPropagation();e.onclick=ev=>{ev.stopPropagation();this.card(f)}}
    };
    for(const l of this.project.layers){if(!this.activeLayer(l)||!l.raster||!photoData(l.raster.image)||this.mode==="history"&&((l.start??Infinity)>this.db.year&&(l.end==null||this.db.year>l.end)||l.start!=null&&this.db.year<l.start||l.end!=null&&this.db.year>l.end))continue;
      const [w,s,e,n]=l.raster.bounds,[x,y]=this.app.toMap(w,n),[x2,y2]=this.app.toMap(e,s);add("image",{x,y,width:x2-x,height:y2-y,href:l.raster.image,opacity:l.opacity??1,preserveAspectRatio:"none","pointer-events":"none"})}
    const visible=this.visible(),ordered=new Map(this.project.layers.map(l=>[l.id,[]]));
    for(const f of visible)ordered.get(f.layer).push(f);
    const groups=new Map(),cells=this.app.currentCamera.width/75;
    for(const l of this.project.layers)for(const f of ordered.get(l.id)){
      if(visible.length<400||f.geometry.type!=="Point"){paint(f.geometry,l,f);continue}
      const [x,y]=this.app.toMap(...f.geometry.coordinates),c=this.app.currentCamera;
      if(x<c.x-cells||y<c.y-cells||x>c.x+c.width+cells||y>c.y+c.height+cells)continue;
      const key=l.id+":"+Math.floor(x/cells)+":"+Math.floor(y/cells);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(f);
    }
    for(const fs of groups.values()){const f=fs[0],l=this.project.layers.find(l=>l.id===f.layer);
      if(fs.length===1){paint(f.geometry,l,f);continue}
      const [x,y]=this.app.toMap(...f.geometry.coordinates),g=add("g",{role:"button",tabindex:0,"aria-label":"Группа: "+fs.length});
      add("circle",{cx:x,cy:y,r:cells*.45,fill:l.color},g);
      add("text",{x,y,"text-anchor":"middle","dominant-baseline":"central","font-size":cells*.43,fill:"#081522"},g).textContent=fs.length;
      g.onclick=e=>{e.stopPropagation();this.app.showCard("",g);node("h2","Объекты группы",this.app.dossierContent,{id:"dossier-title"});for(const item of fs)this.button(item.properties.name||item.id,()=>{this.app.closeDossier();this.card(item)},this.app.dossierContent)};
      g.onkeydown=e=>{if(e.key==="Enter")g.dispatchEvent(new MouseEvent("click"))};
    }
    if(this.draft.length){this.draft.forEach(p=>paint({type:"Point",coordinates:p},{}));paint({type:"LineString",coordinates:this.draft},{})}
  }
  decks(){
    const launch=id=>{this.deckId=id;this.route("player")};
    const cover=this.base.slides.flatMap(s=>s.photos||[])[0];if(cover)node("img","",this.panel,{class:"deck-cover",alt:cover.alt||"",src:cover.src});
    node("h3",this.base.slides[0].title,this.panel);node("p",this.base.slides[0].meta[0][1]+" · "+this.base.slides.length+" слайдов",this.panel);
    node("p",this.base.meta.reportDate,this.panel);
    this.button("Открыть лекцию",()=>launch("original"));
    this.button("Создать презентацию",()=>{const n=prompt("Название");if(n)this.change(()=>this.db.decks.push({id:uid(),name:n,slides:[this.scene(n)]}))});
    this.file("Импорт презентации",".json",t=>{const d=JSON.parse(t);this.checkDeck(d);this.change(()=>this.db.decks.push({...d,id:uid()}))});
    for(const d of this.db.decks){node("h3",d.name,this.panel);this.button("Просмотр",()=>launch(d.id));this.button("Копия",()=>this.change(()=>this.db.decks.push({...structuredClone(d),id:uid(),name:d.name+" (копия)"})));
      this.button("Скачать",()=>download("lecture.json",d));this.button("Удалить",()=>{if(confirm("Удалить лекцию?"))this.change(()=>this.db.decks=this.db.decks.filter(v=>v!==d))});
      let i=0;this.select("Слайд",d.slides.map((s,j)=>[j,s.title]),0,v=>i=+v);
      this.button("Добавить сцену",()=>{const n=prompt("Заголовок");if(n)this.change(()=>d.slides.push(this.scene(n)))});
      this.button("Параметры сцены",()=>{const s=d.slides[i],c=s.camera;openForm(this,"Параметры сцены",[
        ["x","Камера X","number",c.x],["y","Камера Y","number",c.y],["w","Ширина области","number",c.width],["h","Высота области","number",c.height],["ms","Переход, мс","number",c.duration||1900],["photo","Фотография","file"],["audio","Звук сцены","file"],["duration","Автопереход через, мс (0 — вручную)","number",s.duration||0],["featureTiming","Интервал появления объектов, мс","number",s.featureTiming||0],["caption","Подпись фотографии","text",s.photos?.[0]?.title],["snapshot","Записать текущие слои проекта","checkbox",false]],r=>{
        if(+r.duration<0||+r.featureTiming<0||+r.w<=0||+r.h<=0||+r.ms<=0)throw Error("Нужны положительные размеры и время");
        this.change(()=>{s.duration=Number(r.duration);s.featureTiming=Number(r.featureTiming);if(r.audio)s.audio=r.audio;s.camera={x:+r.x,y:+r.y,width:+r.w,height:+r.h,duration:+r.ms};if(r.photo||s.photos?.length)s.photos=[{src:r.photo||s.photos[0].src,alt:r.caption,title:r.caption,caption:"",credit:""}];if(r.snapshot)s.mapProject=this.sceneMap()})})});
      this.button("Изменить текст",()=>{const n=prompt("Заголовок",d.slides[i].title);if(!n)return;const s=prompt("Текст",d.slides[i].subtitle||"");if(s!==null)this.change(()=>Object.assign(d.slides[i],{title:n,subtitle:s}))});
      this.button("Копировать сцену",()=>this.change(()=>d.slides.splice(i+1,0,{...structuredClone(d.slides[i]),id:uid()})));this.button("В начало",()=>this.change(()=>d.slides.unshift(...d.slides.splice(i,1))));if(d.slides.length>1)this.button("Удалить сцену",()=>this.change(()=>d.slides.splice(i,1)));
    }
  }
  stopScene(){clearTimeout(this.sceneTimer);if(this.sceneAudio){this.sceneAudio.pause();this.sceneAudio=null}}
  showScene(slide){
    this.stopScene();this.draw();
    if(this.deckId==="original")return;
    if(slide.audio&&this.app.audioController?.enabled){this.sceneAudio=new Audio(slide.audio);this.sceneAudio.volume=this.app.audioController.volume;this.sceneAudio.play().catch(()=>{})}
    if(slide.duration>0)this.sceneTimer=setTimeout(()=>{if(this.mode==="player"&&!this.app.dossierOpen)this.app.next()},slide.duration);
  }
  sceneMap(){const p=this.db.projects[this.db.active];return {id:p.id,name:p.name,layers:structuredClone(p.layers.filter(l=>l.visible!==false)),features:structuredClone(p.features.filter(f=>p.layers.some(l=>l.id===f.layer&&l.visible!==false)))}} 
  scene(title){return {id:uid(),layout:"map",title,subtitle:"",mapProject:this.sceneMap(),camera:{...(this.cameras.editor||this.cameras.free||this.app.currentCamera)}}}
}
