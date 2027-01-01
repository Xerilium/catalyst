---
id: reactor/decisions
title: Reactor Decisions
description: Shows the structured question of an AI session as an answer panel in the row and the PR strip, posts the answer, and resumes the AI.
dependencies:
  - reactor/actions
  - reactor/board-page
  - reactor/chat
  - reactor/github-connection
  - reactor/queue
  - reactor/sweep-driver
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Decisions

## Purpose

Let the owner answer the question of an AI session in the place where it shows, with the full context, the options, and the consequence of each, and let the AI go on with that answer. The answer is one PR comment, so the PR keeps the record. Reactor never answers for the owner.

## Scenarios

### FR:card: One form for every decision

Project Maintainer needs to select an option on the card and then `Send` it, so that no decision needs a hunt for a message box.

- **FR:card.only** (P0): A card MUST exist only when the owner must choose or approve something AI cannot; work AI can do MUST be queued, never shown
- **FR:card.shape** (P0): Every card MUST have one question shown in full, one short context line, two to four options with the recommended one first and its reason, and free text; a set of another shape MUST NOT show
  - **FR:card.shape.one** (P1): Several questions MUST show one at a time
- ~~**FR:card.click**~~: [deprecated: FR:card.select] One pointer click on an option of a single-choice question answered it
- **FR:card.layout** (P2): Each option MUST read as one bordered row with full-strength text and a `Recommended` badge; each part of its description MUST end as a sentence; the box for an own answer MUST NOT repeat the label of its option
  - **FR:card.layout.steps** (P1): A card of more than one question MUST show one segment for each, filled when answered, and a click on a segment MUST go to its question
  - **FR:card.layout.nest** (P2): A note or an own answer MUST continue the block of its option, and the context MUST nest under its label
  - **FR:card.layout.apart** (P2): In the row details, the card MUST have its own surface, apart from the facts of the PR
- **FR:card.select** (P0): A click or a key on an option MUST only select it, and one `Send` button MUST send the answer
- **FR:card.note** (P2): A note on an answer MUST sit under the option it comments on, and an answer in the owner's own words takes none
- **FR:card.where** (P0): The expanded PR row, Focus, and the chat of the PR MUST show the same card and answer it the same way
- **FR:card.stale** (P1): A question of a sweep or review MUST stop holding the PR once the PR has a newer commit
  - **FR:card.stale.asked** (P1): A sweep the owner asks for MUST run though the question is open
  - **FR:card.stale.settled** (P1): Host MUST close the question when a later sweep ends well and asks nothing
- **FR:card.restate** (P0): A question or blocker of another shape MUST get one automatic run per PR that restates it, with no card until it has the shape; if that run fails to give the shape, Host MUST write one History entry and one notice, and show no card
- **FR:card.run** (P0): A finished run of any kind that ends with a `REACTOR-QUESTION` MUST raise a card or a restate run
- **FR:card.fresh** (P1): When a commit or a comment of someone lands after a question, Host MUST take the card off and restate it, so an answered question never shows and no one is blamed
- **FR:card.retired** (P0): Host MUST NOT raise, and MUST drop at load, a card for an old, wrong, or missing Catalyst, a Catalyst build, a skipped live test, a stale pin, or a comment with no result
  - **FR:card.retired.own** (P0): Host MUST run its own Catalyst when the one of the repo cannot run, with no change to the repo
  - **FR:card.retired.work** (P1): Host MUST queue the AI run for a stale pin and for a comment with no result
  - **FR:card.retired.live** (P1): Host MUST accept by itself that a PR needs no live test

### FR:format: Ask a structured question

AI session needs to end its report with a question in a fixed machine format so that Reactor shows the question with full context and options, not as one truncated line.

