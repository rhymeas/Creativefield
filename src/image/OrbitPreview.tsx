import {forwardRef,useEffect,useImperativeHandle,useRef,useState} from "react";
import {
  ACESFilmicToneMapping,
  Box3,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  FrontSide,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  LoadingManager,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoToneMapping,
  OrthographicCamera,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  ShadowMaterial,
  Sphere,
  TextureLoader,
  Vector3,
  WebGLRenderer,
  type Object3D,
  type WebGLRenderTarget,
} from "three";
import {RoomEnvironment} from "three/examples/jsm/environments/RoomEnvironment.js";
import {GLTFLoader} from "three/examples/jsm/loaders/GLTFLoader.js";
import {Button,Meta,PillMenu,SegmentedTabs,ShimmerText,SliderField,StatusText} from "../ds";
import {inspectGlb} from "../team/three-d/glb-document";
import {createDepthMaterial,createUvCheckerMaterial,createWorldNormalMaterial,focalToVerticalFov,linearDepthRange,orbitDistanceForSphere,orthoHalfExtents,type OrbitProjection} from "./orbit-render";
import {createPointCloudLoader} from "./point-cloud-loader";
import {orbitPosition} from "./true-angles";

const clamp=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value));
const wrapAzimuth=(deg:number)=>((((deg+180)%360)+360)%360)-180;
const shortestAngleDelta=(fromDeg:number,toDeg:number)=>{let d=toDeg-fromDeg;if(d>180)d-=360;if(d<-180)d+=360;return d;};

const MIN_ZOOM=0.5,MAX_ZOOM=4.0,DEFAULT_ZOOM=1.0;

export type OrbitPreviewHandle={capturePng:()=>Promise<Blob>};

/* How the mesh is drawn. Textured keeps the file's own materials; the others replace them for inspection & multi-pass inspection. */
export type OrbitShading="textured"|"shaded"|"solid"|"wireframe"|"uv"|"depth"|"normal"|"edges";
const SHADINGS:{id:OrbitShading;label:string}[]=[
  {id:"textured",label:"Textured"},{id:"shaded",label:"Shaded"},{id:"solid",label:"Solid"},
  {id:"wireframe",label:"Wireframe"},{id:"uv",label:"UV Checker"},{id:"depth",label:"Z-Depth"},{id:"normal",label:"Normals"},{id:"edges",label:"Edges"},
];

export type LightPresetId="studio"|"rim"|"top"|"raking"|"custom";
type LightPreset={id:LightPresetId;label:string;az:number;el:number;key:number;fill:number;rim:number;env:number};
const LIGHT_PRESETS:readonly LightPreset[]=[
  {id:"studio",label:"Studio",az:35,el:38,key:2.2,fill:0.65,rim:1.15,env:0.85},
  {id:"rim",label:"Rim",az:145,el:20,key:2.4,fill:0.35,rim:1.65,env:0.55},
  {id:"top",label:"Overhead",az:0,el:78,key:2.5,fill:0.55,rim:0.75,env:0.75},
  {id:"raking",label:"Raking",az:-72,el:10,key:2.6,fill:0.35,rim:0.9,env:0.6},
];

/* Camera presets snap the orbit to a fixed angle; "free" is what dragging or the sliders leave behind. */
const VIEWS:{id:string;label:string;azimuth:number|null;elevation:number|null}[]=[
  {id:"free",label:"Free camera",azimuth:null,elevation:null},
  {id:"front",label:"Front",azimuth:0,elevation:0},
  {id:"right",label:"Right",azimuth:90,elevation:0},
  {id:"back",label:"Back",azimuth:180,elevation:0},
  {id:"left",label:"Left",azimuth:-90,elevation:0},
  {id:"iso-front-right",label:"Isometric front right",azimuth:45,elevation:25},
  {id:"iso-front-left",label:"Isometric front left",azimuth:-45,elevation:25},
  {id:"iso-back-right",label:"Isometric back right",azimuth:135,elevation:25},
  {id:"iso-back-left",label:"Isometric back left",azimuth:-135,elevation:25},
];

