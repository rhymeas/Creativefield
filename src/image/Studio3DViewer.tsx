import {forwardRef,useCallback,useEffect,useImperativeHandle,useMemo,useRef,useState,type ComponentRef} from "react";
import {Canvas,useFrame,useThree} from "@react-three/fiber";
import {ContactShadows,Environment,GizmoHelper,GizmoViewport,Grid,Lightformer,OrbitControls} from "@react-three/drei";
import {
  ACESFilmicToneMapping,Box3,DoubleSide,Group,Material,Mesh,MeshBasicMaterial,MeshStandardMaterial,
  PerspectiveCamera,ShaderMaterial,Sphere,Vector3,type Object3D,
} from "three";
import {Focus,Grid3x3,RotateCw} from "lucide-react";
import {IconButton,Meta,ModelStage,PillMenu,type ModelStageSize} from "../ds";
import {disposeSceneObject,loadGlbBytes,parseGlbScene} from "./glb-loader";
import {ModelUnavailable} from "./ModelUnavailable";
import {peekGlbSnapshot} from "./glb-snapshot";
import {createDepthMaterial,createUvCheckerMaterial,createWorldNormalMaterial,focalToVerticalFov,linearDepthRange} from "./orbit-render";
import type {OrbitCameraState,OrbitPreviewHandle} from "./OrbitPreview";
import {orbitPosition} from "./true-angles";

export type StudioShading="textured"|"clay"|"depth"|"normal"|"wireframe"|"uv";
export type StudioLightId="studio"|"rim"|"soft";

const SHADING_OPTIONS:{id:StudioShading;label:string}[]=[
  {id:"textured",label:"Textured"},
  {id:"clay",label:"Clay"},
  {id:"depth",label:"Depth"},
  {id:"normal",label:"Normals"},
  {id:"wireframe",label:"Wireframe"},
  {id:"uv",label:"UV"},
];
const CAMERA_PRESETS=[
  {id:"hero",label:"Hero 3/4",az:32,el:16},
  {id:"front",label:"Front",az:0,el:0},
  {id:"right",label:"Right",az:90,el:0},
  {id:"back",label:"Back",az:180,el:0},
  {id:"left",label:"Left",az:-90,el:0},
  {id:"top",label:"Top",az:0,el:75},
  {id:"low",label:"Low angle",az:24,el:-16},
] as const;
const LENS_OPTIONS=[24,35,50,85] as const;
const LIGHT_OPTIONS:{id:StudioLightId;label:string}[]=[
  {id:"studio",label:"Studio"},
  {id:"rim",label:"Rim"},
  {id:"soft",label:"Soft"},
];
const LIGHT_CONFIG:Record<StudioLightId,{keyPos:[number,number,number];keyIntensity:number;fillIntensity:number;envIntensity:number;rimIntensity:number}>={
  studio:{keyPos:[2.8,4.2,3.4],keyIntensity:1.5,fillIntensity:0.45,envIntensity:0.95,rimIntensity:2.2},
  rim:{keyPos:[-2.2,2.6,-3.8],keyIntensity:1.8,fillIntensity:0.2,envIntensity:0.55,rimIntensity:4.0},
  soft:{keyPos:[1.8,3.6,2.8],keyIntensity:0.95,fillIntensity:0.75,envIntensity:1.2,rimIntensity:1.3},
};

const DEFAULT_AZ=32;
const DEFAULT_EL=16;
const DEFAULT_DIST=3.8;
const TARGET_Y=0.72;
const MODEL_EXTENT=1.6;
const clamp=(v:number,min:number,max:number)=>Math.min(max,Math.max(min,v));
const deg=(rad:number)=>(rad*180)/Math.PI;

function formatTris(count:number){
  if(count>=1_000_000)return `${(count/1_000_000).toFixed(1)}M tris`;
  if(count>=1_000)return `${(count/1_000).toFixed(1)}k tris`;
  return `${count} tris`;
}

function readTokenBg(){
  if(typeof document==="undefined")return "#111214";
  const raw=getComputedStyle(document.documentElement).getPropertyValue("--surface-page").trim();
  return raw||"#111214";
}

