import {forwardRef,useEffect,useImperativeHandle,useRef,useState} from "react";
import {
  ACESFilmicToneMapping,Box3,CanvasTexture,Color,DirectionalLight,DoubleSide,EdgesGeometry,FrontSide,Group,
  HemisphereLight,LineBasicMaterial,LineSegments,Material,Mesh,MeshBasicMaterial,MeshStandardMaterial,
  NoToneMapping,OrthographicCamera,PCFSoftShadowMap,PerspectiveCamera,PlaneGeometry,PMREMGenerator,Scene,ShadowMaterial,
  Sphere,Vector3,WebGLRenderer,type Object3D,type WebGLRenderTarget,
} from "three";
import {RoomEnvironment} from "three/examples/jsm/environments/RoomEnvironment.js";
import {Button,Meta,OrbitLoader,PillMenu,SegmentedTabs,ShimmerText,SliderField,StatusText} from "../ds";
import {disposeSceneObject,loadGlbBytes,parseGlbScene} from "./glb-loader";
import {getGlbSnapshot,peekGlbSnapshot,saveGlbSnapshot} from "./glb-snapshot";
import {createDepthMaterial,createUvCheckerMaterial,createWorldNormalMaterial,focalToVerticalFov,linearDepthRange,orbitDistanceForSphere,orthoHalfExtents,type OrbitProjection} from "./orbit-render";
import {orbitPosition} from "./true-angles";

const clamp=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value));
const wrapAzimuth=(deg:number)=>((((deg+180)%360)+360)%360)-180;
const shortestAngleDelta=(fromDeg:number,toDeg:number)=>{let d=toDeg-fromDeg;if(d>180)d-=360;if(d<-180)d+=360;return d;};
const MIN_ZOOM=0.5,MAX_ZOOM=4.0,DEFAULT_ZOOM=1.0,LENSES=[24,35,50,85],DEFAULT_LENS=50;

export type OrbitPreviewHandle={capturePng:()=>Promise<Blob>};
export type OrbitShading="textured"|"shaded"|"solid"|"wireframe"|"uv"|"depth"|"normal"|"edges";
const SHADINGS:{id:OrbitShading;label:string}[]=[
  {id:"textured",label:"Textured"},{id:"shaded",label:"Shaded"},{id:"solid",label:"Solid"},{id:"wireframe",label:"Wireframe"},
  {id:"uv",label:"UV Checker"},{id:"depth",label:"Z-Depth"},{id:"normal",label:"Normals"},{id:"edges",label:"Edges"},
];
export type LightPresetId="studio"|"rim"|"top"|"raking"|"custom";
type LightPreset={id:LightPresetId;label:string;az:number;el:number;key:number;fill:number;rim:number;env:number};
const LIGHT_PRESETS:readonly LightPreset[]=[
  {id:"studio",label:"Studio",az:35,el:38,key:2.2,fill:0.65,rim:1.15,env:0.85},
  {id:"rim",label:"Rim",az:145,el:20,key:2.4,fill:0.35,rim:1.65,env:0.55},
  {id:"top",label:"Overhead",az:0,el:78,key:2.5,fill:0.55,rim:0.75,env:0.75},
  {id:"raking",label:"Raking",az:-72,el:10,key:2.6,fill:0.35,rim:0.9,env:0.6},
];
const VIEWS:{id:string;label:string;azimuth:number|null;elevation:number|null}[]=[
  {id:"free",label:"Free camera",azimuth:null,elevation:null},{id:"front",label:"Front",azimuth:0,elevation:0},
  {id:"right",label:"Right",azimuth:90,elevation:0},{id:"back",label:"Back",azimuth:180,elevation:0},
  {id:"left",label:"Left",azimuth:-90,elevation:0},{id:"iso-front-right",label:"Isometric front right",azimuth:45,elevation:25},
  {id:"iso-front-left",label:"Isometric front left",azimuth:-45,elevation:25},{id:"iso-back-right",label:"Isometric back right",azimuth:135,elevation:25},
  {id:"iso-back-left",label:"Isometric back left",azimuth:-135,elevation:25},
];
const BACKDROPS:{id:string;label:string}[]=[{id:"--surface-page",label:"Page"},{id:"--surface-panel",label:"Panel"},{id:"--surface-control",label:"Control"}];
const PROJECTIONS:[{id:OrbitProjection;label:string},{id:OrbitProjection;label:string}]=[{id:"perspective",label:"Perspective"},{id:"orthographic",label:"Orthographic"}];