/* Backdrop = one of the design-system surface tokens, read at draw time so the tint follows the theme. */
const BACKDROPS:{id:string;label:string}[]=[{id:"--surface-page",label:"Page"},{id:"--surface-panel",label:"Panel"},{id:"--surface-control",label:"Control"}];

const PROJECTIONS:[{id:OrbitProjection;label:string},{id:OrbitProjection;label:string}]=[{id:"perspective",label:"Perspective"},{id:"orthographic",label:"Orthographic"}];
/* Lenses are a choice, not a typed field (DS rule 66). The 24 mm sensor height sets the vertical field of view. */
const LENSES=[24,35,50,85];
const DEFAULT_LENS=50;

export type OrbitCameraState={
  azimuth:number;
  elevation:number;
  projection?:OrbitProjection;
  lens?:number;
  zoom?:number;
  lightAzimuth?:number;
  lightElevation?:number;
  lightPreset?:string;
};

type MotionTarget={az:number;el:number;zoom:number;panX:number;panY:number;lightAz:number;lightEl:number};

function resolveLightPreset(id?:string):LightPreset{
  return LIGHT_PRESETS.find(p=>p.id===id)??LIGHT_PRESETS[0];
}

function createStageFloor(radius:number,bottomY:number):{group:Group;dispose:()=>void}{
  const discSize=64;
  const alphaCanvas=document.createElement("canvas");
  alphaCanvas.width=discSize;alphaCanvas.height=discSize;
  const ctx=alphaCanvas.getContext("2d");
  if(ctx){
    const grad=ctx.createRadialGradient(discSize/2,discSize/2,0,discSize/2,discSize/2,discSize/2);
    grad.addColorStop(0,"rgba(255,255,255,0.85)");
    grad.addColorStop(0.35,"rgba(255,255,255,0.38)");
    grad.addColorStop(0.78,"rgba(255,255,255,0)");
    grad.addColorStop(1,"rgba(255,255,255,0)");
    ctx.fillStyle=grad;
    ctx.fillRect(0,0,discSize,discSize);
  }
  const alphaMap=new CanvasTexture(alphaCanvas);
  const span=Math.max(0.5,radius)*3.0;
  const discGeo=new PlaneGeometry(span,span);
  discGeo.rotateX(-Math.PI/2);
  const floorMat=new MeshStandardMaterial({color:0x16181c,roughness:0.96,metalness:0,transparent:true,opacity:0.35,alphaMap,depthWrite:false,side:FrontSide});
  const disc=new Mesh(discGeo,floorMat);
  disc.position.y=bottomY-0.002;
  disc.receiveShadow=true;

  const shadowGeo=new PlaneGeometry(span,span);
  shadowGeo.rotateX(-Math.PI/2);
  const shadowMat=new ShadowMaterial({opacity:0.45,transparent:true,depthWrite:false,side:FrontSide});
  const catcher=new Mesh(shadowGeo,shadowMat);
  catcher.position.y=bottomY-0.001;
  catcher.receiveShadow=true;

  const group=new Group();
  group.add(disc,catcher);
  return {
    group,
    dispose:()=>{discGeo.dispose();shadowGeo.dispose();alphaMap.dispose();floorMat.dispose();shadowMat.dispose();},
  };
}

