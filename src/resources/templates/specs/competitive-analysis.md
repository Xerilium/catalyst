# Competitive Analysis

> [INSTRUCTIONS]
> Durable competitor research plus this file's own reading of it. Only write what a source supports — an unsourced claim is worse than a missing one. Never fill a gap from model knowledge; write `not yet researched`. Follow Evidence rules (bottom of file); keep that section verbatim when rendering.

Running record of how competing products work, and what that means for whether {project-name} is worth building. Vendor entries are durable research: they hold no requirements and no conclusions drawn elsewhere. Conclusions live in the document that drew them and cite back here. The analytical sections — [Should We Build This?](#should-we-build-this), [Table-Stakes Features](#table-stakes-features), [Revolutionary Differentiation](#revolutionary-differentiation), [Recommended Positioning](#recommended-positioning) — are this file's own reading of that research and are expected to move as it does.

**Last full sweep: {sweep-date}.** Competing products move fast; treat anything older than {staleness-window} as unverified.

## Should We Build This?

> [INSTRUCTIONS]
> Brutally honest assessment. Cover problem severity and market demand, the team's unique advantages, key risks and red flags, then a go/no-go recommendation with the conditions and kill criteria it rests on. Every factual claim cites a dated source from the landscape below. The recommendation is an owner decision — carry its status, never present it as settled analysis.

_Assessment as of {assessment-date} · Status: {decision-status}_

## Competitive Landscape

> [INSTRUCTIONS]
> One H3 per competitor, alphabetical, using the skeleton below. Document what each does well, where it falls short, and sourced customer sentiment. Omit any bullet you have no evidence for. If no sweep has run, list only the competitors the owner named and leave researched fields as `not yet researched`.

### {competitor-name}

_Reviewed: {review-date} · {category} · {who-it-is-for}_

**Strengths:**

- {strength-1}

**Weaknesses:**

- {weakness-1}

**Customer Sentiment:**

- Loved: {sentiment-loved}
- Hated: {sentiment-hated}

**Sources:** {sources-with-capture-date}

## Table-Stakes Features

> [INSTRUCTIONS]
> What the field has converged on — capabilities needed just to compete. None of it differentiates; missing any of it disqualifies. Derive from the landscape above and cite the entries it came from.

## Revolutionary Differentiation

> [INSTRUCTIONS]
> What will make us 10x better? What game-changing innovation will blow competitors out of the water? What new approach has nobody tried? Think bold — incremental improvements aren't enough. Name the landscape evidence that the ground is unclaimed, and close with an honest reading of how much of the claim rests on execution.

_Status: {decision-status}_

## Recommended Positioning

> [INSTRUCTIONS]
> How should we position this product to win? Target segment, one-sentence positioning, and the key message. These are owner decisions — carry their status.

_Status: {decision-status}_

**Target Segment**: {who-we-serve-best}

**Positioning**: {one-sentence-positioning}

**Key Message**: {why-we-win}

## Evidence rules

Durable contract for this file — keep it when the rest is rewritten.

- **Research before writing.** Gather primary sources (vendor docs, product pages, release notes, pricing pages, review sites) before writing any competitor claim. Model recall is not a source.
- **Prefer primary sources** over comparison blogs; comparison blogs are frequently vendor-sponsored.
- **Date every figure, ranking, and named release inline**, using the source's own publication date — `(Vendor, 2026-04)`. A number with no date is unusable a year from now.
- **Stamp `Reviewed:`** with the date the entry was last verified, so staleness is visible.
- **Never invent Customer Sentiment, pricing, or scale.** Write `not yet researched` unless you can point at a source. A vendor's own marketing is not evidence of what its users feel; a vendor acknowledging a complaint about itself is.
- **Omit any bullet you have no evidence for.** An empty bullet is worse than a missing one.
- **Keep entries factual.** "Vendor X does Y" belongs in an entry; "therefore we should Z" belongs in an analytical section or in the document that concluded it.
- **Mark owner decisions.** Go/no-go, kill criteria, target segment, positioning, and key message are the owner's call. Until confirmed, the section carries `Status: unconfirmed AI proposal`; once confirmed, `Status: owner-confirmed YYYY-MM-DD`.
- **Re-sweep on cadence.** When the sweep marker is older than the staleness window, re-run these rules end to end: refresh every entry, restamp each `Reviewed:`, update the sweep date, then revisit the analytical sections against what changed.