export type OrbitCameraState={azimuth:number;elevation:number;projection?:OrbitProjection;lens?:number;zoom?:number;lightAzimuth?:number;lightElevation?:number;lightPreset?:string};
type MotionTarget={az:number;el:number;zoom:number;panX:number;panY:number;lightAz:number;lightEl:number};
const resolveLightPreset=(id?:string):LightPreset=>LIGHT_PRESETS.find(p=>p.id===id)??LIGHT_PRESETS[0];

function createStageFloor(radius:number,bottomY:number):{group:Group;dispose:()=>void}{
  const discSize=64,alphaCanvas=document.createElement("canvas");alphaCanvas.width=discSize;alphaCanvas.height=discSize;
  const ctx=alphaCanvas.getContext("2d");
  if(ctx){
    const grad=ctx.createRadialGradient(discSize/2,discSize/2,0,discSize/2,discSize/2,discSize/2);
    grad.addColorStop(0,"rgba(255,255,255,0.85)");grad.addColorStop(0.35,"rgba(255,255,255,0.38)");grad.addColorStop(0.78,"rgba(255,255,255,0)");grad.addColorStop(1,"rgba(255,255,255,0)");
    ctx.fillStyle=grad;ctx.fillRect(0,0,discSize,discSize);
  }
  const alphaMap=new CanvasTexture(alphaCanvas),span=Math.max(0.5,radius)*3.0;
  const discGeo=new PlaneGeometry(span,span);discGeo.rotateX(-Math.PI/2);
  const floorMat=new MeshStandardMaterial({color:0x16181c,roughness:0.96,metalness:0,transparent:true,opacity:0.35,alphaMap,depthWrite:false,side:FrontSide});
  const disc=new Mesh(discGeo,floorMat);disc.position.y=bottomY-0.002;disc.receiveShadow=true;
  const shadowGeo=new PlaneGeometry(span,span);shadowGeo.rotateX(-Math.PI/2);
  const shadowMat=new ShadowMaterial({opacity:0.45,transparent:true,depthWrite:false,side:FrontSide});
  const catcher=new Mesh(shadowGeo,shadowMat);catcher.position.y=bottomY-0.001;catcher.receiveShadow=true;
  const group=new Group();group.add(disc,catcher);
  return {group,dispose:()=>{discGeo.dispose();shadowGeo.dispose();alphaMap.dispose();floorMat.dispose();shadowMat.dispose();}};
}