/** Live studio inspection of the real GLB with adjustable 3-point lighting, IBL, damped wheel zoom, and a GPU morphing point-cloud loader. */
export const OrbitPreview=forwardRef<OrbitPreviewHandle,{url:string;standalone?:boolean;compact?:boolean;onStatusChange?:(status:"loading"|"ready"|"failed")=>void;
  /** Where the camera starts, and where it is after each turn (the canvas keeps a 3D card's angle, lens, zoom, lighting and projection). */
  camera?:OrbitCameraState;onCamera?:(camera:OrbitCameraState)=>void}>(function OrbitPreview({url,standalone=false,compact=false,onStatusChange,camera,onCamera},ref){
  const stageRef=useRef<HTMLDivElement>(null);
  const canvas=useRef<HTMLCanvasElement>(null);
  const drawFrame=useRef<(s:MotionTarget)=>void>(()=>{});
  const paint=useRef<(shading:OrbitShading)=>void>(()=>{});
  const tint=useRef<(token:string)=>void>(()=>{});
  const lensSet=useRef<(mm:number,proj:OrbitProjection,zoom:number)=>void>(()=>{});
  const rigIntensitySet=useRef<(p:LightPreset)=>void>(()=>{});

  const initialPreset=resolveLightPreset(camera?.lightPreset);
  const [azimuth,setAzimuth]=useState(camera?.azimuth??0);
  const [elevation,setElevation]=useState(camera?.elevation??0);
  const [zoom,setZoom]=useState(clamp(camera?.zoom??DEFAULT_ZOOM,MIN_ZOOM,MAX_ZOOM));
  const [lightPreset,setLightPreset]=useState<LightPresetId>(camera?.lightPreset==="custom"?"custom":initialPreset.id);
  const [lightAz,setLightAz]=useState(camera?.lightAzimuth??initialPreset.az);
  const [lightEl,setLightEl]=useState(camera?.lightElevation??initialPreset.el);
  const [controlTab,setControlTab]=useState<"camera"|"light">("camera");
  const [shading,setShading]=useState<OrbitShading>("textured");
  const [view,setView]=useState("free");
  const [backdrop,setBackdrop]=useState("--surface-page");
  const [lens,setLens]=useState(camera?.lens??DEFAULT_LENS);
  const [projection,setProjection]=useState<OrbitProjection>(camera?.projection??"perspective");
  const [status,setStatus]=useState<"loading"|"ready"|"failed">("loading");

  const drag=useRef<{mode:"orbit"|"light"|"pan";x:number;y:number;az:number;el:number;panX:number;panY:number}|null>(null);
  const targetRef=useRef<MotionTarget>({az:camera?.azimuth??0,el:camera?.elevation??0,zoom:clamp(camera?.zoom??DEFAULT_ZOOM,MIN_ZOOM,MAX_ZOOM),panX:0,panY:0,lightAz:camera?.lightAzimuth??initialPreset.az,lightEl:camera?.lightElevation??initialPreset.el});
  const currentRef=useRef<MotionTarget>({...targetRef.current});
  const rafRef=useRef(0);
  const wheelCommitTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const reducedMotionRef=useRef(false);
  const readyRef=useRef(false);

  const scheduleDraw=()=>{
    if(!readyRef.current)return;
    if(rafRef.current)return;
    let prev=performance.now();
    const tick=(now:number)=>{
      rafRef.current=0;
      const dt=Math.min(0.05,Math.max(0.001,(now-prev)/1000));
      prev=now;
      const alpha=reducedMotionRef.current?1:1-Math.exp(-16*dt);
      const c=currentRef.current,t=targetRef.current;
      const dAz=shortestAngleDelta(c.az,t.az),dEl=t.el-c.el,dZ=t.zoom-c.zoom;
      const dPx=t.panX-c.panX,dPy=t.panY-c.panY;
      const dLaz=shortestAngleDelta(c.lightAz,t.lightAz),dLel=t.lightEl-c.lightEl;
      const maxDelta=Math.max(Math.abs(dAz),Math.abs(dEl),Math.abs(dZ)*40,Math.abs(dPx)*80,Math.abs(dPy)*80,Math.abs(dLaz),Math.abs(dLel));
      if(maxDelta<1e-3||alpha>=1){
        Object.assign(c,t);
        drawFrame.current(c);
        return;
      }
      c.az=wrapAzimuth(c.az+dAz*alpha);
      c.el+=dEl*alpha;
      c.zoom+=dZ*alpha;
      c.panX+=dPx*alpha;
      c.panY+=dPy*alpha;
      c.lightAz=wrapAzimuth(c.lightAz+dLaz*alpha);
      c.lightEl+=dLel*alpha;
      drawFrame.current(c);
      rafRef.current=requestAnimationFrame(tick);
    };
    rafRef.current=requestAnimationFrame(tick);
  };

  useImperativeHandle(ref,()=>({capturePng:()=>new Promise<Blob>((resolve,reject)=>{
    if(status!=="ready"||!canvas.current){reject(new Error("Wait for the camera view to finish loading."));return;}
    drawFrame.current(currentRef.current);
    canvas.current.toBlob(blob=>blob?resolve(blob):reject(new Error("The camera view could not be captured.")),"image/png");
  })}),[status]);
  useEffect(()=>onStatusChange?.(status),[onStatusChange,status]);

  // Sync external camera prop changes cleanly when not dragging
  useEffect(()=>{
    if(!camera||drag.current)return;
    const p=resolveLightPreset(camera.lightPreset);
    const nextZ=clamp(camera.zoom??DEFAULT_ZOOM,MIN_ZOOM,MAX_ZOOM);
    const nextLaz=camera.lightAzimuth??p.az;
    const nextLel=camera.lightElevation??p.el;
    setAzimuth(camera.azimuth);setElevation(camera.elevation);setZoom(nextZ);
    setLightAz(nextLaz);setLightEl(nextLel);
    if(camera.lightPreset)setLightPreset(camera.lightPreset==="custom"?"custom":p.id);
    if(camera.lens)setLens(camera.lens);
    if(camera.projection)setProjection(camera.projection);
    targetRef.current={...targetRef.current,az:camera.azimuth,el:camera.elevation,zoom:nextZ,lightAz:nextLaz,lightEl:nextLel};
    scheduleDraw();
  },[camera?.azimuth,camera?.elevation,camera?.zoom,camera?.projection,camera?.lens,camera?.lightAzimuth,camera?.lightElevation,camera?.lightPreset]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(()=>{
    const element=canvas.current;
    if(!element)return;
    reducedMotionRef.current=typeof window!=="undefined"&&window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let disposed=false,loaderRaf=0;
    let renderer:WebGLRenderer|undefined,subject:Object3D|undefined,restore:()=>void=()=>{};
    let inspection:Material[]=[],envRT:WebGLRenderTarget|undefined,disposeFloor=()=>{};
    readyRef.current=false;
    setStatus("loading");

    // Create renderer immediately so the square stage never jumps and shows the morphing point-cloud loader
    let cloudHandle:ReturnType<typeof createPointCloudLoader>|undefined;
    try{
      const pxRatio=Math.min(window.devicePixelRatio||1,2);
      const size=compact?512:640;
      renderer=new WebGLRenderer({canvas:element,antialias:true,preserveDrawingBuffer:true});
      renderer.setPixelRatio(pxRatio);
      renderer.setSize(size,size,false);
      renderer.toneMapping=NoToneMapping;

      const styles=getComputedStyle(element);
      const bgToken=styles.getPropertyValue("--surface-page").trim()||styles.backgroundColor;
      const textCol=styles.getPropertyValue("--text-primary").trim()||"#f7f7f8";
      const accentCol=styles.getPropertyValue("--accent").trim()||"#2fa8ff";

      const loaderScene=new Scene();
      if(bgToken)loaderScene.background=new Color(bgToken);
      const loaderCam=new PerspectiveCamera(35,1,0.1,20);
      loaderCam.position.set(0,0,3.1);
      loaderCam.lookAt(0,0,0);
      cloudHandle=createPointCloudLoader(compact,new Color(textCol),new Color(accentCol));
      loaderScene.add(cloudHandle.points);

      const tStart=performance.now();
      const renderLoader=(now:number)=>{
        if(disposed||!renderer||!cloudHandle)return;
        cloudHandle.update((now-tStart)/1000,1,pxRatio);
        renderer.render(loaderScene,loaderCam);
        if(!reducedMotionRef.current)loaderRaf=requestAnimationFrame(renderLoader);
      };
      renderLoader(tStart);
    }catch{
      // WebGL context unavailable (still surface clean status)
    }

    void (async()=>{
      try{
        const response=await fetch(url);if(!response.ok)throw new Error("Model unavailable");
        const bytes=new Uint8Array(await response.arrayBuffer());
        inspectGlb(bytes);
        const manager=new LoadingManager();
        manager.setURLModifier(resource=>{if(/^(blob:|data:)/.test(resource))return resource;throw new Error("External model resources are unsupported");});
        const gltf=await new GLTFLoader(manager).register(parser=>{parser.textureLoader=new TextureLoader(manager);return {name:"COMFYFIELD_local_images"};}).parseAsync(bytes.buffer,"");
        if(disposed)return;

        if(loaderRaf){cancelAnimationFrame(loaderRaf);loaderRaf=0;}
        cloudHandle?.dispose();cloudHandle=undefined;

        if(!renderer){
          renderer=new WebGLRenderer({canvas:element,antialias:true,preserveDrawingBuffer:true});
          renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
          renderer.setSize(compact?512:640,compact?512:640,false);
        }

        subject=gltf.scene;
        const box=new Box3().setFromObject(subject),center=box.getCenter(new Vector3()),sphere=box.getBoundingSphere(new Sphere());
        const sizeVec=box.getSize(new Vector3());
        subject.position.sub(center);

        const scene=new Scene(),surface=getComputedStyle(element).backgroundColor;
        scene.background=surface?new Color(surface):null;
        scene.add(subject);

        // Bake procedural RoomEnvironment once on non-compact viewports for crisp studio metallic PBR reflections
        if(!compact){
          const pmrem=new PMREMGenerator(renderer);
          const room=new RoomEnvironment();
          envRT=pmrem.fromScene(room,0.04);
          room.dispose();
          pmrem.dispose();
          renderer.shadowMap.enabled=true;
          renderer.shadowMap.type=PCFSoftShadowMap;
        }

        const hemi=new HemisphereLight(0xf2f5f9,compact?0x262b33:0x1a1d22,compact?0.85:0.45);
        scene.add(hemi);

        const rSafe=Math.max(0.1,sphere.radius);
        const lightDist=rSafe*4;
        const initP=resolveLightPreset(lightPreset);

        const key=new DirectionalLight(0xfffaf2,initP.key);
        if(!compact){
          key.castShadow=true;
          const s=rSafe*1.4;
          key.shadow.camera.left=-s;key.shadow.camera.right=s;key.shadow.camera.top=s;key.shadow.camera.bottom=-s;
          key.shadow.camera.near=rSafe*0.5;key.shadow.camera.far=rSafe*8;
          key.shadow.mapSize.set(1024,1024);
          key.shadow.bias=-0.0005;
          key.shadow.normalBias=0.02*rSafe;
          key.shadow.radius=3;
        }
        const fill=new DirectionalLight(0xdce8f8,initP.fill);
        const rim=new DirectionalLight(0xe6f2ff,initP.rim);
        scene.add(key,fill,rim);

        const floor=createStageFloor(rSafe,-sizeVec.y*0.5);
        disposeFloor=floor.dispose;
        floor.group.visible=!compact;
        scene.add(floor.group);

        const persp=new PerspectiveCamera(30,1,0.01,1000);
        const {halfW,halfH}=orthoHalfExtents(sphere.radius,1,1.08);
        const ortho=new OrthographicCamera(-halfW,halfW,halfH,-halfH,0.01,1000);
        let activeCam:PerspectiveCamera|OrthographicCamera=projection==="orthographic"?ortho:persp;
        let baseRadius=orbitDistanceForSphere(sphere.radius,focalToVerticalFov(lens),1,1.08);
        const initialRange=linearDepthRange(baseRadius,sphere.radius);
        const depth=createDepthMaterial(initialRange.near,initialRange.far);
        depth.toneMapped=false;

        lensSet.current=(mm,proj,z)=>{
          persp.fov=focalToVerticalFov(mm);persp.updateProjectionMatrix();
          baseRadius=orbitDistanceForSphere(sphere.radius,persp.fov,1,1.08);
          activeCam=proj==="orthographic"?ortho:persp;
          ortho.zoom=z;ortho.updateProjectionMatrix();
        };

        let activeEnvIntensity=initP.env;
        rigIntensitySet.current=p=>{
          key.intensity=p.key;fill.intensity=p.fill;rim.intensity=p.rim;activeEnvIntensity=p.env;
          if(envRT&&scene.environment)scene.environmentIntensity=p.env;
        };

        tint.current=token=>{const value=getComputedStyle(element).getPropertyValue(token).trim();if(value)scene.background=new Color(value);};

        const meshes:Mesh[]=[];
        subject.traverse(node=>{
          const m=node as Mesh;
          if(m.isMesh){
            meshes.push(m);
            m.castShadow=!compact;
            m.receiveShadow=!compact;
          }
        });
        const originals=new Map<Mesh,Material|Material[]>(meshes.map(mesh=>[mesh,mesh.material]));
        const clay=new MeshStandardMaterial({color:0xb9bdc3,roughness:0.65,metalness:0.08});
        const flat=new MeshBasicMaterial({color:0xb9bdc3,toneMapped:false});
        const wire=new MeshBasicMaterial({color:0xe6e8ea,wireframe:true,toneMapped:false});
        const uvChecker=createUvCheckerMaterial();
        const normal=createWorldNormalMaterial();normal.toneMapped=false;
        const edgeFill=new MeshBasicMaterial({color:0xffffff,side:DoubleSide,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1,toneMapped:false});
        const lineMat=new LineBasicMaterial({color:0x111111,toneMapped:false});
        const edgeLines:LineSegments[]=meshes.map(mesh=>{const l=new LineSegments(new EdgesGeometry(mesh.geometry,25),lineMat);l.visible=false;mesh.add(l);return l;});
        inspection=[clay,flat,wire,uvChecker,depth,normal,edgeFill,lineMat];
        restore=()=>{for(const l of edgeLines){l.removeFromParent();l.geometry.dispose();}for(const mesh of meshes)mesh.material=originals.get(mesh)!;};

        paint.current=mode=>{
          const lit=mode==="textured"||mode==="shaded";
          for(const l of edgeLines)l.visible=mode==="edges";
          renderer!.toneMapping=lit?ACESFilmicToneMapping:NoToneMapping;
          renderer!.toneMappingExposure=1.05;
          if(envRT){
            scene.environment=lit?envRT.texture:null;
            scene.environmentIntensity=activeEnvIntensity;
          }
          floor.group.visible=!compact&&lit;
          if(mode==="depth")scene.background=new Color(0x000000);
          else if(mode==="normal")scene.background=new Color(0x8080ff);
          else if(mode==="edges")scene.background=new Color(0xffffff);
          else tint.current(backdrop);
          for(const mesh of meshes){
            mesh.material=mode==="textured"?originals.get(mesh)!:mode==="shaded"?clay:mode==="solid"?flat:mode==="wireframe"?wire:mode==="uv"?uvChecker:mode==="depth"?depth:mode==="normal"?normal:edgeFill;
          }
        };

        const panTarget=new Vector3();
        drawFrame.current=s=>{
          const effDist=baseRadius/clamp(s.zoom,MIN_ZOOM,MAX_ZOOM);
          if(activeCam===persp){
            persp.near=Math.max(0.002,effDist-sphere.radius*1.4);
            persp.far=Math.max(100,effDist+sphere.radius*4);
            persp.updateProjectionMatrix();
          }else{
            ortho.zoom=clamp(s.zoom,MIN_ZOOM,MAX_ZOOM);
            ortho.updateProjectionMatrix();
          }
          const r=linearDepthRange(effDist,sphere.radius);
          depth.uniforms.uNear.value=r.near;depth.uniforms.uFar.value=r.far;

          const camDist=activeCam===persp?effDist:baseRadius;
          const [cx,cy,cz]=orbitPosition(s.az,s.el,camDist);
          panTarget.set(s.panX*rSafe,s.panY*rSafe,0);
          // Map camera-screen pan offset into world right & up axes of current orbit orientation
          activeCam.position.set(cx,cy,cz);
          activeCam.lookAt(0,0,0);
          activeCam.updateMatrixWorld();
          if(s.panX!==0||s.panY!==0){
            const right=new Vector3().setFromMatrixColumn(activeCam.matrixWorld,0).multiplyScalar(s.panX*rSafe);
            const up=new Vector3().setFromMatrixColumn(activeCam.matrixWorld,1).multiplyScalar(s.panY*rSafe);
            panTarget.copy(right).add(up);
            if(panTarget.length()>rSafe*1.15)panTarget.setLength(rSafe*1.15);
            activeCam.position.set(cx+panTarget.x,cy+panTarget.y,cz+panTarget.z);
            activeCam.lookAt(panTarget);
          }

          key.position.set(...orbitPosition(s.lightAz,s.lightEl,lightDist));
          fill.position.set(...orbitPosition(wrapAzimuth(s.lightAz-120),clamp(s.lightEl*0.35-8,-20,35),lightDist));
          rim.position.set(...orbitPosition(wrapAzimuth(s.lightAz+155),clamp(28-s.lightEl*0.25,12,55),lightDist));
          renderer!.render(scene,activeCam);
        };

        lensSet.current(lens,projection,currentRef.current.zoom);
        paint.current(shading);
        drawFrame.current(currentRef.current);
        readyRef.current=true;
        setStatus("ready");
      }catch{
        if(loaderRaf){cancelAnimationFrame(loaderRaf);loaderRaf=0;}
        cloudHandle?.dispose();cloudHandle=undefined;
        if(!disposed)setStatus("failed");
      }
    })();

    return()=>{
      disposed=true;
      if(loaderRaf)cancelAnimationFrame(loaderRaf);
      if(rafRef.current){cancelAnimationFrame(rafRef.current);rafRef.current=0;}
      if(wheelCommitTimer.current){clearTimeout(wheelCommitTimer.current);wheelCommitTimer.current=null;}
      cloudHandle?.dispose();
      drawFrame.current=()=>{};paint.current=()=>{};tint.current=()=>{};lensSet.current=()=>{};rigIntensitySet.current=()=>{};
      disposeFloor();
      envRT?.dispose();
      renderer?.dispose();
      restore();
      for(const material of inspection){
        const tex=(material as {map?:{dispose?:()=>void}}).map;
        tex?.dispose?.();
        material.dispose();
      }
      subject?.traverse(node=>{const mesh=node as Mesh;if(mesh.isMesh){mesh.geometry.dispose();for(const material of Array.isArray(mesh.material)?mesh.material:[mesh.material]){for(const value of Object.values(material))if(value&&typeof value=== "object"&&(value as {isTexture?:boolean}).isTexture)(value as {dispose:()=>void}).dispose();material.dispose();}}});
    };
  },[url,compact]); // eslint-disable-line react-hooks/exhaustive-deps

  // Attach native non-passive wheel zoom ONLY when !compact so Canvas cards never steal board zoom
  useEffect(()=>{
    if(compact)return;
    const stage=stageRef.current;
    if(!stage)return;
    const onWheel=(event:WheelEvent)=>{
      event.preventDefault();
      event.stopPropagation();
      const dy=event.deltaMode===1?event.deltaY*16:event.deltaMode===2?event.deltaY*400:event.deltaY;
      const nextZ=clamp(targetRef.current.zoom*Math.exp(-dy*0.0018),MIN_ZOOM,MAX_ZOOM);
      targetRef.current={...targetRef.current,zoom:nextZ};
      setZoom(nextZ);
      scheduleDraw();
      if(wheelCommitTimer.current)clearTimeout(wheelCommitTimer.current);
      wheelCommitTimer.current=setTimeout(()=>{
        onCamera?.({
          azimuth:targetRef.current.az,elevation:targetRef.current.el,
          projection,lens,zoom:nextZ,
          lightAzimuth:targetRef.current.lightAz,lightElevation:targetRef.current.lightEl,lightPreset,
        });
      },150);
    };
    stage.addEventListener("wheel",onWheel,{passive:false});
    return()=>{
      stage.removeEventListener("wheel",onWheel);
      if(wheelCommitTimer.current){clearTimeout(wheelCommitTimer.current);wheelCommitTimer.current=null;}
    };
  },[compact,status,projection,lens,lightPreset]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(()=>{
    if(status==="ready"){
      lensSet.current(lens,projection,targetRef.current.zoom);
      paint.current(shading);
      drawFrame.current(currentRef.current);
      scheduleDraw();
    }
  },[shading,backdrop,lens,projection,status]); // eslint-disable-line react-hooks/exhaustive-deps

  function commitCamera(partial?:Partial<OrbitCameraState>){
    onCamera?.({
      azimuth:targetRef.current.az,elevation:targetRef.current.el,
      projection,lens,zoom:targetRef.current.zoom,
      lightAzimuth:targetRef.current.lightAz,lightElevation:targetRef.current.lightEl,lightPreset,
      ...partial,
    });
  }

  function pickView(id:string){
    const next=VIEWS.find(item=>item.id===id);if(!next)return;
    setView(id);
    if(next.azimuth!==null&&next.elevation!==null){
      targetRef.current={...targetRef.current,az:next.azimuth,el:next.elevation};
      setAzimuth(next.azimuth);setElevation(next.elevation);
      scheduleDraw();
      commitCamera({azimuth:next.azimuth,elevation:next.elevation});
    }
  }

  function pickLightPreset(id:string){
    if(id==="custom"){setLightPreset("custom");return;}
    const p=resolveLightPreset(id);
    setLightPreset(p.id);setLightAz(p.az);setLightEl(p.el);
    rigIntensitySet.current(p);
    targetRef.current={...targetRef.current,lightAz:p.az,lightEl:p.el};
    scheduleDraw();
    commitCamera({lightAzimuth:p.az,lightElevation:p.el,lightPreset:p.id});
  }

  function resetAll(){
    const studio=LIGHT_PRESETS[0];
    setView("free");setAzimuth(0);setElevation(0);setZoom(DEFAULT_ZOOM);
    setLightPreset("studio");setLightAz(studio.az);setLightEl(studio.el);
    rigIntensitySet.current(studio);
    targetRef.current={az:0,el:0,zoom:DEFAULT_ZOOM,panX:0,panY:0,lightAz:studio.az,lightEl:studio.el};
    scheduleDraw();
    commitCamera({azimuth:0,elevation:0,zoom:DEFAULT_ZOOM,lightAzimuth:studio.az,lightElevation:studio.el,lightPreset:"studio"});
  }

  const lightItems=[...LIGHT_PRESETS.map(({id,label})=>({id,label})),...(lightPreset==="custom"?[{id:"custom",label:"Custom"}]:[])];

  return <div className="cf-orbit-preview" data-compact={compact||undefined} data-standalone={standalone||undefined}>
    <div ref={stageRef} className="cf-orbit-preview__stage">
    <canvas ref={canvas} role="img" aria-label="Interactive 3D orbit preview of the generated mesh" className="ds-orbit-preview"
      onContextMenu={event=>{if(!compact)event.preventDefault();}}
      onDoubleClick={()=>{if(!compact&&status==="ready")resetAll();}}
      onPointerDown={event=>{
        event.currentTarget.setPointerCapture(event.pointerId);
        const mode=!compact&&(event.button===2||event.button===1||event.altKey)?"pan":!compact&&event.shiftKey?"light":"orbit";
        drag.current={
          mode,x:event.clientX,y:event.clientY,
          az:mode==="light"?lightAz:azimuth,el:mode==="light"?lightEl:elevation,
          panX:targetRef.current.panX,panY:targetRef.current.panY,
        };
        if(mode==="orbit")setView("free");
      }}
      onPointerMove={event=>{
        const d=drag.current;if(!d)return;
        const dx=event.clientX-d.x,dy=event.clientY-d.y;
        if(d.mode==="pan"){
          const step=0.0045/Math.max(0.4,targetRef.current.zoom);
          targetRef.current={...targetRef.current,panX:clamp(d.panX-dx*step,-1.2,1.2),panY:clamp(d.panY+dy*step,-1.2,1.2)};
        }else if(d.mode==="light"){
          const nextLaz=wrapAzimuth(d.az+dx*0.45),nextLel=clamp(d.el-dy*0.35,-15,85);
          targetRef.current={...targetRef.current,lightAz:nextLaz,lightEl:nextLel};
          setLightPreset("custom");setLightAz(nextLaz);setLightEl(nextLel);
        }else{
          const nextAz=wrapAzimuth(d.az-dx*0.45),nextEl=clamp(d.el+dy*0.35,-75,80);
          targetRef.current={...targetRef.current,az:nextAz,el:nextEl};
          setAzimuth(nextAz);setElevation(nextEl);
        }
        scheduleDraw();
      }}
      onPointerUp={event=>{
        if(drag.current)commitCamera();
        drag.current=null;
        if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={()=>{drag.current=null;}}/>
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
