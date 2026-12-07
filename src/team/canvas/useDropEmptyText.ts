/* When the person stops editing a text on the board, an empty one is removed (board.ts dropEmptyText). Typing on the
   board with nothing focused can start a text through the T shortcut; clearing it again should leave nothing behind. */
import {useEffect, useRef} from "react";
import {dropEmptyText, type Board} from "./board";

export function useDropEmptyText(editing: string | null, change: (edit: (board: Board) => Board) => void) {
  const last = useRef<string | null>(null);
  useEffect(() => {
    const left = last.current;
    last.current = editing;
    if (left && left !== editing) change(board => dropEmptyText(board, left));
  }, [editing, change]);
}