- **FR:format.@line** (P1): Interface: the final report of a run, local or cloud, with the line `REACTOR-QUESTION: {summary}` followed by one fenced block that starts <code>```json reactor-question</code>
  > - @req FR:reactor/sweep-driver/decision.rebase.ask
  - **FR:format.@line.summary** (P1): The line MUST hold a one-line plain summary, which is the ask tag source and the fallback for a block that fails to read
- **FR:format.@json** (P1): Interface: the JSON of the block, `FR:$question-set`
- **FR:format.input** (P1): Question set (@req FR:$question-set) — `version` 1 and one to four questions
  - **FR:format.input.question** (P1): Each question MUST hold an `id` that is unique in the set, a `header` of at most 24 characters, a `question` of never cut, and `context` as Markdown of at most 6000 characters
  - **FR:format.input.options** (P1): Each question MUST hold two to four options with a `label` of at most 60 characters, a one-sentence `description`, a `recommended` flag, and a one-sentence `consequence`
  - **FR:format.input.flags** (P1): Each question MAY set `multiSelect` and `allowOther`, which default to `false` and `true`
  - **FR:format.input.links** (P2): Each question MAY hold `links` of `label` and `url`, and Host MUST keep only `https` links
- **FR:format.parse** (P1): Host MUST read the block of the final report of each finished run into one question set of its PR
  - **FR:format.parse.bad** (P1): Host MUST fall back to the legacy view (`FR:legacy`) for a block that is not valid, cut at a limit, or has a version it does not know, and MUST write one History note with the reason
  - **FR:format.parse.recommend** (P2): Host MUST drop the `recommended` mark from every option but the first when a single-select question marks more than one
  - **FR:format.parse.cut** (P2): Host MUST cut a text over its limit at a word with no ellipsis added to a label, and MUST keep every question, with no cap
  - **FR:format.driver** (P1): Host MUST read the escalation block of the Catalyst driver protocol: `{questions:[{id, pr, question, context, options:[{label, action}], allowText}]}`. It MUST accept a block with no `version`, no `id` (then `{pr}-{n}`), and no `pr`; it MUST read `allowText` as `allowOther`, `action` as the consequence of the option, and the first option as the recommended one when none is marked. It MUST keep every question on the PR of its report, whatever `pr` the block names.
  - **FR:answer.block** (P1): The comment that answers a card MUST end with a fenced block `json reactor-answers`: `{answers:[{pr, id, option}]}` with the zero-based index of the chosen option, or `text` for a free-text answer, one entry for each chosen option.
- **FR:format.raise** (P1): Host MUST raise one Needs decision row (`ai-question`) for each open question set, whose ask tag and word-limited fields come from the summary line
  > - @req FR:reactor/queue/groups.decision
- **FR:format.id** (P0): Host MUST give each set a stable id from its PR, run, and normalized summary, and MUST NOT raise it again after a restart or a rerun of the same run
- **FR:format.private** (P0): Host MUST treat the whole block as untrusted agent text: it MUST NOT run, fetch, or follow anything in it, and MUST NOT load an image from it

### FR:prompt: Tell every session how to ask

Project Maintainer needs every Reactor-run session to ask in the format so that a question never lands as free text.

- ~~**FR:prompt.all**~~: [deprecated: FR:sweep-driver/run.prompt.minimal] (P1): The prompt of every review, update, resolve, assist, and comment run, on this Mac and in the cloud, MUST tell the agent to ask the owner only through the `REACTOR-QUESTION:` line and block, and never to wait for an answer in the session
  > - @req FR:reactor/sweep-driver/context.prompt
- ~~**FR:prompt.rules**~~: [deprecated: FR:sweep-driver/run.prompt.minimal] (P1): The prompt MUST state the limits of `FR:format.input`, say that one question set per run is the maximum, and say to ask only when no safe default exists
  - **FR:prompt.rules.label** (P1): The prompt MUST ask for a label of at most 8 words with no `A)` or `1.` prefix, a description that does not repeat the label, a consequence for every option, and the reason of the recommendation in its description, and MUST forbid a question in plain prose
  - **FR:prompt.rules.recommend** (P1): The prompt MUST ask the agent to mark its recommended option, and to say the consequence of each option in one sentence
  - **FR:prompt.rules.ask** (P2): The prompt MUST tell the agent to end the run after the question with its work saved, and to treat the answer as a new instruction when the run resumes
- **FR:prompt.chat** (P2): The startup prompt of a chat session of a PR MUST NOT ask for the format, because the chat shows the question of the agent as it is
  > - @req FR:reactor/chat/open.session.fresh
- **FR:prompt.resume** (P1): Host MUST put the answer of the owner, and the question it answers, into the prompt of the run that resumes (`FR:submit.resume`)

### FR:panel: Read the question in full and decide

Project Maintainer needs to read the full context and each option with its consequence in the row and in the PR strip so that the decision needs no PR comment, no log, and no second tab.

- **FR:panel.where** (P1): Page MUST show the same panel in the details of a Needs decision row that holds a question set and in the PR strip of that PR
  > - @req FR:reactor/board-page/details.content
  - **FR:panel.where.row** (P1): The row MUST keep its one-line ask tag, and the panel MUST replace the Context, problem, and proposal fields of that row in the details
  - **FR:panel.where.sync** (P1): The row and the strip MUST share one answer state, so a choice or a draft in one shows in the other at once
- **FR:panel.content** (P1): Panel MUST show the header, the question, the full context as rendered Markdown, the links, and the answer area of each question
  - **FR:panel.content.markdown** (P0): Page MUST render Markdown with no raw HTML, no script, no remote image, and no autoplay, and MUST show the host of a link before it opens, outside the pane
  - **FR:panel.content.long** (P2): Page MUST show a context over 12 lines cut with `Show more` and the first lines kept, and MUST keep the page scroll position
  - **FR:panel.content.ask** (P2): Panel MUST show the age of the question and the run that asked
- **FR:panel.options** (P1): Panel MUST show each option as a card with its label, description, and consequence, and MUST mark the recommended option with `Recommended` as text and an icon
  > - Single-select shows a radio group, multi-select a checkbox group
  - **FR:panel.options.none** (P1): Panel MUST preselect no option, including the recommended one
  - **FR:panel.options.other** (P1): Panel MUST show `Other` with a text field when `allowOther` holds, and the text MUST count as an answer when it is not empty
  - **FR:panel.options.note** (P2): Panel MUST offer one optional note per question that Host adds to the answer whatever option is chosen
  - **FR:panel.options.multi** (P1): A multi-select question MUST accept zero, one, or many options, and MUST need at least one option or an `Other` text to count as answered
- **FR:panel.progress** (P1): For a set of more than one question, Panel MUST show one step per question with its answered state and the count, and MUST let the owner move between steps in any order
- **FR:panel.review** (P2): Panel MUST show a summary of every answer before Submit for a set of more than one question
- **FR:panel.discuss** (P1): Panel MUST offer `Discuss with the agent`, which opens the chat of the PR (`FR:reactor/chat/open`) on the session that asked, with the question and its options as a draft the owner sends, and MUST send nothing by itself
  > - @req FR:reactor/chat/open.entry
  - **FR:panel.discuss.cloud** (P1): For a cloud run, Panel MUST say in one sentence that the run has no chat in Reactor, and MUST keep the answer path
  - **FR:panel.discuss.back** (P2): Panel MUST keep every choice and note while the owner talks in the chat, and MUST show them again when the owner returns
- **FR:panel.answered** (P1): After a submit, Panel MUST show the answer read-only with its time and a link to the comment, and the row MUST leave Needs decision on the next read
  > - @req FR:reactor/queue/overlay.answered
- **FR:panel.dismiss** (P2): Panel MUST offer `Dismiss`, which closes the set with no comment and no run, and MUST ask once to confirm

### FR:use: Answer by keyboard

Project Maintainer needs the panel to work by keyboard and by screen reader so that triage never needs a mouse.

- **FR:use.focus** (P1): The panel MUST be reachable by `Tab`, and Space and Right on the row MUST move the focus into the panel of a row that holds a question
  > - @req FR:reactor/board-page/keys.details
- ~~**FR:use.keys**~~: [deprecated: FR:use.keys.safe] While the focus is in the panel and no text field has it, a digit from 1 to 6 MUST choose the option of that number, `o` MUST focus `Other`, `n` MUST focus the note, `d` MUST start `Discuss with the agent`, and `Esc` MUST return the focus to the row
  - ~~**FR:use.keys.move**~~: [deprecated: FR:use.keys.arrows] Up and Down MUST move between options, Space MUST choose or clear one, and `[` and `]` MUST move between the questions of a set
  - **FR:use.keys.submit** (P1): `Cmd+Enter` or `Ctrl+Enter` MUST submit, and MUST do nothing while a question is unanswered
- **FR:use.keys.safe** (P0): A single key MUST never choose, move between questions, or open a field of the panel; `Esc` MUST return the focus to the row, and a focused option keeps its native keys
- **FR:use.keys.arrows** (P1): `Up` and `Down` MUST move between options while an option has the focus, and `Space` MUST choose or clear it
- ~~**FR:use.next**~~: [deprecated: FR:use.next.offer] `n` with the focus on the board MUST jump to the next row that waits on a question, and Panel MUST offer `Next decision` after a submit
- **FR:use.next.offer** (P2): Panel MUST offer `Next decision` after a submit
- **FR:use.aria** (P1): Panel MUST use a `radiogroup` or a group of checkboxes with a label for each question, name the recommended option and the answered state as text, and announce a submit, an error, and a stale question in a polite live region
  - **FR:use.aria.contrast** (P2): Panel MUST keep every text at a contrast of 4.5 to 1 in both looks, and MUST NOT carry a meaning in color alone
  - **FR:use.aria.motion** (P3): Panel MUST show no motion when the system asks for reduced motion

### FR:submit: Submit the answer and resume the AI

Project Maintainer needs one Submit to post the answer on the PR and send the AI on with it so that nothing is copied by hand.

- **FR:submit.@http** (P1): Interface: HTTP on the loopback address
  - **FR:submit.@http.view** (P1): `GET /api/decisions/{id}` answers `FR:$question-set` with the state, the draft, and the stale flag
  - **FR:submit.@http.draft** (P1): `PUT /api/decisions/{id}/draft {answers}` saves the draft
  - **FR:submit.@http.answer** (P1): `POST /api/decisions/{id}/answer {answers, version}` posts the answer and resumes the AI
  - **FR:submit.@http.again** (P2): `POST /api/decisions/{id}/ask-again` runs the AI on the PR again so it asks on the current state
  - **FR:submit.@http.dismiss** (P2): `POST /api/decisions/{id}/dismiss` closes the set
- **FR:submit.input** (P1): Answers (@req FR:$answer[]) — one for each question, from the owner only
- **FR:submit.validate** (P1): Host MUST reject a submit with an unanswered question, an option that the question does not hold, or a text over 4000 characters, and Page MUST keep every choice
- **FR:submit.comment** (P0): Host MUST post one PR comment that starts with the Reactor prefix, names each question and its answer and note, and ends with the hidden marker `<!-- reactor-answer:{id} -->`
  > - @req FR:reactor/sweep-driver/context.comment.prefix
  > - @req FR:reactor/github-connection/auth.token
  - **FR:submit.comment.text** (P1): The comment MUST read as plain Markdown to a person, with the label of each chosen option and the text of `Other`, and MUST hold no other text of the agent
  - **FR:submit.comment.once** (P0): Host MUST post one comment for one set, and a second submit of the same id MUST find the first comment and post none
  - **FR:submit.comment.fail** (P1): When the post fails, Host MUST post nothing, resume nothing, keep the draft, and Page MUST show the plain cause with `Try again`
- **FR:submit.resume** (P1): Host MUST queue a run that resumes the session that asked, or a fresh one with the PR context when the session is gone, and the prompt MUST hold the question and the answer
  > - @req FR:reactor/sweep-driver/run.comment
  - **FR:submit.resume.rest** (P1): The run MUST follow the same guard and capacity rules as any run, and a held run MUST show as `Queued` in the panel
  - **FR:submit.resume.again** (P1): When the AI asks a second question set on the same PR, Host MUST raise it as a new set and MUST keep the answered one in History
- **FR:submit.history** (P1): Host MUST write one History entry for a raise, a submit, a dismiss, and a stale close, with the PR, the header of each question, and the outcome
  - **FR:submit.history.answer** (P2): The entry of a submit MUST carry the chosen labels and a link to the comment
- **FR:submit.output** (P1): Result `{posted: true, commentUrl, run}`

### FR:draft: Keep my answer until I submit it

Project Maintainer needs half an answer to survive a refresh, a restart, and a trip to the chat so that no thinking is lost.

- **FR:draft.save** (P1): Host MUST save the draft of a set on each change, at most 400 ms later, in `~/.xe/reactor/decisions.json` written atomically
  > - @req FR:reactor/board-page/act.comment.draft
- **FR:draft.restore** (P1): Page MUST reopen a row with a draft in its panel, with every choice, `Other` text, and note, after a refresh or a restart
- **FR:draft.drop** (P1): Host MUST keep the draft on a submit, on a dismiss, and when a submit fails, because the panel shows it as the read-only answer of a closed set
- **FR:draft.private** (P1): Host MUST keep no token in the file, and MUST drop the sets and drafts of a closed or merged PR after 30 days

### FR:legacy: Show a free-text question well

Project Maintainer needs a question with no block, such as one of an older run, to read well and still be answerable.

- **FR:legacy.render** (P1): Page MUST render the text of a question with no valid block as Markdown with the same rules as `FR:panel.content.markdown`, and MUST show it in full
- **FR:legacy.options** (P2): Host MUST detect lettered or numbered choices, such as `A)`, `(B)`, `1.`, or `Option C:`, in the text as options with a label and no consequence, and MUST show them as cards on a best-effort basis
  - **FR:legacy.options.recommend** (P2): Host MUST mark the option that a phrase such as `I recommend A` names as recommended
  - **FR:legacy.options.none** (P1): When Host detects fewer than two options, Page MUST show the text and one answer field only
  - **FR:legacy.options.parse** (P1): Host MUST read options written as `A)`, `(A)`, `A:`, `Option A:`, or `1.`, in one line or in lines, with any separator such as `;`, and MUST keep no option in the problem text
  - **FR:legacy.options.rationale** (P1): Host MUST read a phrase such as `I recommend A because ...` as the recommended option and its rationale, and MUST NOT leave that phrase in the problem text
  - **FR:legacy.options.tail** (P1): Host MUST remove a closing generic question such as `Which one?` from the problem text
  - **FR:legacy.options.label** (P1): Host MUST give each option a label of at most 8 words cut at a clause boundary, MUST put the whole sentence in the description once, and MUST put the reason of the recommendation on the recommended option only
  - **FR:legacy.options.strip** (P1): Host MUST remove the `A)`, `(A)`, or `1.` marker from every label, and the page MUST number the options from 1
  - **FR:legacy.options.orphan** (P2): Host MUST drop a short fragment with no end mark, such as `whole branch;`, from the question text
  - **FR:legacy.confidence** (P1): Host MUST keep the original text and mark the question not sure when it dropped a fragment or found unbalanced options, and the page MUST then show the text in a collapsed `Original text`, preselect no option, and offer `Ask the AI to restate`
- **FR:structured** (P1): Host MUST raise every question for the owner as a structured set with the question, the context, the options with a label and a consequence, and the recommended option, and MUST NOT write the options as prose in the problem text; a decision that has none MUST get a set from its text when the text holds two or more options, including a decision kept by an earlier build
- ~~**FR:structured.actions**~~: [deprecated: FR:card.only] (P1): Host MUST give every decision that has its own action (a Catalyst fix, a cloud run that stopped, no live test, a registry credential), every escalated or parked PR, and every suggested task that waits a structured set whose options are the actions with their consequences, and choosing an option MUST have the effect the action had before
- ~~**FR:quality**~~: [deprecated: FR:card.shape] (P1): Host MUST check each decision before it shows: a concrete question that ends with a question mark and names the PR, a cause with evidence (thread snippets, failing check names, the held reason), and at least two buttons that each start with a verb; a bare token (`escalate`, `ok`) or a state (`Nothing changed`) fails
  - ~~**FR:quality.repair**~~: [deprecated: FR:card.restate] (P1): Host MUST repair a decision that fails the check from its own facts (a question, the two plain actions `Open the PR` and `Run Assist on it`, a button text that is an action) at raise and at load, keeping its answered state; the repair uses no AI
    > - @req FR:reactor/actions/dispatch.assist
  - ~~**FR:quality.audit**~~: [deprecated: FR:card.restate] (P2): Host MUST count the decisions by kind and by what fails the check
  - **FR:quality.card** (P1): A decision card MUST exist only when the agent returned a specific question that no action of Reactor resolves. One function MUST be the only source of its text. It MUST NOT build a generic question, and a bare word, such as the verdict escalate, MUST never be card text.
  - **FR:quality.thin** (P1): An escalation with no specific question MUST NOT be a decision. The PR goes to Not reviewed with the reason "The AI review gave no reason. It needs a clearer review."
  - **FR:quality.invariant** (P1): No row title, reason, or card line on the board MUST match the list of bare words.
  - **FR:quality.card.shape** (P1): Each card MUST carry `detail.decision = {title, questions: [{question, context, options: [{label, action}], allowText}]}`. The title is the first question. The context explains it. An option action is `open`, `assist`, `settings`, or `reply`; a reply goes to the agent. With no option, the card offers a text box. A card MUST carry every question of the agent, with no cap.
  - **FR:quality.sweep** (P1): Open threads, failing checks, requested changes, conflicts, and a held label are sweep work and MUST NOT raise a decision. An approved PR with passing checks and no open thread merges through the product path on Autopilot, and otherwise waits on the owner label.
  - ~~**FR:structured.actions.assist**~~: [deprecated: FR:card.retired] (P1): The first option of a Catalyst, cloud, or live test decision MUST run Assist on the PR; the second MUST be `Give the AI an instruction`, which sends the text of the owner to the AI only and posts nothing to the PR
  - ~~**FR:structured.actions.settings**~~: [deprecated: FR:structured.actions.button] The first option of a registry credential decision opened Settings
  - **FR:structured.actions.button** (P1): A registry credential row and a stale pin row are fixed by a button alone, so Host MUST give them no structured set and no reply box, and MUST NOT repair their text to add actions
  - **FR:structured.actions.reply** (P1): An escalated or parked PR MUST offer `Reply to the AI`, which saves the text of the owner as the comment of the PR, and `I will handle it myself`, which stops the ask until the PR changes
  - ~~**FR:structured.actions.noeffect**~~: [deprecated: FR:sweep-driver/auto.resolve.pass] Code builds no decision: only an AI REACTOR-QUESTION does
  - **FR:text.clean** (P1): Every string the host sends to decisions and Focus MUST have no emoji, shortcodes, bot tags, or markdown marks
  - **FR:context.more** (P1): A decision MUST carry its deep context apart in `more` (the row shows it as `moreContext`): the thread summary, who said what, and what the AI tried. An agent that escalates SHOULD write a `## Context` section under its question that the owner can copy; the host builds `more` for the decisions it raises itself. Example: for a PR with five open threads, "Thread 1 by the reviewer asks to rename the helper; the AI replied it is used in 3 places and pushed nothing. Threads 2 to 5 are the same ask." Example: for a failing check, "The build fails in step test; the AI re-ran it twice with the same error, and a dependency pin is the likely cause"
  - **FR:structured.actions.followup** (P1): A suggested task MUST offer `Start` and `Dismiss` as options, with the same effects as the buttons of its row
  - ~~**FR:structured.actions.chat**~~: [deprecated: chat/NFR:no-prompt] A permission prompt of the chat showed as the panel; the chat shows no permission prompt
