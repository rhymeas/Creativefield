import {AmbientLight,Box3,Color,DirectionalLight,DoubleSide,Mesh,MeshStandardMaterial,PerspectiveCamera,Scene,Sphere,Vector3,WebGLRenderer,type Object3D} from "three";
import {GLTFLoader} from "three/examples/jsm/loaders/GLTFLoader.js";
import {orbitPosition} from "./true-angles";

export type OrbitView={id:string;azimuth:number;elevation:number};
export type OrbitRender={id:string;blob:Blob;url:string};

/** The GLB on a neutral studio stage: centred, framed by its bounding sphere, plain light grey background.
 *  `clay`: ignore the model's own texture and render even clay (best for repainting against a picture: a broken texture
 *  would otherwise be painted in). One stage serves the stills (renderOrbitViews) and the turnaround clip (renderOrbitClip),
 *  so a view and the clip's frame at that angle frame the model identically. */
async function orbitStage(glbUrl:string,width:number,height:number,clay:boolean){
  const gltf=await new GLTFLoader().loadAsync(glbUrl);
  const subject:Object3D=gltf.scene;
  // A textured mesh (TRELLIS.2) keeps its own materials; an untextured one gets an even clay so the shape reads clearly.
  let textured=false;
  /* Generated meshes often have flipped or missing normals: both sides and fresh normals keep the clay surface whole. */
  if(clay)subject.traverse(node=>{const mesh=node as Mesh;if(!mesh.isMesh)return;mesh.geometry.computeVertexNormals();mesh.material=new MeshStandardMaterial({color:0xb8b8b8,roughness:0.85,metalness:0,side:DoubleSide});});
  subject.traverse(node=>{const material=(node as Mesh).material as MeshStandardMaterial|undefined;if((node as Mesh).isMesh&&material?.map)textured=true;});
  if(!textured)subject.traverse(node=>{if((node as Mesh).isMesh)(node as Mesh).material=new MeshStandardMaterial({color:0xb8b8b8,roughness:0.85,metalness:0});});
  const box=new Box3().setFromObject(subject),center=box.getCenter(new Vector3()),sphere=box.getBoundingSphere(new Sphere());
  subject.position.sub(center);
  const scene=new Scene();scene.background=new Color(0xe9e9e9);scene.add(subject);
  scene.add(new AmbientLight(0xffffff,0.55));
  const key=new DirectionalLight(0xffffff,1.6);key.position.set(2,3,4);scene.add(key);
  const fill=new DirectionalLight(0xffffff,0.5);fill.position.set(-3,1,-2);scene.add(fill);
  const camera=new PerspectiveCamera(30,width/height,0.01,1000);
  /* Fit the sphere into the narrower side of the frame. */
  const vertical=camera.fov*Math.PI/180,horizontal=2*Math.atan(Math.tan(vertical/2)*camera.aspect);
  const radius=sphere.radius/Math.sin(Math.min(vertical,horizontal)/2)*1.08;
  const canvas=document.createElement("canvas");
  const renderer=new WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(width,height,false);
  return {
    canvas,
    shoot(azimuth:number,elevation:number){camera.position.set(...orbitPosition(azimuth,elevation,radius));camera.lookAt(0,0,0);renderer.render(scene,camera);},
    dispose(){renderer.dispose();subject.traverse(node=>{const mesh=node as Mesh;if(mesh.isMesh){mesh.geometry.dispose();const material=mesh.material as MeshStandardMaterial;material.map?.dispose();material.dispose();}});},
  };
}

/** Renders the GLB from each view as a square PNG. */
export async function renderOrbitViews(glbUrl:string,views:readonly OrbitView[],size=768,clay=false):Promise<OrbitRender[]>{
  const stage=await orbitStage(glbUrl,size,size,clay);
  const out:OrbitRender[]=[];
  try{
    for(const view of views){
      stage.shoot(view.azimuth,view.elevation);
      const blob=await new Promise<Blob>((resolve,reject)=>stage.canvas.toBlob(b=>b?resolve(b):reject(new Error("A view could not be encoded.")),"image/png"));
      out.push({id:view.id,blob,url:URL.createObjectURL(blob)});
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
