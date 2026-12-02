import { describe, expect, it } from "vitest";
import { gradeAttempt, matchesAnswer, matchesTerm } from "./answer-matcher";
import { choiceOptions, falseStatement } from "./question-generator";
import type { StudyCard } from "./study-types";

const cards: StudyCard[] = [
  { id: "a", term: "apple", definition_vi: "quả táo", definition_en: null, example_en: "An apple a day." },
  { id: "b", term: "orange", definition_vi: "quả cam", definition_en: null, example_en: null },
  { id: "c", term: "pear", definition_vi: "quả lê", definition_en: null, example_en: null },
  { id: "d", term: "fruit", definition_vi: "quả táo", definition_en: null, example_en: null },
];

describe("study answers", () => {
  it("ignores case, extra whitespace and terminal punctuation", () => {
    expect(matchesAnswer("  AN   Apple ! ", "an apple")).toBe(true);
    expect(matchesAnswer("quả cam", "quả táo")).toBe(false);
  });

  it("grades a false statement from the canonical card", () => {
    expect(gradeAttempt({ card_id: "a", question_type: "true_false", answer: "false", statement: "quả cam" }, cards[0])).toBe(true);
  });
});

describe("question options", () => {
  it("has unique labels and works with fewer than four cards", () => {
    const options = choiceOptions(cards[0], cards);
    expect(new Set(options.map((option) => option.label)).size).toBe(options.length);
    expect(options.filter((option) => option.label === "quả táo")).toHaveLength(1);
    expect(choiceOptions(cards[0], cards.slice(0, 2))).toHaveLength(2);
    expect(choiceOptions(cards[0], cards.slice(0, 1))).toHaveLength(1);
    expect(falseStatement(cards[0], cards.slice(0, 1))).toBeNull();
  });
});


describe("matchesTerm", () => {
  it("accepts each slash alternative with any spacing", () => {
    for (const answer of ["sceptical/ skeptical", "sceptical/skeptical", "sceptical / skeptical", "skeptical", "Sceptical"]) {
      expect(matchesTerm(answer, "sceptical / skeptical")).toBe(true);
    }
    expect(matchesTerm("sceptic", "sceptical / skeptical")).toBe(false);
  });

  it("treats optional parentheses, hyphens and curly apostrophes leniently", () => {
    expect(matchesTerm("sceptical", "(be) sceptical")).toBe(true);
    expect(matchesTerm("be sceptical", "(be) sceptical")).toBe(true);
    expect(matchesTerm("well known", "well-known")).toBe(true);
    expect(matchesTerm("don’t mind", "don't mind")).toBe(true);
    expect(matchesTerm("", "sceptical")).toBe(false);
  });
});
