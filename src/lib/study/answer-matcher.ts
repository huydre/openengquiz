import { cardDefinition, type StudyAttempt, type StudyCard } from "./study-types";

export function normalizeAnswer(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    // Curly and straight apostrophes are the same letter to a learner.
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    // "a/b", "a / b" and "a /b" are the same list of alternatives.
    .replace(/\s*\/\s*/g, " / ")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[\s.!?。！？,;:]+$/u, "")
    .trim();
}

export function matchesAnswer(answer: string, expected: string): boolean {
  return normalizeAnswer(answer) === normalizeAnswer(expected);
}

/**
 * Accepted spellings of a term: the whole term, each "/" alternative ("sceptical / skeptical"),
 * and each form without optional parentheses ("(be) sceptical", "look (sth) up").
 */
export function termVariants(term: string): string[] {
  const variants = new Set<string>([term]);
  for (const part of term.includes("/") ? term.split("/") : []) variants.add(part);
  for (const variant of [...variants]) {
    if (variant.includes("(")) {
      variants.add(variant.replace(/\([^)]*\)/g, " "));
      variants.add(variant.replace(/[()]/g, ""));
    }
  }
  return [...variants].map((variant) => variant.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** Typed term answers: any accepted spelling counts, and a hyphen may be typed as a space. */
export function matchesTerm(answer: string, term: string): boolean {
  const loose = (value: string) => normalizeAnswer(value).replace(/[-\u2010-\u2015]/g, " ").replace(/\s+/g, " ");
  const given = loose(answer);
  return Boolean(given) && termVariants(term).some((variant) => loose(variant) === given);
}

export function gradeAttempt(attempt: StudyAttempt, card: StudyCard): boolean {
  switch (attempt.question_type) {
    case "multiple_choice":
    case "game":
      return matchesAnswer(attempt.answer, cardDefinition(card));
    case "true_false": {
      if (!attempt.statement || !["true", "false"].includes(attempt.answer)) return false;
      const trueStatement = matchesAnswer(attempt.statement, cardDefinition(card));
      return (attempt.answer === "true") === trueStatement;
    }
    case "dictation_example":
      return Boolean(card.example_en && matchesAnswer(attempt.answer, card.example_en));
    case "learn_type":
    case "fill":
    case "match":
    case "dictation_term":
    case "writing":
      return matchesTerm(attempt.answer, card.term);
  }
}

export function expectedAnswer(attempt: StudyAttempt, card: StudyCard): string {
  switch (attempt.question_type) {
    case "multiple_choice":
    case "game":
      return cardDefinition(card);
    case "true_false":
      return matchesAnswer(attempt.statement ?? "", cardDefinition(card)) ? "Đúng" : "Sai";
    case "dictation_example":
      return card.example_en ?? card.term;
    default:
      return card.term;
  }
}
