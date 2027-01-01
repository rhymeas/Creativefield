import type {PartMap} from "./part-map";
import type {PhotoParts} from "./part-photo";
import {applyPhotoAlpha} from "./part-photo-map";
import {onMaskPressure,releaseMaskMemory} from "./part-memory";

// One original-resolution pair of integer textures, regardless of part count.
// Draw into the consumer immediately: the WebGL drawing buffer is transient.
const vertex=`#version 300 es
void main(){
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(p*2.-1.,0.,1.);
}`;
// Same coverage rule as subjectAlpha. Neighbours use flat indices too.
const fragment=`#version 300 es
precision highp float;
precision highp int;
uniform highp usampler2D labels;
uniform highp usampler2D alpha;
uniform uint channel;
out vec4 pixel;
bool belongs(int i,ivec2 size){
  if(i<0||i>=size.x*size.y)return false;
  return texelFetch(labels,ivec2(i%size.x,i/size.x),0).r==channel;
}
void main(){
  ivec2 size=textureSize(labels,0);
  ivec2 p=ivec2(gl_FragCoord.xy);
  p.y=size.y-1-p.y;
  uint a=texelFetch(alpha,p,0).r;
  uint id=texelFetch(labels,p,0).r;
  if(channel==0u)a=255u-a;
  else if(channel!=1u&&id!=channel){
    int i=p.y*size.x+p.x;
    if(id!=0u||!(belongs(i-1,size)||belongs(i+1,size)||belongs(i-size.x,size)||belongs(i+size.x,size)))a=0u;
  }
  pixel=vec4(float(a)/255.);
}`;

function renderer(){
  const canvas=document.createElement("canvas");
  const context=canvas.getContext("webgl2",{antialias:false,depth:false,stencil:false,premultipliedAlpha:true});
  if(!context)return;
  const gl:WebGL2RenderingContext=context;
  canvas.addEventListener("webglcontextlost",event=>{
    event.preventDefault();
    if(current?.canvas===canvas){current=undefined;releaseMaskMemory();}
  });
  const program=gl.createProgram();
  if(!program)return;
  for(const [type,code] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]] as const){
    const shader=gl.createShader(type);
    if(!shader)return;
    gl.shaderSource(shader,code);
    gl.compileShader(shader);
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){gl.deleteProgram(program);return;}
  gl.useProgram(program);
  gl.disable(gl.DITHER);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
  gl.uniform1i(gl.getUniformLocation(program,"labels"),0);
  gl.uniform1i(gl.getUniformLocation(program,"alpha"),1);
  const uniform=gl.getUniformLocation(program,"channel");
  const max=gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const textures:WebGLTexture[]=[];
  let loaded:PhotoParts|undefined;
  function clear(){
    for(const texture of textures)gl.deleteTexture(texture);
    textures.length=0;
    loaded=undefined;
    canvas.width=canvas.height=1;
  }
  function draw(source:PhotoParts,channel:number){
    const {width,height}=source;
    if(width>max||height>max||gl.isContextLost())return false;
    if(loaded!==source){
      clear();
      canvas.width=width;canvas.height=height;
      if(gl.drawingBufferWidth!==width||gl.drawingBufferHeight!==height)return false;
      gl.viewport(0,0,width,height);
      for(const data of [source.labels,source.alpha]){
        const texture=gl.createTexture();
        if(!texture)return false;
        gl.activeTexture(gl.TEXTURE0+textures.length);
        textures.push(texture);
        gl.bindTexture(gl.TEXTURE_2D,texture);
        for(const filter of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])
          gl.texParameteri(gl.TEXTURE_2D,filter,gl.NEAREST);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.R8UI,width,height,0,gl.RED_INTEGER,gl.UNSIGNED_BYTE,
          new Uint8Array(data.buffer,data.byteOffset,data.byteLength));
      }
      if(gl.getError()!==gl.NO_ERROR)return false;
      loaded=source;
    }
    gl.uniform1ui(uniform,channel);
    gl.drawArrays(gl.TRIANGLES,0,3);
    return !gl.isContextLost();
  }
  return {canvas,draw,clear};
}

let current:ReturnType<typeof renderer>;
let idle:ReturnType<typeof setTimeout>|undefined,backoff=0;
function release(){clearTimeout(idle);current?.clear();}
onMaskPressure(release);

export function preparePhotoPreview(){
  if(current||Date.now()<backoff)return;
  try{current=renderer();}catch{/* Try again on demand. */}
}

export function nativePreview(map:PartMap|undefined){
  return !!map?.photo?.native&&!map.photo.opening&&typeof document!=="undefined";
}

/** White premultiplied mask. No readback, URL or encoded frame on hover.
 * Return value identifies the backend so parity tests can detect fallback. */
export function paintPhotoMask(target:HTMLCanvasElement,map:PartMap,part:number){
  const {source,channels}=map.photo!;
  const {width,height}=source;
  target.width=width;target.height=height;
  const ctx=target.getContext("2d")!;
  if(Date.now()>=backoff){
    try{
      current??=renderer();
      if(current?.draw(source,channels[part])){
        ctx.drawImage(current.canvas,0,0);
        clearTimeout(idle);idle=setTimeout(release,15_000);
        return "webgl2";
      }
    }catch{/* Resource exhaustion falls through to exact software coverage. */}
    release();
    backoff=Date.now()+5000;
  }
  const bytes=ctx.createImageData(width,height);
  bytes.data.fill(255);
  applyPhotoAlpha(map,part,width,height,bytes.data);
  ctx.putImageData(bytes,0,0);
  return "2d";
}
