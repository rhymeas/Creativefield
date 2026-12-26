// Where a model's maker does not license it (native-workflows/model-terms.json): said before its download, per file, never per tool.
import MODEL_TERMS from "../../native-workflows/model-terms.json";

export type ModelTerms = {id: string; owner: string; model: string; url: string; notFor: string[]};

/** The terms that come with these files, each licence once. */
export function termsOf(names: Iterable<string>): ModelTerms[] {
  const wanted = new Set([...names].map(name => name.replace(/^.*[\\/]/, "")));
  return MODEL_TERMS.terms.filter(entry => entry.files.some(file => wanted.has(file))).map(({files: _files, ...terms}) => terms);
}

const listed = (places: string[]) => places.length > 1 ? `${places.slice(0, -1).join(", ")} or ${places.at(-1)}` : places[0];
/** One sentence per maker: "MiniMax does not license these models for use in the EU, the UK, South Korea or the USA." */
export function termsLines(terms: readonly ModelTerms[]): string[] {
  return [...new Set(terms.map(entry => `${entry.owner} does not license these models for use in ${listed(entry.notFor)}.`))];
}
