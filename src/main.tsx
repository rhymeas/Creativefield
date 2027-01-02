import { StrictMode,lazy,Suspense,useEffect,useState } from "react";
import { createRoot } from "react-dom/client";
import {hostedSite,rememberStudio,rootViewFromHash,siteAddress} from "./team/route-state";
import {useHoverVideoPreview} from "./ds/components";
import {useHoverTags} from "./ds/hover-tag";
import {WindowControls} from "./ds/WindowControls";
import {EntryLoading} from "./ds/EntryLoading";
import {platform} from "./platform/bridge";
import {ErrorBoundary} from "./ds/error-boundary";
import {preloadPoster} from "./web-loading";
import "./ds/base.css";
import "./ds/components.css";
import "./ds/mobile.css";
import "./ds/components-states.css";
import "./ds/scale.css";
import "./ds/desktop.css";
/* Called in this order, so the styles are in the page before the screen that uses them. */
const withStudioStyles=<T,>(screen:()=>Promise<T>)=>()=>Promise.all([import("./ds/studio-styles"),screen()]).then(([,module])=>module);
const TeamApp=lazy(withStudioStyles(()=>import("./team/TeamShell")));
/* The design system showcase (#ds) is only for #ds: not part of every page's first download. */
const Showcase=lazy(withStudioStyles(()=>import("./ds/Showcase")));
const Landing=lazy(()=>import("./team/Landing"));
const NodeGraphDesign=lazy(()=>import("./team/nodes/NodeGraphDesign").then(m=>({default:m.NodeGraphDesign})));
const hosted=hostedSite();
/* Served through the phone door (server/phone-door.ts): a paired phone gets its look-only view, nothing else. */
const PhoneViewer=lazy(withStudioStyles(()=>import("./team/phone/PhoneViewer")));
const phoneView=!!document.querySelector('meta[name="creativefield-door"]');
/* #download and #workflows lead to their place on the website, before anything reads the address. */
const followSiteAddress=()=>{const address=siteAddress(location.hash,platform.kind==="desktop");if(address)history.replaceState(history.state,"",address);};
followSiteAddress();
/* Registered before any screen listens, so none of them sees a website address first. */
addEventListener("hashchange",followSiteAddress);
const initialRootView=rootViewFromHash(location.hash,hosted);
if (initialRootView === "home" && ["", "#", "#home"].includes(location.hash)) preloadPoster();
// One app: the full studio is the main entry. #ds opens the design system showcase; #home (and the plain address of the website) the landing page.
function Root() {
  useHoverVideoPreview();
  useHoverTags();
  const [view,setView]=useState(initialRootView);
  /* The landing page and the studio swap in place (the logo, Open studio); other entry views reload. */
  useEffect(()=>{
    const change=()=>{const next=rootViewFromHash(location.hash,hosted);if(next===view)return;if(next==="home"||view==="home"){setView(next);scrollTo(0,0);}else location.reload();};
    addEventListener("hashchange",change);
    return()=>removeEventListener("hashchange",change);
  },[view]);
  /* The landing page's Continue leads back to the last studio screen. */
  useEffect(()=>{
    if(view!=="app")return;
    const keep=()=>{if(rootViewFromHash(location.hash,hosted)==="app")rememberStudio(location.hash);};
    keep();
    addEventListener("hashchange",keep);
    return()=>removeEventListener("hashchange",keep);
  },[view]);
  if(phoneView)return <Suspense fallback={<EntryLoading/>}><PhoneViewer/></Suspense>;
  if(view==="showcase")return <Suspense fallback={null}><Showcase /></Suspense>;
  if(view==="home")return <Suspense fallback={<EntryLoading/>}><Landing/></Suspense>;
  if(view==="node-design")return <div style={{height:"100vh",padding:"calc(var(--space-4) / var(--ui-scale))",boxSizing:"border-box",display:"flex",flexDirection:"column"}}><Suspense fallback={<p>Opening node editor design…</p>}><NodeGraphDesign/></Suspense></div>;
  return <Suspense fallback={<EntryLoading/>}><TeamApp/></Suspense>;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary full><Root /></ErrorBoundary>
    {/* After the app, never before it: the desktop window reads its drag areas in page order, and a top bar that comes
        later covers the buttons again (they then only drag the window). */}
    <WindowControls />
  </StrictMode>,
);
