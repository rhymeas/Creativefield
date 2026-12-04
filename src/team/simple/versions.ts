/** Versions in a chat (user direction 2026-12-04): a turn that starts from a picture this chat made and makes a
 *  picture again (an edit, a colourway, a new view, an upscale) is the next version of that picture, not a piece of its
 *  own. The chat shows each family once, as a stack whose versions can be switched; Canvas lays the same family out as
 *  picture -> block -> picture (chat-to-board.ts).
 *
 *  States of a stack: one turn (shown as a plain turn) | several versions, one shown (the newest unless the person
 *  picked another). A version still running is part of its stack from the start, because its reference is known. */

export type VersionTurn={
  /** Pictures given to the turn (asset ids), in port order. */references:readonly string[];
  /** Pictures the turn made so far (asset ids). */pictures:readonly string[];
  /** The turn makes pictures (known before it finished, from its model). */makesPicture:boolean;
};
export type Stack={
  /** Indexes into the chat's turns, oldest first. */turns:number[];
  /** For each version after the first: the index (within `turns`) of the version it started from. */from:number[];
};

/** Groups a chat's turns (oldest first) into stacks; stacks come back in the order of their newest turn, as a chat
 *  shows its latest activity last. */
export function stacksOf(turns:readonly VersionTurn[]):Stack[]{
  const stacks:Stack[]=[],home=new Map<string,{stack:number;version:number}>();
  turns.forEach((turn,index)=>{
    const source=turn.makesPicture?turn.references.map(id=>home.get(id)).find(Boolean):undefined;
    let place:{stack:number;version:number};
    if(source){
      const stack=stacks[source.stack];
      stack.from[stack.turns.length]=source.version;
      stack.turns.push(index);
      place={stack:source.stack,version:stack.turns.length-1};
    }else{
      stacks.push({turns:[index],from:[-1]});
      place={stack:stacks.length-1,version:0};
    }
    for(const id of turn.pictures)home.set(id,place);
  });
  return stacks.sort((a,b)=>a.turns.at(-1)!-b.turns.at(-1)!);
}
