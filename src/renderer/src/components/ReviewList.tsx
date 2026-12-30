import type { Answers, RepoInfo, ReviewList as Listing, ShownReview } from "../../../shared/types";
import { isOpen, plural, sinceLooked, stageText } from "../model/review";
import { Resizer } from "./Resizer";
import { SIDE_WIDTH } from "./Sidebar";
import { Strip } from "./Strip";

interface Props {
  repo: RepoInfo;
  list: Listing;
  heading: string;
  current: string | null;
  theme: string;
  answersOf(shown: ShownReview): Answers;
  width: number;
  onWidth(width: number): void;
  onPick(id: string): void;
  onSwitchRepo(): void;
}

export function ReviewList({ repo, list, heading, current, theme, answersOf, width, onWidth, onPick, onSwitchRepo }: Props) {
  const stacked = list.reviews.some((s) => list.reviews.some((below) => below.review.id === s.review.after));
  return (
    <aside className="sidebar rv-side">
      <Resizer className="side-resize" label="Resize the review list" width={width} limits={SIDE_WIDTH} onWidth={onWidth} />
      <div className="side-head">
        <button className="repo" data-tip={`${repo.root}\nClick to open another repository`} onClick={onSwitchRepo}>
          <span>{repo.name}</span>
          <small>{repo.branch ?? repo.head ?? "no commits"}</small>
        </button>
      </div>
      <h2>{heading}</h2>
      <nav aria-label="Reviews, newest first">
        {list.broken.map(({ id }) => (
          <button key={id} className="rv-item" aria-current={current === id} onClick={() => onPick(id)}>
            <b>{id}</b>
            <small className="rv-bad">Can't be read</small>
          </button>
        ))}
        {list.reviews.map((shown) => {
          const { review: r, files, commit } = shown;
          const answers = answersOf(shown);
          const since = sinceLooked(shown, answers);
          return (
            <button key={r.id} className="rv-item" aria-current={current === r.id} onClick={() => onPick(r.id)}>
              <b>{r.title}</b>
              <small>
                {stageText(shown, answers)}, {plural(files.length, "file")}
              </small>
              {commit && (
                <small data-tip={commit.subject}>
                  <code>{commit.short}</code> {commit.subject}
                </small>
              )}
              {since && (
                <small className="rv-new">
                  {since.fixes.length ? `${plural(since.fixes.length, "fix", "fixes")} since you looked` : "Updated since you looked"}
                </small>
              )}
              <Strip small ids={r.points.map((p) => p.id)} bends={r.points.map((p) => (isOpen(p, answers) ? 1 : 0))} theme={theme} />
            </button>
          );
        })}
      </nav>
      {stacked && <p className="rv-ground">Each review covers only what changed after the one below it.</p>}
    </aside>
  );
}