/** Live studio inspection of the real GLB with cached snapshot resting mode and a compositor-smooth orbital loader. */
export const OrbitPreview=forwardRef<OrbitPreviewHandle,{url:string;standalone?:boolean;compact?:boolean;/** True when live WebGL interaction is needed in compact cards (e.g. selected). */active?:boolean;onStatusChange?:(status:"loading"|"ready"|"failed")=>void;
  camera?:OrbitCameraState;onCamera?:(camera:OrbitCameraState)=>void;onOpen?:()=>void;onDragStateChange?:(dragging:boolean)=>void}>(function OrbitPreview({url,standalone=false,compact=false,active=true,onStatusChange,camera,onCamera,onOpen,onDragStateChange},ref){
  const stageRef=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null);
  const drawFrame=useRef<(s:MotionTarget)=>void>(()=>{});
  const paint=useRef<(shading:OrbitShading)=>void>(()=>{});
  const tint=useRef<(token:string)=>void>(()=>{});
  const lensSet=useRef<(mm:number,proj:OrbitProjection,zoom:number)=>void>(()=>{});
  const rigIntensitySet=useRef<(p:LightPreset)=>void>(()=>{});

  const live=!compact||active;
  const initialPreset=resolveLightPreset(camera?.lightPreset);
  const [azimuth,setAzimuth]=useState(camera?.azimuth??0),[elevation,setElevation]=useState(camera?.elevation??0);
  const [zoom,setZoom]=useState(clamp(camera?.zoom??DEFAULT_ZOOM,MIN_ZOOM,MAX_ZOOM));
  const [lightPreset,setLightPreset]=useState<LightPresetId>(camera?.lightPreset==="custom"?"custom":initialPreset.id);
  const [lightAz,setLightAz]=useState(camera?.lightAzimuth??initialPreset.az),[lightEl,setLightEl]=useState(camera?.lightElevation??initialPreset.el);
  const [controlTab,setControlTab]=useState<"camera"|"light">("camera"),[shading,setShading]=useState<OrbitShading>("textured");
  const [view,setView]=useState("free"),[backdrop,setBackdrop]=useState("--surface-page"),[lens,setLens]=useState(camera?.lens??DEFAULT_LENS);
  const [projection,setProjection]=useState<OrbitProjection>(camera?.projection??"perspective");
  const [status,setStatus]=useState<"loading"|"ready"|"failed">("loading");
  const bgColorRef=useRef("#111317");
  const [snapUrl,setSnapUrl]=useState<string|undefined>(()=>peekGlbSnapshot(url,camera,bgColorRef.current));

  const drag=useRef<{mode:"orbit"|"light"|"pan";x:number;y:number;az:number;el:number;panX:number;panY:number;moved:boolean}|null>(null);
  const suppressClickRef=useRef(false);
  const targetRef=useRef<MotionTarget>({az:camera?.azimuth??0,el:camera?.elevation??0,zoom:clamp(camera?.zoom??DEFAULT_ZOOM,MIN_ZOOM,MAX_ZOOM),panX:0,panY:0,lightAz:camera?.lightAzimuth??initialPreset.az,lightEl:camera?.lightElevation??initialPreset.el});
  const currentRef=useRef<MotionTarget>({...targetRef.current});
  const rafRef=useRef(0),wheelCommitTimer=useRef<ReturnType<typeof setTimeout>|null>(null),reducedMotionRef=useRef(false),readyRef=useRef(false);

  const scheduleDraw=()=>{
    if(!readyRef.current||rafRef.current)return;
    let prev=performance.now();
    const tick=(now:number)=>{
      rafRef.current=0;
      const dt=Math.min(0.05,Math.max(0.001,(now-prev)/1000));prev=now;
      const alpha=reducedMotionRef.current?1:1-Math.exp(-16*dt),c=currentRef.current,t=targetRef.current;
      const dAz=shortestAngleDelta(c.az,t.az),dEl=t.el-c.el,dZ=t.zoom-c.zoom,dPx=t.panX-c.panX,dPy=t.panY-c.panY;
      const dLaz=shortestAngleDelta(c.lightAz,t.lightAz),dLel=t.lightEl-c.lightEl;
      if(Math.max(Math.abs(dAz),Math.abs(dEl),Math.abs(dZ)*40,Math.abs(dPx)*80,Math.abs(dPy)*80,Math.abs(dLaz),Math.abs(dLel))<1e-3||alpha>=1){
        Object.assign(c,t);drawFrame.current(c);return;
      }
      c.az=wrapAzimuth(c.az+dAz*alpha);c.el+=dEl*alpha;c.zoom+=dZ*alpha;c.panX+=dPx*alpha;c.panY+=dPy*alpha;c.lightAz=wrapAzimuth(c.lightAz+dLaz*alpha);c.lightEl+=dLel*alpha;
      drawFrame.current(c);rafRef.current=requestAnimationFrame(tick);
    };
    rafRef.current=requestAnimationFrame(tick);
  };

  useImperativeHandle(ref,()=>({capturePng:()=>new Promise<Blob>((resolve,reject)=>{
    if(status!=="ready"||!canvas.current){reject(new Error("Wait for the camera view to finish loading."));return;}
    drawFrame.current(currentRef.current);
    canvas.current.toBlob(blob=>blob?resolve(blob):reject(new Error("The camera view could not be captured.")),"image/png");
  })}),[status]);
  useEffect(()=>onStatusChange?.(status),[onStatusChange,status]);

  useEffect(()=>{
    if(!camera||drag.current)return;
    const p=resolveLightPreset(camera.lightPreset),nextZ=clamp(camera.zoom??DEFAULT_ZOOM,MIN_ZOOM,MAX_ZOOM);
    const nextLaz=camera.lightAzimuth??p.az,nextLel=camera.lightElevation??p.el;
    setAzimuth(camera.azimuth);setElevation(camera.elevation);setZoom(nextZ);setLightAz(nextLaz);setLightEl(nextLel);
    if(camera.lightPreset)setLightPreset(camera.lightPreset==="custom"?"custom":p.id);
    if(camera.lens)setLens(camera.lens);
    if(camera.projection)setProjection(camera.projection);
    targetRef.current={...targetRef.current,az:camera.azimuth,el:camera.elevation,zoom:nextZ,lightAz:nextLaz,lightEl:nextLel};
    scheduleDraw();
  },[camera?.azimuth,camera?.elevation,camera?.zoom,camera?.projection,camera?.lens,camera?.lightAzimuth,camera?.lightElevation,camera?.lightPreset]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Snapshot mode (unselected compact card on Canvas): render once via shared offscreen renderer and display cached bitmap. */
  useEffect(()=>{
    if(live)return;
    const el=stageRef.current;
    const bg=el?getComputedStyle(el).backgroundColor||bgColorRef.current:bgColorRef.current;
    bgColorRef.current=bg;
    const hit=peekGlbSnapshot(url,camera,bg);
    if(hit){setSnapUrl(hit);setStatus("ready");return;}
    let cancelled=false;
    setStatus("loading");
    void getGlbSnapshot(url,camera,bg).then(nextUrl=>{
      if(!cancelled){setSnapUrl(nextUrl);setStatus("ready");}
    },()=>{if(!cancelled)setStatus("failed");});
    return()=>{cancelled=true;};
  },[live,url,camera?.azimuth,camera?.elevation,camera?.zoom,camera?.projection,camera?.lens,camera?.lightAzimuth,camera?.lightElevation,camera?.lightPreset]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Live interactive WebGL mode (selected compact card or full standalone studio). */
  useEffect(()=>{
    if(!live)return;
    const element=canvas.current;if(!element)return;
    reducedMotionRef.current=typeof window!=="undefined"&&window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let disposed=false,renderer:WebGLRenderer|undefined,subject:Object3D|undefined,envRT:WebGLRenderTarget|undefined;
    let restore:()=>void=()=>{},disposeFloor=()=>{},inspection:Material[]=[];
    readyRef.current=false;setStatus("loading");
    const bg=getComputedStyle(element).backgroundColor||bgColorRef.current;bgColorRef.current=bg;
    const existingSnap=peekGlbSnapshot(url,camera,bg);
    if(existingSnap)setSnapUrl(existingSnap);

    let shadow:DirectionalLight["shadow"]|undefined;
    function release(){
      if(disposed)return;
      disposed=true;
      readyRef.current=false;
      if(rafRef.current){cancelAnimationFrame(rafRef.current);rafRef.current=0;}
      if(wheelCommitTimer.current){clearTimeout(wheelCommitTimer.current);wheelCommitTimer.current=null;}
      drawFrame.current=()=>{};paint.current=()=>{};tint.current=()=>{};lensSet.current=()=>{};rigIntensitySet.current=()=>{};
      restore();
      disposeFloor();
      shadow?.dispose();
      envRT?.dispose();
      disposeSceneObject(subject,inspection);
      renderer?.dispose();
      subject=renderer=shadow=envRT=undefined;
      inspection=[];
      disposeFloor=restore=()=>{};
    }
    void (async()=>{
      try{
        const bytes=await loadGlbBytes(url);
        if(disposed)return;
        const gltf=await parseGlbScene(bytes);
        if(disposed){disposeSceneObject(gltf.scene);return;}
        subject=gltf.scene;
        const size=compact?512:640;
        renderer=new WebGLRenderer({canvas:element,antialias:true,alpha:compact,preserveDrawingBuffer:true});
        if(compact)renderer.setClearColor(0x000000,0);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));renderer.setSize(size,size,false);
        const box=new Box3().setFromObject(subject),center=box.getCenter(new Vector3()),sphere=box.getBoundingSphere(new Sphere()),sizeVec=box.getSize(new Vector3());
        subject.position.sub(center);
        const scene=new Scene();scene.background=compact?null:(bg?new Color(bg):null);scene.add(subject);
        if(!compact){
          const pmrem=new PMREMGenerator(renderer),room=new RoomEnvironment();
          try{envRT=pmrem.fromScene(room,0.04);}
          finally{room.dispose();pmrem.dispose();}
          renderer.shadowMap.enabled=true;renderer.shadowMap.type=PCFSoftShadowMap;
        }
        scene.add(new HemisphereLight(0xf2f5f9,compact?0x2a2f3a:0x1a1d22,compact?0.9:0.45));
        const rSafe=Math.max(0.1,sphere.radius),lightDist=rSafe*4,initP=resolveLightPreset(lightPreset);
        const key=new DirectionalLight(0xfffaf2,initP.key);
        shadow=key.shadow;
        if(!compact){
          key.castShadow=true;const s=rSafe*1.4;key.shadow.camera.left=-s;key.shadow.camera.right=s;key.shadow.camera.top=s;key.shadow.camera.bottom=-s;
          key.shadow.camera.near=rSafe*0.5;key.shadow.camera.far=rSafe*8;key.shadow.mapSize.set(1024,1024);key.shadow.bias=-0.0005;key.shadow.normalBias=0.02*rSafe;key.shadow.radius=3;
        }
        const fill=new DirectionalLight(0xdce8f8,initP.fill),rim=new DirectionalLight(0xe6f2ff,initP.rim);
        scene.add(key,fill,rim);
        let floor:ReturnType<typeof createStageFloor>|undefined;
        if(!compact){floor=createStageFloor(rSafe,-sizeVec.y*0.5);disposeFloor=floor.dispose;scene.add(floor.group);}

        const margin=compact?1.04:1.08;
        const persp=new PerspectiveCamera(30,1,0.01,1000),{halfW,halfH}=orthoHalfExtents(sphere.radius,1,margin),ortho=new OrthographicCamera(-halfW,halfW,halfH,-halfH,0.01,1000);
        let activeCam:PerspectiveCamera|OrthographicCamera=projection==="orthographic"?ortho:persp;
        let baseRadius=orbitDistanceForSphere(sphere.radius,focalToVerticalFov(lens),1,margin);
        const depthRange=linearDepthRange(baseRadius,sphere.radius);
        let depth:ReturnType<typeof createDepthMaterial>|undefined;
        lensSet.current=(mm,proj,z)=>{persp.fov=focalToVerticalFov(mm);persp.updateProjectionMatrix();baseRadius=orbitDistanceForSphere(sphere.radius,persp.fov,1,margin);activeCam=proj==="orthographic"?ortho:persp;ortho.zoom=z;ortho.updateProjectionMatrix();};
        let activeEnvIntensity=initP.env;
        rigIntensitySet.current=p=>{key.intensity=p.key;fill.intensity=p.fill;rim.intensity=p.rim;activeEnvIntensity=p.env;if(envRT&&scene.environment)scene.environmentIntensity=p.env;};
        tint.current=token=>{const value=getComputedStyle(element).getPropertyValue(token).trim();if(value)scene.background=new Color(value);};

        const meshes:Mesh[]=[];
        subject.traverse((node:Object3D)=>{const m=node as Mesh;if(m.isMesh){if(!m.geometry.attributes.normal)m.geometry.computeVertexNormals();meshes.push(m);m.castShadow=!compact;m.receiveShadow=!compact;}});
        const originals=new Map<Mesh,Material|Material[]>(meshes.map(mesh=>[mesh,mesh.material]));
        let clay:MeshStandardMaterial|undefined,flat:MeshBasicMaterial|undefined,wire:MeshBasicMaterial|undefined,uvChecker:ReturnType<typeof createUvCheckerMaterial>|undefined;
        let normal:ReturnType<typeof createWorldNormalMaterial>|undefined,edgeFill:MeshBasicMaterial|undefined,edgeLines:LineSegments[]|undefined;

        const materialFor=(mode:OrbitShading)=>{
          if(mode==="textured")return undefined;
          if(mode==="shaded")return clay??=(inspection.push(clay=new MeshStandardMaterial({color:0xb9bdc3,roughness:0.65,metalness:0.08})),clay);
          if(mode==="solid")return flat??=(inspection.push(flat=new MeshBasicMaterial({color:0xb9bdc3,toneMapped:false})),flat);
          if(mode==="wireframe")return wire??=(inspection.push(wire=new MeshBasicMaterial({color:0xe6e8ea,wireframe:true,toneMapped:false})),wire);
          if(mode==="uv")return uvChecker??=(inspection.push(uvChecker=createUvCheckerMaterial()),uvChecker);
          if(mode==="depth"){if(!depth){depth=createDepthMaterial(depthRange.near,depthRange.far);depth.toneMapped=false;inspection.push(depth);}return depth;}
          if(mode==="normal")return normal??=(normal=createWorldNormalMaterial(),normal.toneMapped=false,inspection.push(normal),normal);
          if(!edgeFill){edgeFill=new MeshBasicMaterial({color:0xffffff,side:DoubleSide,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1,toneMapped:false});const lineMat=new LineBasicMaterial({color:0x111111,toneMapped:false});edgeLines=meshes.map(m=>{const l=new LineSegments(new EdgesGeometry(m.geometry,25),lineMat);l.visible=false;m.add(l);return l;});inspection.push(edgeFill,lineMat);}
          return edgeFill;
        };
        restore=()=>{if(edgeLines)for(const l of edgeLines){l.removeFromParent();l.geometry.dispose();}for(const mesh of meshes)mesh.material=originals.get(mesh)!;};

        paint.current=mode=>{
          const lit=mode==="textured"||mode==="shaded",mat=materialFor(mode);
          if(edgeLines)for(const l of edgeLines)l.visible=mode==="edges";
          renderer!.toneMapping=lit?ACESFilmicToneMapping:NoToneMapping;renderer!.toneMappingExposure=1.05;
          if(envRT){scene.environment=lit?envRT.texture:null;scene.environmentIntensity=activeEnvIntensity;}
          if(floor)floor.group.visible=!compact&&lit;
          if(mode==="depth")scene.background=new Color(0x000000);
          else if(mode==="normal")scene.background=new Color(0x8080ff);
          else if(mode==="edges")scene.background=new Color(0xffffff);
          else if(!compact)tint.current(backdrop);
          for(const mesh of meshes)mesh.material=mat??originals.get(mesh)!;
        };

        const panTarget=new Vector3();
        drawFrame.current=s=>{
          const effDist=baseRadius/clamp(s.zoom,MIN_ZOOM,MAX_ZOOM);
          if(activeCam===persp){persp.near=Math.max(0.002,effDist-sphere.radius*1.4);persp.far=Math.max(100,effDist+sphere.radius*4);persp.updateProjectionMatrix();}
          else{ortho.zoom=clamp(s.zoom,MIN_ZOOM,MAX_ZOOM);ortho.updateProjectionMatrix();}
          if(depth){const r=linearDepthRange(effDist,sphere.radius);depth.uniforms.uNear.value=r.near;depth.uniforms.uFar.value=r.far;}
          const camDist=activeCam===persp?effDist:baseRadius,[cx,cy,cz]=orbitPosition(s.az,s.el,camDist);
          activeCam.position.set(cx,cy,cz);activeCam.lookAt(0,0,0);activeCam.updateMatrixWorld();
          if(s.panX!==0||s.panY!==0){
            panTarget.copy(new Vector3().setFromMatrixColumn(activeCam.matrixWorld,0).multiplyScalar(s.panX*rSafe)).add(new Vector3().setFromMatrixColumn(activeCam.matrixWorld,1).multiplyScalar(s.panY*rSafe));
            if(panTarget.length()>rSafe*1.15)panTarget.setLength(rSafe*1.15);
            activeCam.position.set(cx+panTarget.x,cy+panTarget.y,cz+panTarget.z);activeCam.lookAt(panTarget);
          }
          key.position.set(...orbitPosition(s.lightAz,s.lightEl,lightDist));
          fill.position.set(...orbitPosition(wrapAzimuth(s.lightAz-120),clamp(s.lightEl*0.35-8,-20,35),lightDist));
          rim.position.set(...orbitPosition(wrapAzimuth(s.lightAz+155),clamp(28-s.lightEl*0.25,12,55),lightDist));
          renderer!.render(scene,activeCam);
        };

        lensSet.current(lens,projection,currentRef.current.zoom);
        paint.current(shading);
        drawFrame.current(currentRef.current);
        readyRef.current=true;setStatus("ready");
        if(compact&&onCamera)saveGlbSnapshot(element,url,{azimuth:currentRef.current.az,elevation:currentRef.current.el,projection,lens,zoom:currentRef.current.zoom,lightAzimuth:currentRef.current.lightAz,lightElevation:currentRef.current.lightEl,lightPreset},bg);
      }catch{if(!disposed){release();setStatus("failed");}}
    })();

    return release;
  },[live,url,compact]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(()=>{
    if(compact||!live)return;
    const st=stageRef.current;if(!st)return;
    const onWheel=(event:WheelEvent)=>{
      event.preventDefault();event.stopPropagation();
      const dy=event.deltaMode===1?event.deltaY*16:event.deltaMode===2?event.deltaY*400:event.deltaY;
      const nextZ=clamp(targetRef.current.zoom*Math.exp(-dy*0.0018),MIN_ZOOM,MAX_ZOOM);
      targetRef.current={...targetRef.current,zoom:nextZ};setZoom(nextZ);scheduleDraw();
      if(wheelCommitTimer.current)clearTimeout(wheelCommitTimer.current);
      wheelCommitTimer.current=setTimeout(()=>onCamera?.({azimuth:targetRef.current.az,elevation:targetRef.current.el,projection,lens,zoom:nextZ,lightAzimuth:targetRef.current.lightAz,lightElevation:targetRef.current.lightEl,lightPreset}),150);
    };
    st.addEventListener("wheel",onWheel,{passive:false});
    return()=>{st.removeEventListener("wheel",onWheel);if(wheelCommitTimer.current){clearTimeout(wheelCommitTimer.current);wheelCommitTimer.current=null;}};
  },[compact,live,status,projection,lens,lightPreset]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(()=>{
    if(live&&status==="ready"){lensSet.current(lens,projection,targetRef.current.zoom);paint.current(shading);drawFrame.current(currentRef.current);scheduleDraw();}
  },[live,shading,backdrop,lens,projection,status]); // eslint-disable-line react-hooks/exhaustive-deps

  function commitCamera(partial?:Partial<OrbitCameraState>){
    const next={azimuth:targetRef.current.az,elevation:targetRef.current.el,projection,lens,zoom:targetRef.current.zoom,lightAzimuth:targetRef.current.lightAz,lightElevation:targetRef.current.lightEl,lightPreset,...partial};
    if(compact&&onCamera&&readyRef.current&&canvas.current)saveGlbSnapshot(canvas.current,url,next,bgColorRef.current);
    onCamera?.(next);
  }
  function pickView(id:string){
    const next=VIEWS.find(item=>item.id===id);if(!next)return;
    setView(id);
    if(next.azimuth!==null&&next.elevation!==null){targetRef.current={...targetRef.current,az:next.azimuth,el:next.elevation};setAzimuth(next.azimuth);setElevation(next.elevation);scheduleDraw();commitCamera({azimuth:next.azimuth,elevation:next.elevation});}
  }
  function pickLightPreset(id:string){
    if(id==="custom"){setLightPreset("custom");return;}
    const p=resolveLightPreset(id);setLightPreset(p.id);setLightAz(p.az);setLightEl(p.el);rigIntensitySet.current(p);
    targetRef.current={...targetRef.current,lightAz:p.az,lightEl:p.el};scheduleDraw();commitCamera({lightAzimuth:p.az,lightElevation:p.el,lightPreset:p.id});
  }
  function resetAll(){
    const studio=LIGHT_PRESETS[0];setView("free");setAzimuth(0);setElevation(0);setZoom(DEFAULT_ZOOM);setLightPreset("studio");setLightAz(studio.az);setLightEl(studio.el);
    rigIntensitySet.current(studio);targetRef.current={az:0,el:0,zoom:DEFAULT_ZOOM,panX:0,panY:0,lightAz:studio.az,lightEl:studio.el};scheduleDraw();
    commitCamera({azimuth:0,elevation:0,zoom:DEFAULT_ZOOM,lightAzimuth:studio.az,lightElevation:studio.el,lightPreset:"studio"});
  }

  const lightItems=[...LIGHT_PRESETS.map(({id,label})=>({id,label})),...(lightPreset==="custom"?[{id:"custom",label:"Custom"}]:[])];
  return <div className="cf-orbit-preview" data-compact={compact||undefined} data-standalone={standalone||undefined}>
    <div ref={stageRef} className="cf-orbit-preview__stage ds-orbit-stage" data-compact={compact||undefined}>
      <OrbitLoader ready={status==="ready"||(live&&!!snapUrl)}/>
      {snapUrl&&(!live||status!=="ready")&&<img className="ds-orbit-preview" data-model-thumb="true" data-ready="" src={snapUrl} alt="3D orbit preview" draggable={false}/>}
      {live&&<canvas ref={canvas} role="img" aria-label="Interactive 3D orbit preview of the generated mesh" className="ds-orbit-preview" data-ready={status==="ready"||undefined}
        draggable={compact||undefined}
        onDragStart={compact?event=>{event.preventDefault();event.stopPropagation();}:undefined}
        onContextMenu={event=>{if(!compact)event.preventDefault();}} onDoubleClick={()=>{if(!compact&&status==="ready")resetAll();}}
        onPointerDown={event=>{
          event.currentTarget.setPointerCapture(event.pointerId);
          suppressClickRef.current=false;
          const mode=!compact&&(event.button===2||event.button===1||event.altKey)?"pan":!compact&&event.shiftKey?"light":"orbit";
          drag.current={mode,x:event.clientX,y:event.clientY,az:mode==="light"?lightAz:azimuth,el:mode==="light"?lightEl:elevation,panX:targetRef.current.panX,panY:targetRef.current.panY,moved:false};
          onDragStateChange?.(true);
          if(mode==="orbit")setView("free");
        }}
        onPointerMove={event=>{
          const d=drag.current;if(!d)return;
          const dx=event.clientX-d.x,dy=event.clientY-d.y;
          if(Math.hypot(dx,dy)>=4)d.moved=true;
          if(d.mode==="pan"){const step=0.0045/Math.max(0.4,targetRef.current.zoom);targetRef.current={...targetRef.current,panX:clamp(d.panX-dx*step,-1.2,1.2),panY:clamp(d.panY+dy*step,-1.2,1.2)};}
          else if(d.mode==="light"){const nextLaz=wrapAzimuth(d.az+dx*0.45),nextLel=clamp(d.el-dy*0.35,-15,85);targetRef.current={...targetRef.current,lightAz:nextLaz,lightEl:nextLel};setLightPreset("custom");setLightAz(nextLaz);setLightEl(nextLel);}
          else{const nextAz=wrapAzimuth(d.az-dx*0.45),nextEl=clamp(d.el+dy*0.35,-75,80);targetRef.current={...targetRef.current,az:nextAz,el:nextEl};setAzimuth(nextAz);setElevation(nextEl);}
          scheduleDraw();
        }}
        onPointerUp={event=>{
          const wasDrag=!!drag.current?.moved;
          drag.current=null;
          if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
          suppressClickRef.current=wasDrag;
          onDragStateChange?.(false);
          if(wasDrag)commitCamera();
          else if(onOpen)onOpen();
        }}
        onClick={event=>{
          if(suppressClickRef.current){suppressClickRef.current=false;event.preventDefault();event.stopPropagation();return;}
          if(compact&&onOpen)event.stopPropagation();
        }}
        onPointerCancel={()=>{drag.current=null;suppressClickRef.current=false;onDragStateChange?.(false);}}/>}
      {standalone&&status==="ready"&&<>
        <div className="cf-orbit-preview__tools">
          <PillMenu name="Shading" label={SHADINGS.find(item=>item.id===shading)?.label??"Textured"} items={SHADINGS} value={shading} onPick={id=>setShading(id as OrbitShading)}/>
          <PillMenu name="Light" label={lightItems.find(item=>item.id===lightPreset)?.label??"Studio"} items={lightItems} value={lightPreset} onPick={pickLightPreset}/>
          <PillMenu name="Background" label={BACKDROPS.find(item=>item.id===backdrop)?.label??"Page"} items={BACKDROPS} value={backdrop} onPick={setBackdrop}/>
        </div>
        <div className="cf-orbit-preview__views">
          <PillMenu name="Camera" label={VIEWS.find(item=>item.id===view)?.label??"Free camera"} items={VIEWS.map(({id,label})=>({id,label}))} value={view} onPick={pickView}/>
          <PillMenu name="Projection" label={PROJECTIONS.find(item=>item.id===projection)?.label??"Perspective"} items={PROJECTIONS} value={projection} onPick={id=>{const next=id as OrbitProjection;setProjection(next);commitCamera({projection:next});}}/>
          {projection==="perspective"&&<PillMenu name="Lens" label={`${lens} mm`} items={LENSES.map(mm=>({id:String(mm),label:`${mm} mm`}))} value={String(lens)} onPick={id=>{const next=Number(id);setLens(next);commitCamera({lens:next});}}/>}
        </div>
      </>}
    </div>
    {!compact&&<>
      <SegmentedTabs quiet label="Preview controls" value={controlTab} items={[{id:"camera",label:"Camera"},{id:"light",label:"Light"}]} onChange={setControlTab}/>
      {controlTab==="camera"?<>
        <SliderField label="Orbit" unit="°" min={-180} max={180} value={Math.round(azimuth)} onChange={value=>{setView("free");setAzimuth(value);targetRef.current={...targetRef.current,az:value};scheduleDraw();}}/>
        <SliderField label="Height" unit="°" min={-75} max={80} value={Math.round(elevation)} onChange={value=>{setView("free");setElevation(value);targetRef.current={...targetRef.current,el:value};scheduleDraw();}}/>
      </>:<>
        <SliderField label="Light angle" unit="°" min={-180} max={180} value={Math.round(lightAz)} onChange={value=>{setLightPreset("custom");setLightAz(value);targetRef.current={...targetRef.current,lightAz:value};scheduleDraw();}}/>
        <SliderField label="Light height" unit="°" min={-15} max={85} value={Math.round(lightEl)} onChange={value=>{setLightPreset("custom");setLightEl(value);targetRef.current={...targetRef.current,lightEl:value};scheduleDraw();}}/>
      </>}
      <div className="cf-orbit-preview__meta">
        <Meta>Drag to orbit · Scroll to zoom ({Math.round(zoom*100)}%) · Shift+drag light · Right-drag pan. {standalone?"This is the actual model geometry.":"Painting uses the eight saved views."}</Meta>
        <Button variant="ghost" onClick={resetAll}>Reset view</Button>
      </div>
    </>}
    {!compact&&status==="loading"&&<ShimmerText>Loading 3D geometry</ShimmerText>}
    {!compact&&status==="failed"&&<StatusText tone="warn">The 3D model could not be previewed here. {standalone?"Check that this is a supported self-contained GLB.":"The eight saved views are still available."}</StatusText>}
  </div>;
});
