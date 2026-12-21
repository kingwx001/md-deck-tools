// 校验问题 → 界面文案。放在 lib 层：组件只渲染文本，不用直接拼中文，测试也能对齐 spec 措辞。
import { strings } from "../i18n/strings.zh-CN.ts";
import type { DeckProblem } from "./validate.ts";

export function deckProblemText(problem: DeckProblem): string {
  switch (problem.type) {
    case "main-count":
      return strings.validation.mainCount(problem.count);
    case "zone-over-limit": {
      const zoneNames: Record<string, string> = {
        main: strings.deck.main,
        extra: strings.deck.extra,
        side: strings.deck.side,
      };
      return strings.validation.zoneOverLimit(zoneNames[problem.zone], problem.count, problem.limit);
    }
    case "same-card-over-limit":
      return strings.validation.sameCardOverLimit(problem.name, problem.count, problem.limit);
    case "banned":
      return strings.validation.banned(problem.name);
    case "limited-over":
      return strings.validation.limitedOver(problem.name, problem.count, problem.limit);
    case "not-in-md":
      // 未知卡号没有名字，用「未知卡号 <id>」代替
      return problem.name !== null
        ? strings.validation.notInMd(problem.name)
        : strings.catalog.unknownNotInMd(problem.id);
  }
}
