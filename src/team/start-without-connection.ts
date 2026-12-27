/* What works on the website with nothing connected, in the words the choice above the cards promises. Its
   own file: start-tasks.ts loads with the landing page, these only with the studio. */
import type {StartTask,StartTaskId} from "./start-tasks";

const WITHOUT_CONNECTION: Partial<Record<StartTaskId, Pick<StartTask, "label" | "text">>> = {
  "fix-picture": { label: "Edit a photo", text: "Layers and masks in FotoField, free in your browser." },
  film: { label: "Plan a film", text: "Write the shots of a short film." },
  model3d: { label: "Look at 3D", text: "Open a 3D model and turn it around." },
};
const LIBRARY_TASK: StartTask = { id: "library", group: "Change", label: "Library", text: "Your pictures, videos and files.", href: "#library", needs: "always" };

export function tasksWithoutConnection(tasks: StartTask[]): StartTask[] {
  return [...tasks.flatMap((task) => { const words = WITHOUT_CONNECTION[task.id]; return words ? [{ ...task, ...words }] : []; }), LIBRARY_TASK];
}
