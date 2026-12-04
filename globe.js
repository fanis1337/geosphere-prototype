"use strict";
function mapImage(app,world=false){
  const svg=app.svg.cloneNode(true),box=world?{x:0,y:0,width:2000,height:1000}:app.currentCamera;
  svg.setAttribute("viewBox",[box.x,box.y,box.width,box.height].join(" "));
  svg.setAttribute("width",world?2048:1600);svg.setAttribute("height",world?1024:1600*box.height/box.width);
  const style=document.createElementNS(SVG_NS,"style");style.textContent=".ocean{fill:#102332}.country{fill:#385368;stroke:#aac2cc;stroke-width:.65}.graticule{fill:none;stroke:#496472;stroke-width:.6}.disputed{fill:url(#disputed-hatch)}";
  svg.prepend(style);return new XMLSerializer().serializeToString(svg);
}
function validateDEM(data){
  if(!Array.isArray(data.bounds)||data.bounds.length!==4||!data.bounds.every(Number.isFinite))throw Error("Укажите bounds: запад, юг, восток, север");
  const [w,s,e,n]=data.bounds;if(w< -180||e>180||s< -90||n>90||w>=e||s>=n)throw Error("Проверьте охват модели");
  const rows=data.heights,width=rows?.[0]?.length;
  if(!Array.isArray(rows)||rows.length<2||!width||width<2||rows.length*width>500000||!rows.every(r=>Array.isArray(r)&&r.length===width&&r.every(Number.isFinite)))throw Error("Нужна прямоугольная сетка высот в метрах, до 500000 узлов");
}
async function showGlobe(p){
  const d=node("dialog","",p.root,{class:"globe-dialog"}),head=node("header","",d);node("b","Глобус",head);
  const close=node("button","К карте",head,{type:"button"});close.onclick=()=>d.close();
  const canvas=node("canvas","",d,{tabindex:0,"aria-label":"Глобус. Стрелки вращают, плюс и минус изменяют масштаб."});
  const gl=canvas.getContext("webgl",{alpha:false,antialias:true});if(!gl){d.remove();throw Error("WebGL недоступен в этом браузере")}
  let url="",frame=0,drag=null;let lon=0,lat=0,zoom=1;const resources=[];
  d.onclose=()=>{cancelAnimationFrame(frame);if(url)URL.revokeObjectURL(url);for(const [kind,obj] of resources)gl["delete"+kind](obj);gl.getExtension("WEBGL_lose_context")?.loseContext();d.remove();p.busy=false;p.app.idleController.reset()};
  d.showModal();p.busy=true;
  try{
    const shader=(kind,source)=>{const sh=gl.createShader(kind);resources.push(["Shader",sh]);gl.shaderSource(sh,source);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));return sh};
    const program=gl.createProgram();resources.push(["Program",program]);
    gl.attachShader(program,shader(gl.VERTEX_SHADER,"attribute vec3 coord;attribute vec2 tex;uniform vec4 view;uniform float zoom;varying vec2 uv;varying float light;void main(){vec3 a=vec3(coord.x*cos(view.x)-coord.z*sin(view.x),coord.y,coord.x*sin(view.x)+coord.z*cos(view.x));vec3 b=vec3(a.x,a.y*cos(view.y)-a.z*sin(view.y),a.y*sin(view.y)+a.z*cos(view.y));gl_Position=vec4(b.xy*view.zw*zoom,-b.z*.4,1.0);uv=tex;light=.65+.35*max(0.,dot(normalize(b),normalize(vec3(-.3,.6,1.))));}"));
    gl.attachShader(program,shader(gl.FRAGMENT_SHADER,"precision mediump float;uniform sampler2D image;varying vec2 uv;varying float light;void main(){gl_FragColor=vec4(texture2D(image,uv).rgb*light,1.);}"));
    gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));gl.useProgram(program);
    const dem=p.project.dem,verts=[],indices=[],cols=240,rows=120;
    const height=(x,y)=>{if(!dem)return 0;const [w,s,e,n]=dem.bounds;if(x<w||x>e||y<s||y>n)return 0;
      const r=dem.heights[Math.round((n-y)/(n-s)*(dem.heights.length-1))];return Math.min(.15,Math.max(-.05,r[Math.round((x-w)/(e-w)*(r.length-1))]/6371008.8*(dem.exaggeration||1)))};
    for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
      const x=i/cols*360-180,y=90-j/rows*180,a=x*Math.PI/180,b=y*Math.PI/180,r=1+height(x,y);
      verts.push(r*Math.cos(b)*Math.sin(a),r*Math.sin(b),r*Math.cos(b)*Math.cos(a),i/cols,j/rows);
      if(j<rows&&i<cols){const k=j*(cols+1)+i;indices.push(k,k+1,k+cols+1,k+1,k+cols+2,k+cols+1)}
    }
    const buffer=(type,data)=>{const b=gl.createBuffer();resources.push(["Buffer",b]);gl.bindBuffer(type,b);gl.bufferData(type,data,gl.STATIC_DRAW)};
    buffer(gl.ARRAY_BUFFER,new Float32Array(verts));buffer(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(indices));
    for(const [name,len,offset] of [["coord",3,0],["tex",2,12]]){const loc=gl.getAttribLocation(program,name);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,len,gl.FLOAT,false,20,offset)}
    const texture=gl.createTexture();resources.push(["Texture",texture]);gl.bindTexture(gl.TEXTURE_2D,texture);
    url=URL.createObjectURL(new Blob([mapImage(p.app,true)],{type:"image/svg+xml"}));const image=new Image();image.src=url;await image.decode();if(!d.open)return;
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.enable(gl.DEPTH_TEST);gl.clearColor(.028,.063,.09,1);
    const draw=()=>{frame=0;const w=canvas.width=canvas.clientWidth,h=canvas.height=canvas.clientHeight;
      gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.uniform4f(gl.getUniformLocation(program,"view"),lon,lat,.9*Math.min(1,h/w),.9*Math.min(1,w/h));gl.uniform1f(gl.getUniformLocation(program,"zoom"),zoom);gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0)};
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(draw)};const resize=new ResizeObserver(schedule);resize.observe(canvas);d.addEventListener("close",()=>resize.disconnect(),{once:true});
    canvas.onpointerdown=e=>{drag=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId)};
    canvas.onpointermove=e=>{if(!drag)return;lon-=(e.clientX-drag[0])*.008;lat=Math.max(-1.57,Math.min(1.57,lat+(e.clientY-drag[1])*.008));drag=[e.clientX,e.clientY];schedule()};
    canvas.onpointerup=canvas.onpointercancel=()=>drag=null;
    const scale=f=>{zoom=Math.min(6,Math.max(.35,zoom*f));schedule()};
    canvas.onwheel=e=>{e.preventDefault();scale(e.deltaY<0?1.12:1/1.12)};
    canvas.onkeydown=e=>{if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","+","-"].includes(e.key)){e.preventDefault();if(e.key==="+")scale(1.1);if(e.key==="-")scale(.9);lon+=(e.key==="ArrowRight"?1:e.key==="ArrowLeft"?-1:0)*.15;lat=Math.max(-1.57,Math.min(1.57,lat+(e.key==="ArrowUp"?.15:e.key==="ArrowDown"?-.15:0)));schedule()}};
    canvas.focus();draw();
  }catch(e){if(d.open)d.close();throw e}
}
