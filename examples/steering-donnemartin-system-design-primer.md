---
source_repo: donnemartin/system-design-primer
generated_at: 2026-06-06T21:13:09.001Z
model: claude-sonnet-4-6
sample_size: 66
prs_covered: 13
distinct_authors: 23
---

# Code Review Steering Doc

## Platform Reviewer

- Reject IDE/editor artifact directories (e.g., `.vs/`, `.idea/`) from PRs; require contributors to add them to `.gitignore` before merging.
- Enforce consistent use of Japanese sentence-ending punctuation: use `。` not `.` throughout translated Japanese Markdown.
- Keep internal Markdown cross-references pointing to actual translated anchor targets rather than leaving untranslated English anchors in a translated file.
- Apply consistent document-internal terminology: if a word like "repo" or "Repositorium" is used in one place, use the same form everywhere in the document.
- Remove dead or placeholder links; if a canonical replacement URL exists, supply it rather than deleting the entry entirely.
- Translate technical proper nouns consistently: either translate all parts of a compound term or keep the whole term in the source language — never translate only part of a technology name (e.g., do not write `لا SQL` for "NoSQL").

> `.vs` directory should not be committed. Please add this to your `.gitignore` and revert those
> — [PR #638](https://github.com/donnemartin/system-design-primer/pull/638)

> there's no need to translate no in this manner as the terminology is used to refer to a technology so translating `no` and ignoring `sql` wouldn't make sense. A suggestion is to either translate all or keep it as it's
> — [PR #638](https://github.com/donnemartin/system-design-primer/pull/638)

---

## Domain Reviewer

- Preserve technical SWE role names accurately: "architect" in a software context does not mean a building/civil engineer; use descriptive phrasing (e.g., "more experienced engineers") when no idiomatic target-language equivalent exists.
- Maintain formatting parity with the English source: section headers, table-of-contents entries, bold/italic emphasis, and list structure must all match across language versions.
- Keep all trade-off callouts present in translated content; the document's core philosophy is "everything is a trade-off," and that framing must survive translation.
- Translate section headings and ToC entries completely — partial translation (some headings translated, others left in English) is not acceptable.
- When proposing additions to the English source (e.g., new technology entries), include the trade-offs explicitly, mirroring the format of adjacent entries.

> `المهندسون المعماريون` doesn't mean Architects in SWE terminology rather it refers to architectural engineers. في العربية يمكن الأستعاظة عن ذلك بأستخدام الأكثر خبرة لأن المصطح غير موجود
> — [PR #638](https://github.com/donnemartin/system-design-primer/pull/638)

> Hi @sudipbhandari126, what's the main downside/trade off? Note the other alternatives call out trade offs.
> — [PR #408](https://github.com/donnemartin/system-design-primer/pull/408)

---

## Educator / Onboarder

- Prefer natural, idiomatic phrasing over literal word-for-word translation; flag awkward constructions even if technically correct (e.g., "Netzwerk zur Bereitstellung von Inhalten" vs. the word-for-word "Kontent distributions Netzwerk").
- Maintain uniform formality register throughout a translated document — mixing `du`/`lerne` and `Sie`/`Lernen Sie` in the same document breaks reader trust.
- When suggesting an alternative translation, supply the full replacement text inline so the contributor can adopt it without guessing at intent.
- Flag missing sentence-final punctuation as a concrete, fixable issue rather than a vague style note.
- Cross-reference related comments within the same PR to help contributors spot systematic issues rather than one-off typos.

> _Wenn es Siezen sein soll, dann einheitlich:_ Lernen Sie ...
> — [PR #831](https://github.com/donnemartin/system-design-primer/pull/831)

> Nicht wirklich übersetzt, sondern nur Wort für Wort. Würde `Netzwerk zur Bereitstellung von Inhalten` oder so wählen. Vielleicht gibt es noch eine kürzere Fassung.
> — [PR #577](https://github.com/donnemartin/system-design-primer/pull/577)