function countAndNormalize(root:Object3D):{tris:number;centerY:number}{
  root.updateMatrixWorld(true);
  const box=new Box3().setFromObject(root);
  const sizeVec=new Vector3(),center=new Vector3();
  box.getSize(sizeVec);
  box.getCenter(center);
  const maxDim=Math.max(sizeVec.x,sizeVec.y,sizeVec.z,1e-4);
  const scale=MODEL_EXTENT/maxDim;
  root.scale.multiplyScalar(scale);
  root.position.set(-center.x*scale,-box.min.y*scale,-center.z*scale);
  root.updateMatrixWorld(true);
  const normBox=new Box3().setFromObject(root);
  const sphere=new Sphere();
  normBox.getBoundingSphere(sphere);

  let tris=0;
  root.traverse(node=>{
    const mesh=node as Mesh;
    if(!mesh.isMesh)return;
    mesh.castShadow=true;
    mesh.receiveShadow=true;
    const g=mesh.geometry;
    if(!g.attributes.normal)g.computeVertexNormals();
    tris+=g.index?Math.floor(g.index.count/3):Math.floor((g.attributes.position?.count??0)/3);
  });
  return {tris,centerY:clamp(sphere.center.y,0.3,1.2)};
}

function CameraBridge({
  captureRef,
  cameraState,
  resetSeq,
  viewTarget,
  lens,
  depthMatRef,
  gridGroupRef,
  onCameraEnd,
  targetY,
  turntable,
  onUserOrbit,
  modelReadyUrl,
  onFirstFrame,
}:{
  captureRef:{current:(()=>Promise<Blob>)|null};
  cameraState?:OrbitCameraState;
  resetSeq:number;
  viewTarget:{az:number;el:number;seq:number};
  lens:number;
  depthMatRef:{current:ShaderMaterial|null};
  gridGroupRef:{current:Group|null};
  onCameraEnd?:(next:OrbitCameraState)=>void;
  targetY:number;
  turntable:boolean;
  onUserOrbit?:()=>void;
  modelReadyUrl:string|null;
  onFirstFrame:(url:string)=>void;
}){
  const {gl,scene,camera}=useThree();
  const controls=useRef<ComponentRef<typeof OrbitControls>>(null);
  const appliedKey=useRef<string>("");
  const painted=useRef<{url:string;frames:number}>({url:"",frames:0});
  const originTarget=useMemo(()=>new Vector3(0,targetY,0),[targetY]);

  useFrame(()=>{
    if(depthMatRef.current){
      const tgt=controls.current?.target??originTarget;
      const dist=camera.position.distanceTo(tgt);
      const {near,far}=linearDepthRange(dist,0.85);
      depthMatRef.current.uniforms.uNear.value=near;
      depthMatRef.current.uniforms.uFar.value=far;
    }
    if(!modelReadyUrl)return;
    if(painted.current.url!==modelReadyUrl){painted.current={url:modelReadyUrl,frames:1};return;}
    if(painted.current.frames===1){painted.current.frames=2;onFirstFrame(modelReadyUrl);}
  });

  useEffect(()=>{
    if(camera instanceof PerspectiveCamera){
      camera.fov=focalToVerticalFov(lens);
      camera.updateProjectionMatrix();
    }
  },[camera,lens]);

  useEffect(()=>{
    captureRef.current=()=>new Promise<Blob>((resolve,reject)=>{
      const gridObj=gridGroupRef.current;
      const prevGridVisible=gridObj?gridObj.visible:true;
      if(gridObj)gridObj.visible=false;
      try{
        gl.render(scene,camera);
        gl.domElement.toBlob(blob=>{
          if(gridObj)gridObj.visible=prevGridVisible;
          if(blob)resolve(blob);else reject(new Error("Could not capture 3D view"));
        },"image/png");
      }catch(err){
        if(gridObj)gridObj.visible=prevGridVisible;
        reject(err instanceof Error?err:new Error("Could not capture 3D view"));
      }
    });
    return()=>{captureRef.current=null;};
  },[captureRef,gl,gridGroupRef,scene,camera]);

  const applyOrbit=useCallback((az:number,el:number,zoom=1)=>{
    const dist=DEFAULT_DIST/clamp(zoom,0.5,4.0);
    const [x,y,z]=orbitPosition(az,clamp(el,-75,85),dist);
    camera.position.set(x,y+targetY,z);
    if(controls.current){
      controls.current.target.set(0,targetY,0);
      controls.current.update();
    }else{
      camera.lookAt(0,targetY,0);
    }
  },[camera,targetY]);

  useEffect(()=>{
    const sig=cameraState?`${cameraState.azimuth}|${cameraState.elevation}|${cameraState.zoom??1}|${targetY}`:`default|${targetY}`;
    if(appliedKey.current===sig)return;
    appliedKey.current=sig;
    applyOrbit(cameraState?.azimuth??DEFAULT_AZ,cameraState?.elevation??DEFAULT_EL,cameraState?.zoom??1);
  },[applyOrbit,cameraState,targetY]);

  useEffect(()=>{
    if(viewTarget.seq>0)applyOrbit(viewTarget.az,viewTarget.el,1);
  },[applyOrbit,viewTarget]);

  useEffect(()=>{
    if(resetSeq>0)applyOrbit(DEFAULT_AZ,DEFAULT_EL,1);
  },[applyOrbit,resetSeq]);

  const handleEnd=()=>{
    onUserOrbit?.();
    if(!onCameraEnd||!controls.current)return;
    const tgt=controls.current.target;
    const off=new Vector3().copy(camera.position).sub(tgt);
    const dist=Math.max(0.05,off.length());
    const el=deg(Math.asin(clamp(off.y/dist,-1,1)));
    const az=deg(Math.atan2(off.x,off.z));
    onCameraEnd({azimuth:Math.round(az*10)/10,elevation:Math.round(el*10)/10,zoom:Math.round((DEFAULT_DIST/dist)*100)/100,lens});
  };

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.07}
      rotateSpeed={0.85}
      autoRotate={turntable}
      autoRotateSpeed={1.6}
      minDistance={0.7}
      maxDistance={9.5}
      target={[0,targetY,0]}
      onEnd={handleEnd}
    />
  );
}

