/** A QR code for a link (rule 81, Upload from phone): dark modules on a light tile with a quiet border, the contrast a
 *  phone camera needs; drawn as one SVG path. Encoding by uqr (unjs, MIT). */
import {useMemo} from "react";
import {encode} from "uqr";

export function QrCode({value,label,size=192}:{value:string;label:string;size?:number}){
  const {d,n}=useMemo(()=>{
    const qr=encode(value,{ecc:"M",border:2});let path="";
    qr.data.forEach((row,y)=>row.forEach((dark,x)=>{if(dark)path+=`M${x} ${y}h1v1h-1z`;}));
    return {d:path,n:qr.size};
  },[value]);
  return <svg className="ds-qr" role="img" aria-label={label} viewBox={`0 0 ${n} ${n}`} width={size} height={size} shapeRendering="crispEdges"><path d={d}/></svg>;
}
