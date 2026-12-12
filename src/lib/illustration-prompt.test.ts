import { describe, expect, it } from "vitest";
import { buildIllustrationPrompt } from "@/lib/illustration-prompt";

describe("illustration prompt", () => {
  it("locks the requested meaning and forbids card furniture and text", () => {
    const prompt = buildIllustrationPrompt("compass", "direction finder");

    expect(prompt).toContain("teacher-provided meaning or translation “direction finder”");
    expect(prompt).toContain("may be written in any language");
    expect(prompt).toContain("zero words, letters, numbers");
    expect(prompt).toContain("no visible card, flashcard, poster, paper sheet");
    expect(prompt).toContain("never replace it with an unrelated animal");
    expect(prompt).toContain("do not add animal anatomy");
    expect(prompt).toContain("fixed Wordcraft house style");
    expect(prompt).toContain("cute vintage watercolor and colored-pencil");
    expect(prompt).toContain("thin, slightly irregular dark-brown or soft-charcoal pencil contours");
    expect(prompt).toContain("at most one small face on the entire object");
    expect(prompt).toContain("a side profile shows only one visible eye");
    expect(prompt).toContain("Do not make a realistic child");
    expect(prompt).not.toContain("Create a single vocabulary flashcard illustration");
  });

  it("requires an unlabelled literal subject when no translation is supplied", () => {
    const prompt = buildIllustrationPrompt("dog", "");

    expect(prompt).toContain("ordinary literal classroom meaning");
    expect(prompt).toContain("No teacher meaning or translation was provided");
    expect(prompt).toContain("identifiable without relying on written text");
    expect(prompt).toContain("occupy about 55 to 70 percent");
    expect(prompt).not.toContain("puppy");
  });
});
