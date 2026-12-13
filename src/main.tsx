import { StrictMode,lazy,Suspense,useEffect,useState } from "react";
import { createRoot } from "react-dom/client";
import {firstVisit,rootViewFromHash} from "./team/route-state";
import {useHoverVideoPreview} from "./ds/components";
import {useHoverTags} from "./ds/hover-tag";
import {WindowControls} from "./ds/WindowControls";
import {EntryLoading} from "./ds/EntryLoading";
import {preloadPoster} from "./web-loading";
import "./ds/base.css";
import "./ds/components.css";
import "./ds/camera-orbit.css";
import "./ds/running-result.css";
import "./ds/advanced-settings.css";
import "./ds/mobile.css";
import "./ds/desktop.css";
const TeamApp=lazy(()=>import("./team/TeamShell"));
/* The design system showcase (#ds) is only for #ds: not part of every page's first download. */
const Showcase=lazy(()=>import("./ds/Showcase"));
const Landing=lazy(()=>import("./team/Landing"));
const NodeGraphDesign=lazy(()=>import("./team/nodes/NodeGraphDesign").then(m=>({default:m.NodeGraphDesign})));
const initialRootView=rootViewFromHash(location.hash,firstVisit());
if (initialRootView === "home" && ["", "#", "#home"].includes(location.hash)) preloadPoster();
// One app: the full studio is the main entry. #ds opens the design system showcase; #home (and a first visit) the landing page.
function Root() {
  useHoverVideoPreview();
  useHoverTags();
  const [view,setView]=useState(initialRootView);
  /* The landing page and the studio swap in place (the logo, Open studio); other entry views reload. */
  useEffect(()=>{
    const change=()=>{const next=rootViewFromHash(location.hash);if(next===view)return;if(next==="home"||view==="home"){setView(next);scrollTo(0,0);}else location.reload();};
    addEventListener("hashchange",change);
    return()=>removeEventListener("hashchange",change);
  },[view]);
  if(view==="showcase")return <Suspense fallback={null}><Showcase /></Suspense>;
  if(view==="home")return <Suspense fallback={<EntryLoading/>}><Landing/></Suspense>;
  if(view==="node-design")return <div style={{height:"100vh",padding:16,boxSizing:"border-box",display:"flex",flexDirection:"column"}}><Suspense fallback={<p>Opening node editor design…</p>}><NodeGraphDesign/></Suspense></div>;
  return <Suspense fallback={<EntryLoading/>}><TeamApp/></Suspense>;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <WindowControls />
    <Root />
  </StrictMode>,
);
