import type { Catalog } from "../../lib/catalog/load.ts";
import type { Deck } from "../../lib/deck/types.ts";
import { deckProblemText } from "../../lib/deck/problem-text.ts";
import { validateDeck } from "../../lib/deck/validate.ts";
import { banlistSourceLabel, strings } from "../../lib/i18n/strings.zh-CN.ts";

/** 卡组合法性校验面板：列出全部问题与禁限表来源，编辑器与只读查看页共用 */
export function DeckValidationPanel({ deck, catalog }: { deck: Deck; catalog: Catalog }) {
  const result = validateDeck(deck, catalog);
  return (
    <section aria-label={strings.validation.title} className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink">{strings.validation.title}</h2>
        {result.problems.length === 0 ? (
          <p role="status" className="text-sm font-medium text-accent">
            {strings.validation.valid}
          </p>
        ) : (
          <span className="text-sm text-muted">{strings.common.problemsCount(result.problems.length)}</span>
        )}
      </div>
      {result.problems.length > 0 ? (
        <ul role="list" className="mt-3 flex flex-col gap-1.5 text-sm text-red-600">
          {result.problems.map((problem, index) => (
            <li key={`${problem.type}-${"id" in problem ? problem.id : index}`}>{deckProblemText(problem)}</li>
          ))}
        </ul>
      ) : null}
      <p className="mt-3 text-xs text-muted">
        {strings.validation.banlistSource}：
        {strings.footer.banlistLabel(banlistSourceLabel(result.banlist.source), result.banlist.date)}
      </p>
    </section>
  );
}
