/* "CreativeField <version> · <commit>": which build of the website this is (scripts/build-stamp-plugin.ts). */
import BUILD from "virtual:build-stamp";
import {Meta} from "../ds";

export function BuildStamp(){
  return <Meta>{["CreativeField "+BUILD.version,BUILD.commit].filter(Boolean).join(" · ")}</Meta>;
}