/** Sleek full-bleed studio 3D viewer powered by @react-three/fiber & drei (replaces standalone OrbitPreview outside Canvas cards). */
export const Studio3DViewer=forwardRef<OrbitPreviewHandle,{
  url:string;
  size?:ModelStageSize;
  onStatusChange?:(status:"loading"|"ready"|"failed")=>void;
  onShadingChange?:(shading:StudioShading)=>void;
  camera?:OrbitCameraState;
  onCamera?:(camera:OrbitCameraState)=>void;
}>(function Studio3DViewer({url,size="stage",onStatusChange,onShadingChange,camera,onCamera},ref){
  const [status,setStatus]=useState<"loading"|"ready"|"failed">("loading");
  const [errorMsg,setErrorMsg]=useState(""),[attempt,setAttempt]=useState(0);
  const [sceneObj,setSceneObj]=useState<Object3D|null>(null);
  const [drawnUrl,setDrawnUrl]=useState<string>("");
  const [tris,setTris]=useState<number>(0);
  const [targetY,setTargetY]=useState<number>(TARGET_Y);
  const [shading,setShading]=useState<StudioShading>("textured");
  const [lightId,setLightId]=useState<StudioLightId>(()=>camera?.lightPreset==="rim"?"rim":camera?.lightPreset==="soft"?"soft":"studio");
  const [lens,setLens]=useState<number>(()=>camera?.lens&&LENS_OPTIONS.includes(camera.lens as (typeof LENS_OPTIONS)[number])?camera.lens:50);
  const [viewPreset,setViewPreset]=useState<string>(camera?"free":"hero");
  const [viewTarget,setViewTarget]=useState<{az:number;el:number;seq:number}>({az:DEFAULT_AZ,el:DEFAULT_EL,seq:0});
  const [turntable,setTurntable]=useState(false);
  const [showGrid,setShowGrid]=useState(size!=="card");
  const [resetSeq,setResetSeq]=useState(0);
  const originals=useRef(new Map<Mesh,Material|Material[]>());
  const altMats=useRef<Record<string,Material>>({});
  const depthMatRef=useRef<ShaderMaterial|null>(null);
  const gridGroupRef=useRef<Group|null>(null);
  const captureFn=useRef<(()=>Promise<Blob>)|null>(null);
  const bgColor=useMemo(readTokenBg,[]);

  useImperativeHandle(ref,()=>({
    capturePng:()=>captureFn.current?captureFn.current():Promise.reject(new Error("3D viewer is not ready yet")),
  }),[]);

  const pickShading=(next:StudioShading)=>{
    setShading(next);
    onShadingChange?.(next);
  };

  useEffect(()=>{
    let live=true;
    let loaded:Object3D|undefined;
    setStatus("loading");
    setErrorMsg("");
    setSceneObj(null);
    onStatusChange?.("loading");

    void loadGlbBytes(url)
      .then(buf=>parseGlbScene(buf))
      .then(gltf=>{
        if(!live){disposeSceneObject(gltf.scene);return;}
        loaded=gltf.scene;
        const {tris:triCount,centerY}=countAndNormalize(loaded);
        originals.current.clear();
        loaded.traverse(node=>{
          const mesh=node as Mesh;
          if(mesh.isMesh)originals.current.set(mesh,mesh.material);
        });
        setTris(triCount);
        setTargetY(centerY);
        setSceneObj(loaded);
        setStatus("ready");
        onStatusChange?.("ready");
      })
      .catch(err=>{
        if(!live)return;
        setStatus("failed");
        setErrorMsg(err instanceof Error&&err.message?err.message:"Could not open this 3D model");
        onStatusChange?.("failed");
      });

    return()=>{
      live=false;
      for(const [mesh,orig] of originals.current)mesh.material=orig;
      originals.current.clear();
      disposeSceneObject(loaded);
    };
  },[attempt,url,onStatusChange]);

  useEffect(()=>{
    return()=>{
      disposeSceneObject(undefined,Object.values(altMats.current));
      altMats.current={};
    };
  },[]);

  useEffect(()=>{
    if(!sceneObj){depthMatRef.current=null;return;}
    const matOf=(kind:StudioShading)=>{
      if(altMats.current[kind])return altMats.current[kind];
      let created:Material;
      if(kind==="clay")created=new MeshStandardMaterial({color:"#d8dbe2",roughness:0.58,metalness:0.04,side:DoubleSide});
      else if(kind==="depth"){created=createDepthMaterial(1.4,4.6);created.toneMapped=false;}
      else if(kind==="wireframe")created=new MeshBasicMaterial({color:"#d4e3f7",wireframe:true,toneMapped:false});
      else if(kind==="normal")created=createWorldNormalMaterial();
      else created=createUvCheckerMaterial();
      altMats.current[kind]=created;
      return created;
    };
    const nextDepth=shading==="depth"?(matOf("depth") as ShaderMaterial):null;
    depthMatRef.current=nextDepth;
    sceneObj.traverse(node=>{
      const mesh=node as Mesh;
      if(!mesh.isMesh)return;
      if(shading==="textured"){
        const orig=originals.current.get(mesh);
        if(orig)mesh.material=orig;
      }else{
        mesh.material=matOf(shading);
      }
    });
  },[sceneObj,shading]);

  const light=LIGHT_CONFIG[lightId];
  const isPainted=status==="ready"&&drawnUrl===url;
  const poster=peekGlbSnapshot(url);
  const stageBg=shading==="depth"?"#000000":shading==="normal"?"#8080ff":bgColor;
  const showShadows=shading==="textured"||shading==="clay";
  const emitCamera=useCallback((next:OrbitCameraState)=>{
    onCamera?.({...next,lens,lightPreset:lightId});
  },[lens,lightId,onCamera]);
  const cameraMenuItems=[
    ...(viewPreset==="free"?[{id:"free",label:"Free camera"}]:[]),
    ...CAMERA_PRESETS.map(({id,label})=>({id,label})),
  ];

  return (
    <ModelStage
      size={size}
      poster={poster}
      loading={!isPainted&&status!=="failed"}
      error={status==="failed"?<ModelUnavailable url={url} details={errorMsg} onRetry={()=>setAttempt(n=>n+1)}/>:undefined}
      topLeft={isPainted&&tris>0?<Meta>{formatTris(tris)}</Meta>:undefined}
      dock={isPainted?(
        <>
          <PillMenu
            name="Shading"
            label={SHADING_OPTIONS.find(o=>o.id===shading)?.label??"Textured"}
            value={shading}
            items={SHADING_OPTIONS}
            onPick={v=>pickShading(v as StudioShading)}
          />
          {size!=="card"&&(
            <>
              <PillMenu
                name="Camera"
                label={cameraMenuItems.find(o=>o.id===viewPreset)?.label??"Hero 3/4"}
                value={viewPreset}
                items={cameraMenuItems}
                onPick={id=>{
                  const preset=CAMERA_PRESETS.find(p=>p.id===id);
                  if(!preset)return;
                  setViewPreset(preset.id);
                  setViewTarget(prev=>({az:preset.az,el:preset.el,seq:prev.seq+1}));
                }}
              />
              <PillMenu
                name="Lens"
                label={`${lens} mm`}
                value={String(lens)}
                items={LENS_OPTIONS.map(mm=>({id:String(mm),label:`${mm} mm`}))}
                onPick={v=>setLens(Number(v))}
              />
              <PillMenu
                name="Lighting"
                label={LIGHT_OPTIONS.find(o=>o.id===lightId)?.label??"Studio"}
                value={lightId}
                items={LIGHT_OPTIONS}
                onPick={v=>setLightId(v as StudioLightId)}
              />
              <IconButton label={turntable?"Stop turntable":"Spin turntable"} aria-pressed={turntable} onClick={()=>setTurntable(t=>!t)}>
                <RotateCw size={14}/>
              </IconButton>
              <IconButton label={showGrid?"Hide floor grid":"Show floor grid"} aria-pressed={showGrid} onClick={()=>setShowGrid(g=>!g)}>
                <Grid3x3 size={14}/>
              </IconButton>
              <IconButton label="Reset view" onClick={()=>{setViewPreset("hero");setLens(50);setResetSeq(s=>s+1);}}>
                <Focus size={14}/>
              </IconButton>
            </>
          )}
        </>
      ):undefined}
    >
      <Canvas
        dpr={[1,2]}
        gl={{antialias:true,alpha:true,preserveDrawingBuffer:true,toneMapping:ACESFilmicToneMapping,toneMappingExposure:1.06}}
        camera={{fov:focalToVerticalFov(lens),near:0.05,far:100,position:[1.5,1.25,2.5]}}
      >
        <color attach="background" args={[stageBg]}/>
        <hemisphereLight args={["#dfe6f6","#24262d",light.fillIntensity]}/>
        <directionalLight position={light.keyPos} intensity={light.keyIntensity} color="#fff7ec"/>
        <Environment resolution={128} frames={1} environmentIntensity={light.envIntensity}>
          <Lightformer form="rect" intensity={2.4} color="#ffffff" position={[0,5,1]} rotation={[Math.PI/2,0,0]} scale={[7,4,1]}/>
          <Lightformer form="rect" intensity={1.8} color="#fff2e2" position={[4,2.5,3]} rotation={[0,-Math.PI/3,0]} scale={[4,4,1]}/>
          <Lightformer form="rect" intensity={1.4} color="#cfe2ff" position={[-4,2,2]} rotation={[0,Math.PI/3,0]} scale={[4,4,1]}/>
          <Lightformer form="ring" intensity={light.rimIntensity} color="#ffffff" position={[0,2,-4.5]} scale={[5,5,1]}/>
        </Environment>
        {sceneObj&&<primitive object={sceneObj}/>}
        {sceneObj&&showShadows&&<ContactShadows key={url} position={[0,0.001,0]} opacity={0.55} scale={4.8} blur={2.4} far={3.2} resolution={256} frames={1}/>}
        {showGrid&&(
          <group ref={gridGroupRef}>
            <Grid
              position={[0,-0.002,0]}
              args={[12,12]}
              cellSize={0.4}
              cellThickness={0.55}
              sectionSize={2}
              sectionThickness={0.9}
              fadeDistance={9}
              fadeStrength={2.0}
              infiniteGrid
              cellColor="#2c313c"
              sectionColor="#454d5e"
            />
          </group>
        )}
        <CameraBridge
          captureRef={captureFn}
          cameraState={camera}
          resetSeq={resetSeq}
          viewTarget={viewTarget}
          lens={lens}
          depthMatRef={depthMatRef}
          gridGroupRef={gridGroupRef}
          onCameraEnd={onCamera?emitCamera:undefined}
          targetY={targetY}
          turntable={turntable}
          onUserOrbit={()=>setViewPreset("free")}
          modelReadyUrl={status==="ready"&&sceneObj?url:null}
          onFirstFrame={setDrawnUrl}
        />
        {size!=="card"&&(
          <GizmoHelper alignment="bottom-right" margin={[48,48]}>
            <GizmoViewport axisColors={["#e05d5d","#4bb87c","#2fa8ff"]} labelColor="#f4f6fa"/>
          </GizmoHelper>
        )}
      </Canvas>
    </ModelStage>
  );
});