- **FR:interview** (P1): Page MUST show a prominent primary button `Answer` on a row with an open question, with the count of its questions when more than one, in place of a dim tag, and the button MUST start Focus on that PR, which shows the interview inline in its card and never as a popup
  - **FR:interview.steps** (P1): Interview MUST show one question at a time with its short context, the progress (`2 of 3`), Back and Next, and no option preselected, including the recommended one
  - **FR:interview.submit** (P1): Interview MUST post one comment for each set at Submit, and resume the AI as `FR:submit` does
  - **FR:interview.submit.last** (P1): Interview MUST hold `Submit` on the last question of a set, `Next` on every question before it, and a short list of the answers beside Back on the last step, with no review page
  - **FR:interview.submit.single** (P1): Interview MUST show `Submit` at once for a set with one question, with no count and no `Next`
  - **FR:interview.all** (P1): The Needs decision group MUST offer a Focus icon, which starts Focus on the group and walks every open question of every PR in sequence, with the keyboard
    - **FR:interview.skip** (P1): Interview MUST show `Skip` as a text button beside Back and Next on every question, never as an option and never preselected, and Skip MUST leave the item as it is with no action and no comment, move to the next question or PR, and keep the item in Needs decision, marked skipped for the walkthrough only
- **FR:interview.where** (P2): The row, the PR strip, and the Details of a notice MUST open the same interview
  - **FR:interview.notice** (P2): The Details of a notice about a PR with an open question MUST show an `Answer` button that opens the interview of that PR
