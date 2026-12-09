import { afterEach, describe, expect, it } from "vitest";
import { fullVocabulary, recipes, registerVocabularyWords, resetVocabularyWords, vocabulary, vocabularyById } from "./content";

afterEach(() => resetVocabularyWords());

describe("account vocabulary registry", () => {
  it("removes the previous account's entries and restores bundled words without replacing shared references", () => {
    const wordsReference = vocabulary;
    const indexReference = vocabularyById;
    const original = fullVocabulary[0];
    registerVocabularyWords([{ ...original, word: "overridden" }, { ...original, id: "custom-secret", word: "private" }]);
    expect(vocabularyById[original.id].word).toBe("overridden");
    expect(vocabularyById["custom-secret"].word).toBe("private");
    resetVocabularyWords();
    expect(vocabulary).toBe(wordsReference);
    expect(vocabularyById).toBe(indexReference);
    expect(vocabulary).toEqual(fullVocabulary);
    expect(vocabularyById[original.id]).toEqual(original);
    expect(vocabularyById["custom-secret"]).toBeUndefined();
    expect(recipes.length).toBeGreaterThan(0);
  });
});
