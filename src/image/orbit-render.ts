import {
  AmbientLight,
  Box3,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  LineBasicMaterial,
  LineSegments,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NearestFilter,
  OrthographicCamera,
  PerspectiveCamera,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  Sphere,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from "three";
import {GLTFLoader} from "three/examples/jsm/loaders/GLTFLoader.js";
import {orbitPosition} from "./true-angles";

export type OrbitView={id:string;azimuth:number;elevation:number};
export type OrbitRender={id:string;blob:Blob;url:string};
export type OrbitPass="rgb"|"clay"|"depth"|"normal"|"edges";
export type OrbitProjection="perspective"|"orthographic";
export type OrbitCameraOptions={projection?:OrbitProjection;lensMm?:number;creaseAngleDeg?:number};
export type OrbitPassRender={pass:OrbitPass;blob:Blob;url:string};

/** Four locked orthographic sheet elevations + iso angle for industrial & character design sheets. */
export const ORTHO_SHEET_VIEWS:readonly OrbitView[]=[
  {id:"front",azimuth:0,elevation:0},
  {id:"right",azimuth:90,elevation:0},
  {id:"back",azimuth:180,elevation:0},
  {id:"left",azimuth:-90,elevation:0},
];

/** Vertical FOV (degrees) for a full-frame 24 mm sensor height and `mm` focal length. */
export function focalToVerticalFov(mm:number,sensorHeightMm=24):number{
  const safeMm=Math.max(8,Math.min(400,mm));
  return 2*Math.atan((sensorHeightMm/2)/safeMm)*(180/Math.PI);
}

/** Perspective camera distance fitting a bounding sphere of `radius` inside the narrower viewport axis. */
export function orbitDistanceForSphere(radius:number,fovDeg:number,aspect:number,margin=1.08):number{
  const vertical=(fovDeg*Math.PI)/180;
  const horizontal=2*Math.atan(Math.tan(vertical/2)*Math.max(0.1,aspect));
  const halfAngle=Math.max(0.05,Math.min(vertical,horizontal)/2);
  return (Math.max(1e-4,radius)/Math.sin(halfAngle))*margin;
}

/** Orthographic camera half-extents framing `radius` tightly with `margin`. */
export function orthoHalfExtents(radius:number,aspect:number,margin=1.08):{halfW:number;halfH:number}{
  const r=Math.max(1e-4,radius)*margin;
  const safeAspect=Math.max(0.1,aspect);
  return safeAspect>=1?{halfW:r*safeAspect,halfH:r}:{halfW:r,halfH:r/safeAspect};
}

/** Linear view-space depth normalization range covering a centered sphere of `radius` from `distance`. */
export function linearDepthRange(distance:number,radius:number):{near:number;far:number}{
  const r=Math.max(1e-4,radius);
  return {near:Math.max(0.01,distance-r*1.1),far:Math.max(0.05,distance+r*1.1)};
}

export const DEPTH_VERTEX_SHADER=`
varying float vViewZ;
void main() {
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vViewZ = -mvPos.z;
  gl_Position = projectionMatrix * mvPos;
}`;

export const DEPTH_FRAGMENT_SHADER=`
uniform float uNear;
uniform float uFar;
varying float vViewZ;
void main() {
  float d = clamp(1.0 - (vViewZ - uNear) / max(0.0001, uFar - uNear), 0.0, 1.0);
  gl_FragColor = vec4(vec3(d), 1.0);
}`;

export const NORMAL_VERTEX_SHADER=`
varying vec3 vWorldNormal;
void main() {
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const NORMAL_FRAGMENT_SHADER=`
varying vec3 vWorldNormal;
void main() {
  vec3 n = normalize(vWorldNormal) * 0.5 + 0.5;
  gl_FragColor = vec4(n, 1.0);
}`;

export function createDepthMaterial(near:number,far:number):ShaderMaterial{
  return new ShaderMaterial({
    uniforms:{uNear:{value:near},uFar:{value:far}},
    vertexShader:DEPTH_VERTEX_SHADER,
    fragmentShader:DEPTH_FRAGMENT_SHADER,
    side:DoubleSide,
  });
}

export function createWorldNormalMaterial():ShaderMaterial{
  return new ShaderMaterial({
    vertexShader:NORMAL_VERTEX_SHADER,
    fragmentShader:NORMAL_FRAGMENT_SHADER,
    side:DoubleSide,
  });
}

/** The GLB on a neutral studio stage: centred, framed by its bounding sphere, supporting Perspective/Ortho and multi-pass WebGL buffers. */
async function orbitStage(glbUrl:string,width:number,height:number,clay:boolean,options:OrbitCameraOptions={}){
  const gltf=await new GLTFLoader().loadAsync(glbUrl);
  const subject:Object3D=gltf.scene;
  const meshes:Mesh[]=[];
  subject.traverse(node=>{
    const mesh=node as Mesh;
    if(!mesh.isMesh)return;
    meshes.push(mesh);
    if(clay||!mesh.geometry.attributes.normal)mesh.geometry.computeVertexNormals();
  });

  let textured=false;
  subject.traverse(node=>{const material=(node as Mesh).material as MeshStandardMaterial|undefined;if((node as Mesh).isMesh&&material?.map)textured=true;});
  const clayMat=new MeshStandardMaterial({color:0xb8b8b8,roughness:0.85,metalness:0,side:DoubleSide});
  if(clay||!textured)for(const mesh of meshes)mesh.material=clayMat;

  const originals=new Map<Mesh,Material|Material[]>(meshes.map(m=>[m,m.material]));
  const box=new Box3().setFromObject(subject),center=box.getCenter(new Vector3()),sphere=box.getBoundingSphere(new Sphere());
  subject.position.sub(center);

  const scene=new Scene();
  const baseBg=new Color(0xe9e9e9);
  scene.background=baseBg;
  scene.add(subject);
  scene.add(new AmbientLight(0xffffff,0.55));
  const key=new DirectionalLight(0xffffff,1.6);key.position.set(2,3,4);scene.add(key);
  const fill=new DirectionalLight(0xffffff,0.5);fill.position.set(-3,1,-2);scene.add(fill);

  const aspect=width/Math.max(1,height);
  const fovDeg=options.lensMm?focalToVerticalFov(options.lensMm):30;
  const radius=orbitDistanceForSphere(sphere.radius,fovDeg,aspect,1.08);
  const {near,far}=linearDepthRange(radius,sphere.radius);

  const projection=options.projection??"perspective";
  const perspCam=new PerspectiveCamera(fovDeg,aspect,0.01,Math.max(1000,radius*4));
  const {halfW,halfH}=orthoHalfExtents(sphere.radius,aspect,1.08);
  const orthoCam=new OrthographicCamera(-halfW,halfW,halfH,-halfH,0.01,Math.max(1000,radius*4));
  const camera=projection==="orthographic"?orthoCam:perspCam;

  const depthMat=createDepthMaterial(near,far);
  const normalMat=createWorldNormalMaterial();
  const edgeOccludeMat=new MeshBasicMaterial({color:0xffffff,side:DoubleSide,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1});
  const lineMat=new LineBasicMaterial({color:0x111111});
  const creaseDeg=options.creaseAngleDeg??25;
  const edgeLines:LineSegments[]=[];
  for(const mesh of meshes){
    const lines=new LineSegments(new EdgesGeometry(mesh.geometry,creaseDeg),lineMat);
    lines.visible=false;
    mesh.add(lines);
    edgeLines.push(lines);
  }

  const setPass=(pass:OrbitPass)=>{
    for(const l of edgeLines)l.visible=pass==="edges";
    if(pass==="depth"){
      scene.background=new Color(0x000000);
      for(const mesh of meshes)mesh.material=depthMat;
    }else if(pass==="normal"){
      scene.background=new Color(0x8080ff);
      for(const mesh of meshes)mesh.material=normalMat;
    }else if(pass==="edges"){
      scene.background=new Color(0xffffff);
      for(const mesh of meshes)mesh.material=edgeOccludeMat;
    }else if(pass==="clay"){
      scene.background=baseBg;
      for(const mesh of meshes)mesh.material=clayMat;
    }else{
      scene.background=baseBg;
      for(const mesh of meshes)mesh.material=originals.get(mesh)!;
    }
  };

  const canvas=document.createElement("canvas");
  const renderer=new WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(width,height,false);

  return {
    canvas,
    setPass,
    shoot(azimuth:number,elevation:number){
      camera.position.set(...orbitPosition(azimuth,elevation,radius));
      camera.lookAt(0,0,0);
      renderer.render(scene,camera);
    },
    dispose(){
      renderer.dispose();
      clayMat.dispose();
      depthMat.dispose();
      normalMat.dispose();
      edgeOccludeMat.dispose();
      lineMat.dispose();
      for(const l of edgeLines)l.geometry.dispose();
      for(const mesh of meshes){
        mesh.geometry.dispose();
        const mat=originals.get(mesh);
        for(const m of Array.isArray(mat)?mat:[mat]){
          if(!m)continue;
          const std=m as MeshStandardMaterial;
          std.map?.dispose();
          m.dispose();
        }
      }
    },
  };
}

/** Renders the GLB from each view as a square PNG. */
export async function renderOrbitViews(
  glbUrl:string,
  views:readonly OrbitView[],
  size=768,
  clay=false,
  options:OrbitCameraOptions={},
):Promise<OrbitRender[]>{
  const stage=await orbitStage(glbUrl,size,size,clay,options);
  const out:OrbitRender[]=[];
  try{
    stage.setPass(clay?"clay":"rgb");
    for(const view of views){
      stage.shoot(view.azimuth,view.elevation);
      const blob=await new Promise<Blob>((resolve,reject)=>stage.canvas.toBlob(b=>b?resolve(b):reject(new Error("A view could not be encoded.")),"image/png"));
      out.push({id:view.id,blob,url:URL.createObjectURL(blob)});
    }
  }catch(error){for(const r of out)URL.revokeObjectURL(r.url);throw error;}
  finally{stage.dispose();}
  return out;
}

/** Zero-inference multi-pass WebGL capture (Z-depth, world normals, dihedral crease edges, RGB/clay) from a single camera pose. */
export async function renderOrbitPasses(
  glbUrl:string,
  pose:{azimuth:number;elevation:number}&OrbitCameraOptions,
  passes:readonly OrbitPass[],
  size=1024,
):Promise<OrbitPassRender[]>{
  const stage=await orbitStage(glbUrl,size,size,passes.includes("clay")&&!passes.includes("rgb"),pose);
  const out:OrbitPassRender[]=[];
  try{
    for(const pass of passes){
      stage.setPass(pass);
      stage.shoot(pose.azimuth,pose.elevation);
      const blob=await new Promise<Blob>((resolve,reject)=>stage.canvas.toBlob(b=>b?resolve(b):reject(new Error("A render pass could not be encoded.")),"image/png"));
      out.push({pass,blob,url:URL.createObjectURL(blob)});
    }
  }catch(error){for(const r of out)URL.revokeObjectURL(r.url);throw error;}
  finally{stage.dispose();}
  return out;
}

/** A clay turnaround clip of the GLB along `poses` (one camera pose per frame), as JPEG data URLs for the server's
 *  blockout encoder (`uploadBlockoutClip`, the Film Studio's grey-block handoff). */
export async function renderOrbitClip(glbUrl:string,poses:readonly {azimuth:number;elevation:number}[],width:number,height:number):Promise<string[]>{
  const stage=await orbitStage(glbUrl,width,height,true);
  try{return poses.map(pose=>{stage.shoot(pose.azimuth,pose.elevation);return stage.canvas.toDataURL("image/jpeg",0.92);});}
  finally{stage.dispose();}
}

/** Procedural 512×512 checkerboard UV test material with 4×4 quadrant labels and border grid. */
export function createUvCheckerMaterial():MeshStandardMaterial{
  const size=512,cells=16,step=size/cells;
  const canvas=document.createElement("canvas");
  canvas.width=size;canvas.height=size;
  const ctx=canvas.getContext("2d");
  if(ctx){
    for(let y=0;y<cells;y++){
      for(let x=0;x<cells;x++){
        const major=Math.floor(x/4)+Math.floor(y/4)*4;
        const even=(x+y)%2===0;
        const lum=even?(major%2===0?214:198):(major%2===0?66:84);
        ctx.fillStyle=`rgb(${lum},${lum},${lum})`;
        ctx.fillRect(x*step,y*step,step,step);
      }
    }
    ctx.strokeStyle="rgba(47,168,255,0.65)";
    ctx.lineWidth=2;
    for(let g=0;g<=cells;g+=4){
      ctx.beginPath();ctx.moveTo(g*step,0);ctx.lineTo(g*step,size);ctx.stroke();
      ctx.beginPath();ctx.moveTo(0,g*step);ctx.lineTo(size,g*step);ctx.stroke();
    }
    ctx.font="bold 22px monospace";
    ctx.textAlign="center";
    ctx.textBaseline="middle";
    const rows=["A","B","C","D"];
    for(let gy=0;gy<4;gy++){
      for(let gx=0;gx<4;gx++){
        ctx.fillStyle="rgba(16,18,22,0.8)";
        ctx.fillText(`${rows[gy]}${gx+1}`,(gx*4+2)*step,(gy*4+2)*step);
      }
    }
  }
  const tex=new CanvasTexture(canvas);
  tex.wrapS=RepeatWrapping;
  tex.wrapT=RepeatWrapping;
  tex.magFilter=NearestFilter;
  tex.colorSpace=SRGBColorSpace;
  tex.needsUpdate=true;
  return new MeshStandardMaterial({map:tex,roughness:0.7,metalness:0.05});
}
