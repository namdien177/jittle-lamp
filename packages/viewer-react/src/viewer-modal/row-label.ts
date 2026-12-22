// Action labels read `Click "Place order" button`. The verb repeats on every row and the target is
// what a reviewer scans for, so rows show the two differently.

export type ActionLabel = { tab: string | null; verb: string; target: string; rest: string };

const TAB_PREFIX = /^\[([^\]]+)\] /;
const VERB_AND_TARGET = /^(Click|Input|Submit|Highlight|Navigate to|Key .+? in) "([\s\S]*)"(?: (\S+))?$/;
// Actions on elements without readable text: `click #save`, `navigation https://…`.
const BARE = /^(click|input|submit|keyboard|navigation) (\S[\s\S]*)$/;

export function splitActionLabel(label: string): ActionLabel {
  const tab = TAB_PREFIX.exec(label)?.[1] ?? null;
  const text = label.replace(TAB_PREFIX, "");
  const named = VERB_AND_TARGET.exec(text);
  if (named) return { tab, verb: named[1]!, target: named[2]!, rest: named[3] ?? "" };
  const bare = BARE.exec(text);
  if (bare) return { tab, verb: `${bare[1]!.charAt(0).toUpperCase()}${bare[1]!.slice(1)}`, target: bare[2]!, rest: "" };
  // A merged group or anything else keeps its own words.
  return { tab, verb: "", target: text, rest: "" };
}
