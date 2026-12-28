/* The Create panel's level switch: the ladder rungs that carry a `level` name in native-workflows/video-tiers.json,
   so the panel names nothing and holds no numbers of its own. Standard is today's fresh draft (the ladder's default);
   Final is the rung that redraws that draft, as the Film Studio's final does. A rung picked in More options that has
   no level leaves both unselected. */
import {SegmentedTabs} from "../ds";
import {VIDEO_TIERS} from "../capabilities/video-tiers";

const LEVEL_TIERS=VIDEO_TIERS.filter(tier=>tier.level);
export function VideoLevel({tier,onPick}:{tier:string;onPick:(tier:string)=>void}){
  return <SegmentedTabs label="Quality level" quiet block value={tier} onChange={onPick} items={LEVEL_TIERS.map(item=>({id:item.id,label:item.level!}))}/>;
}
