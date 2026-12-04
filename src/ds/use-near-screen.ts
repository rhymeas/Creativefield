import {useEffect,useState,type RefObject} from "react";

/** True once the element has come within `margin` of the screen, and true from then on (rule 68): heavy media
 *  (a clip, a 3D model of 20 MB) loads only when the person scrolls near it, not on every page load. */
export function useNearScreen(ref:RefObject<Element|null>,margin="300px"){
  const [near,setNear]=useState(typeof IntersectionObserver==="undefined");
  useEffect(()=>{
    const element=ref.current;
    if(near||!element||typeof IntersectionObserver==="undefined")return;
    const watcher=new IntersectionObserver(([entry])=>{if(entry.isIntersecting){setNear(true);watcher.disconnect();}},{rootMargin:margin});
    watcher.observe(element);
    return ()=>watcher.disconnect();
  },[ref,margin,near]);
  return near;
}
