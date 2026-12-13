import {ShimmerText} from "./components";

/** Keep the same status in place across code loading and account resolution. */
export function EntryLoading() {
  return <div className="ds-entryloading" role="status"><ShimmerText>CreativeField</ShimmerText></div>;
}
