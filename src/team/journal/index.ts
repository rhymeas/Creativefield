import {FIELD_NOTES} from "./field-notes";
import {workspacePosts} from "./workspace-articles";
import {IDEOGRAM_LIGHT} from "./ideogram-light";
import {IMAGE_MODEL_BAKEOFF} from "./image-model-bakeoff";
import {OWN_ADD_ONS} from "./own-add-ons";
import {LAYERS_AND_MATERIALS} from "./layers-and-materials";
import {CANVAS_MODE} from "./canvas-mode";
import {VIEWS_FRAMES_SOUND} from "./views-frames-sound";
import {FILM_STUDIO_SIMPLE_CHAT} from "./film-studio-simple-chat";
import {CHARACTERS_GUIDE,CREATE_VIDEO_GUIDE,EFFECTS_GUIDE,FILM_STUDIO_GUIDE} from "./guides";
import {MAYA_HEIST} from "./maya-heist";
import {MINIATURE_SET} from "./miniature-set";
import {THE_LAST_CROSSING} from "./the-last-crossing";
import type {JournalPost} from "./types";

export type {JournalPost} from "./types";

/** The journal on the landing page, newest and most important first. */
export const JOURNAL: JournalPost[] = [...workspacePosts, ...FIELD_NOTES, IDEOGRAM_LIGHT, CHARACTERS_GUIDE, FILM_STUDIO_GUIDE, LAYERS_AND_MATERIALS, CREATE_VIDEO_GUIDE, OWN_ADD_ONS, VIEWS_FRAMES_SOUND, IMAGE_MODEL_BAKEOFF, CANVAS_MODE, FILM_STUDIO_SIMPLE_CHAT, MINIATURE_SET, THE_LAST_CROSSING, MAYA_HEIST, EFFECTS_GUIDE];

export const journalPost = (slug: string) => JOURNAL.find(post => post.slug === slug);
