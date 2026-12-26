// One quiet line before a download whose maker does not license it everywhere, with the licence to read. It informs, it
// never blocks. Shared by every place that starts a download: one tool, a starter set, the video tools, a setup file.
import {LinkButton, Meta, Toolbar} from "../ds";
import {termsLines, type ModelTerms} from "../capabilities/model-terms";

export function ModelTermsLine({terms}: {terms?: readonly ModelTerms[]}) {
  if (!terms?.length) return null;
  return <Toolbar>
    <Meta>{termsLines(terms).join(" ")}</Meta>
    {terms.map(entry => <LinkButton key={entry.id} variant="ghost" href={entry.url} target="_blank" rel="noopener noreferrer">{terms.length > 1 ? `${entry.model} licence` : "Licence"}</LinkButton>)}
  </Toolbar>;
}
