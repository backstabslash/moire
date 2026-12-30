import { useEffect, useState } from "react";
import type { CodeRef } from "../../../shared/types";
import { highlight } from "../highlight/client";
import type { TokLines } from "../highlight/types";
import { remember } from "../model/files";
import { langFor } from "../model/lang";
import { excerpt } from "../model/review";
import { splitLines } from "../model/rows";
import { Code } from "./Code";

interface Source {
  lines: string[] | null;
  tokens: TokLines | null;
}

const sources = new Map<string, Promise<Source>>();

// Snapshots never change, so a file read once is read for good.
function read(root: string, rev: string, path: string): Promise<Source> {
  const key = `${root}\0${rev}\0${path}`;
  const have = sources.get(key);
  if (have) return have;
  const made = window.moire.reviewedFile(root, rev, path).then(async (text): Promise<Source> => {
    if (text === null) return { lines: null, tokens: null };
    const sides = await highlight(langFor(path, text), null, text);
    return { lines: splitLines(text) ?? [], tokens: sides?.[1] ?? null };
  });
  remember(sources, key, made);
  made.catch(() => sources.delete(key));
  return made;
}

interface Props {
  root: string;
  end: string;
  at: CodeRef;
  problem?: string;
  onEdit(at: CodeRef): void;
}

export function ReviewCode({ root, end, at, problem, onEdit }: Props) {
  const rev = at.commit ?? end;
  const { path, lines: wanted } = at;
  const key = `${at.repo ?? ""}:${rev}:${path}`;
  const [source, setSource] = useState<(Source & { key: string }) | null>(null);
  useEffect(() => {
    if (at.repo) return;
    let stale = false;
    const show = (found: Source) => !stale && setSource({ ...found, key });
    read(root, rev, path).then(show, () => show({ lines: null, tokens: null }));
    return () => {
      stale = true;
    };
  }, [root, rev, path, key, at.repo]);

  const shown = source?.key === key ? source : null;
  const lines = shown?.lines ?? null;
  const [from, to] = excerpt(lines?.length ?? 0, wanted);
  const row = (no: number, text: string, on: boolean) => (
    <div key={no} className={on ? "rv-ln is-on" : "rv-ln"}>
      <b>{no}</b>
      <span>
        <Code text={text} tokens={shown?.tokens?.[no - 1]} mark="w-add" />
      </span>
    </div>
  );
  const quote = !lines && (at.repo || shown) && at.code.split("\n").map((text, i) => row(wanted[0] + i, text, true));
  return (
    <div className="rv-code">
      <header>
        <span>{at.repo ? `${at.repo}: ${path}` : path}</span>
        {lines && <button onClick={() => onEdit(at)}>Open in editor</button>}
      </header>
      {(problem ?? at.repo) && <p className="rv-problem">{problem ?? "This code is in another repo, so only the quote is here."}</p>}
      <div className="rv-lines">
        {quote || (lines && lines.slice(from - 1, to).map((text, i) => row(from + i, text, from + i >= wanted[0] && from + i <= wanted[1])))}
      </div>
    </div>
  );
}