- **FR:legacy.answer** (P1): Page MUST offer the answer field, and the post of `FR:submit` MUST name the chosen option letter and label with the text of the owner
  - **FR:legacy.answer.free** (P1): An answer by comment on the PR outside Reactor MUST still count, and Host MUST mark the set answered when a comment of the owner follows the question
- **FR:legacy.resolve** (P2): A question of a resolve session (`FR:reactor/sweep-driver/decision.rebase.ask`) MUST use the same views

### FR:stale: Handle a question the PR outgrew

Project Maintainer needs to know when a question no longer matches the PR so that the answer never goes to a changed problem.

- **FR:stale.detect** (P1): Host MUST mark a set stale when the head of its PR changed, the PR closed or merged, or a later run reported on the PR after the question
  - **FR:stale.detect.read** (P2): Host MUST mark a set that an owner comment already answered (`FR:legacy.answer.free`) as answered, not stale
- **FR:stale.panel** (P1): Panel MUST say `This PR changed since the AI asked`, keep the question readable, and offer `Answer anyway`, `Ask again`, and `Dismiss`
  - **FR:stale.panel.again** (P1): `Ask again` MUST run the AI on the PR again, MUST close the set as stale, and MUST keep the draft text in the History entry
  - **FR:stale.panel.anyway** (P1): `Answer anyway` MUST post the answer with the line `The PR changed after the AI asked.` in the comment
