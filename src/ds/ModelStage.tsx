import type {ReactNode} from "react";
import {OrbitLoader} from "./components";
import "./model-stage.css";

export type ModelStageSize="stage"|"dialog"|"card";

/** Sleek full-bleed 3D studio stage shell with floating top chips and bottom control pill dock (rule 24). */
export function ModelStage({size="stage",topLeft,topRight,dock,poster,loading=false,error,children}:{
  size?:ModelStageSize;
  topLeft?:ReactNode;
  topRight?:ReactNode;
  dock?:ReactNode;
  poster?:string;
  loading?:boolean;
  error?:ReactNode;
  children:ReactNode;
}){
  const sizeClass=size==="stage"?"":` ds-modelstage--${size}`;
  return (
    <div className={`ds-modelstage${sizeClass}`}>
      <div className="ds-modelstage__viewport">{children}</div>
      {poster&&<img className="ds-modelstage__poster" data-ready={!loading?"true":undefined} src={poster} alt="" aria-hidden decoding="async"/>}
      {(topLeft||topRight)&&(
        <div className="ds-modelstage__top">
          <div>{topLeft?<div className="ds-modelstage__chip">{topLeft}</div>:null}</div>
          <div>{topRight?<div className="ds-modelstage__chip">{topRight}</div>:null}</div>
        </div>
      )}
      {dock&&<div className="ds-modelstage__dock">{dock}</div>}
      {error ? (
        <div className="ds-modelstage__overlay">{error}</div>
      ) : (
        <div className="ds-modelstage__overlay" data-ready={!loading?"true":undefined} aria-hidden={!loading||undefined}>
          {loading&&<OrbitLoader/>}
        </div>
      )}
    </div>
  );
}
