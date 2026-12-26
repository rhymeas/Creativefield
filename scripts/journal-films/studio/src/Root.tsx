import React from "react";
import {Composition, registerRoot} from "remotion";
import type {FilmProps} from "./parts";
import {FPS, FRAMES, loadFonts, type FrameName} from "./theme";

type FilmFile = Omit<FilmProps, "frame"> & {Film: React.FC<FilmProps>; frames: number};
declare const require: {context(folder: string, deep: boolean, match: RegExp): {keys(): string[]; (key: string): FilmFile}};

// Every file in films/ is one article's film; its name is the article's slug.
loadFonts();
const files = require.context("./films", false, /\.tsx$/);
registerRoot(() => <>{files.keys().flatMap(key => {
  const slug = key.slice(2, -4), {Film, frames, ...rest} = files(key), {steps, thumb, compare, sound} = rest;
  return (Object.keys(FRAMES) as FrameName[]).map(frame => <Composition key={slug + frame} id={`${slug}--${frame}`} component={Film}
    defaultProps={{frame, steps, thumb, compare, sound}} durationInFrames={frames} fps={FPS} width={FRAMES[frame].w} height={FRAMES[frame].h}/>);
})}</>);
