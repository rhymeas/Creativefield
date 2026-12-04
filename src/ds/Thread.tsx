import {Children,type ReactNode} from "react";
import {Check,Copy} from "lucide-react";
import {ClampText,IconButton,Meta,SectionHeader,Toolbar,useCopy} from "./components";
import "./thread.css";

/* Simple mode (rule 80): a chat is a column of turns over the project's runs, with the free input under it.
   Layout only: every visible part is an existing component (SectionHeader, ClampText, Meta, Thumb, the Library's run tiles, CommandBar). */

/** Copy the words asked: a quiet icon after the facts (user direction 2026-12-04: present, but subtle). */
function CopyPrompt({text}:{text:string}){
  const [copied,copy]=useCopy();
  return <IconButton className="ds-thread-turn__copy" label={copied==="done"?"Copied":copied==="failed"?"Copy failed":"Copy prompt"} onClick={event=>copy(text,event.currentTarget.parentElement)}>
    {copied==="done"?<Check size={12}/>:<Copy size={12}/>}</IconButton>;
}

/** The Simple mode screen: the sidebar (new chat, search, projects with their chats) runs the full height along the
 *  window's left edge, like the app rail; the chat fills the rest and scrolls on its own. */
export function ThreadLayout({sidebar,children}:{sidebar:ReactNode;children:ReactNode}){
  return <div className="ds-thread-layout">
    <nav className="ds-thread-layout__side" aria-label="Projects and chats">{sidebar}</nav>
    <div className="ds-thread-layout__main">{children}</div>
  </div>;
}

/** The chat column: turns scroll, oldest first; the input stays at the bottom. With no turns yet, `empty`
 *  and the input sit together in the middle of the area, as on a new chat. */
export function ThreadView({label,children,input,empty}:{label:string;children?:ReactNode;/** The free input (`IntentDock` / `CommandBar inline`). */input:ReactNode;/** Shown above the input on a new chat: a few examples and the `Hero` question. */empty?:ReactNode}){
  const hasTurns=Children.toArray(children).length>0;
  if(!hasTurns)return <div className="ds-thread ds-thread--new"><div className="ds-thread__start">{empty}{input}</div></div>;
  return <div className="ds-thread">
    <div className="ds-thread__turns" role="log" aria-label={label}>{children}</div>
    <div className="ds-thread__input">{input}</div>
  </div>;
}

/** One turn, laid out like a short article: a title (the first words asked) with quiet facts, the pictures given,
 *  the results side by side (the Library's own run tiles, so hover, full view and every action are the same),
 *  then the whole prompt to copy and the turn's next steps. */
export function ThreadTurn({title,prompt,meta,references,actions,versions,tag,children}:{title:string;/** The words as sent: quiet under the title (three lines, then Show all), with a subtle Copy. */prompt:string;/** L3 facts: the model, how long it took. */meta?:ReactNode[];/** `Thumb mini` per picture given. */references?:ReactNode;/** The turn's next steps (Use as reference, Animate). */actions?:ReactNode;/** A stack's versions (`ThumbGrid compact` of `Thumb`s): under the result, the shown one selected. */versions?:ReactNode;/** A small coloured mark in the card's top right corner (`Badge tone="soft"`), e.g. "Iteration 2". */tag?:ReactNode;/** The results. */children:ReactNode}){
  return <section className="ds-thread-turn" aria-label={title}>
    {tag&&<span className="ds-thread-turn__tag">{tag}</span>}
    <div className="ds-thread-turn__head">
      <div className="ds-thread-turn__heading"><SectionHeader large title={title} meta={meta&&<Meta parts={meta}/>}/>
        {prompt.trim()&&<div className="ds-thread-turn__prompt"><div className="ds-thread-turn__words"><ClampText text={prompt.trim()} lines={3} title="Prompt"/></div><CopyPrompt text={prompt.trim()}/></div>}</div>
      {references&&<div className="ds-thread-turn__refs" aria-label="Pictures given">{references}</div>}
    </div>
    <div className="ds-thread-turn__result">{children}</div>
    {versions}
    {actions&&<Toolbar>{actions}</Toolbar>}
  </section>;
}