- **FR:stale.closed** (P1): Host MUST close the set of a closed or merged PR as stale with no comment and no run, and MUST write one History entry
- **FR:stale.never** (P0): Host MUST NOT resume a run from a stale set without an owner click

### FR:many: Work through several pending questions

Project Maintainer needs to move through every pending question in order so that the decisions of a day are one pass.

- **FR:many.order** (P2): Page MUST order the question rows of the group by age, oldest first, within the order of `FR:reactor/queue/groups.sort.repo`
- **FR:many.count** (P2): Page MUST show the count of pending questions in the Needs decision group title and in the PR strip
- **FR:many.one** (P1): A PR MUST hold at most one open question set; a new set from a later run MUST close the older one as `Replaced` with a History entry
- **FR:many.next** (P2): After a submit, Panel MUST offer `Next decision`, which opens the panel of the next question and keeps the focus in it

## Non-Functional Requirements

- **NFR:safe** (P0): Host MUST NOT post, answer, or resume for the owner without a submit click or `Cmd+Enter` of the owner
- **NFR:render** (P2): Page MUST show the panel for a set within 200 ms of the open of its row
- **NFR:test** (P1): A test MUST run no real session, no GitHub call, and no network

## Data Model

### FR:$question-set: Question set

- **FR:$question-set** (P1): **`QuestionSet`** — The question of one run, as the AI emits it.
  - `version` (number) — `1`
  - `questions` (Question[]) — One to four
  - Host adds `id` (string), `repo` and `pr` (string, number), `run` (string), `head` (string), `state` (string: `open`, `answered`, `stale`, `dismissed`, `replaced`), `asked` (string, time), `legacy` (boolean)
- **FR:$question** (P1): **`Question`**
  - `id` (string) — Unique in the set
  - `header` (string) — At most 24 characters
  - `question` (string) — Never cut
  - `context` (string, optional) — Markdown, at most 6000 characters
  - `options` (Option[]) — Two to four
  - `multiSelect` (boolean) — Default `false`
  - `allowOther` (boolean) — Default `true`
  - `links` (object[], optional) — `label` and `url`
- **FR:$option** (P1): **`Option`**
  - `label` (string) — At most 60 characters
  - `description` (string)
  - `recommended` (boolean, optional)
  - `consequence` (string, optional)
- **FR:$answer** (P1): **`Answer`**
  - `question` (string) — The id of the question
  - `options` (string[]) — The chosen labels
  - `other` (string, optional)
  - `note` (string, optional)

## Later (not built)

These requirements have no code yet. Priorities stay as written. This list records state and decides nothing.

- `FR:panel.content.ask`, `FR:panel.discuss.cloud`
- `Next decision`: `FR:use.next.offer`, `FR:many.next`
- `FR:stale.detect`, `FR:stale.detect.read`, `FR:stale.closed`, `FR:stale.panel.again`
- `FR:format.parse.bad`: the History note
- `FR:draft.private`: the 30-day drop
- `FR:many.one`: the `Replaced` state and History entry
- `FR:submit.history.answer`: the comment link

## Architecture Constraints

- Host reads and writes the sets, the drafts, and the answers; Page holds no state of its own beyond the open panel
- The format is versioned, and a reader ignores fields it does not know
- Only the comment that Submit posts reaches the AI as an answer

## External Dependencies

- GitHub CLI (`gh`), Claude Code, and the Catalyst actions that run the reviews and updates
