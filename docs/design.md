# Design rules

The UI is built and reviewed against these rules. Tokens live in `apps/web/src/styles.css` (`--space-*`, `--text-*`, `--control-h`); a value off the scale is a defect. Each review round follows the method below and closes only when no severity 3 or 4 finding is open.

## Method

Run a fixed loop on every UI change. (1) Pick the 4 key tasks: answer the assistant's first five questions and accept or edit the resulting fact cards; add a second person and two income sources in the forms; read the dashboard and say in words whether the plan works and what the biggest lever is; change one assumption (e.g. retirement age) and find what changed. (2) Capture screenshots of each task at three widths (1440, 1024, 390 px) and at 200% browser zoom. (3) Do a cognitive walkthrough of each task step: will the user try to do the right thing, will they see the control, will they connect the control to their goal, and will they see progress after acting (https://www.nngroup.com/articles/cognitive-walkthroughs/). (4) Do a heuristic evaluation of every screenshot against Nielsen's 10 heuristics plus the checklist at the end of this file, logging each issue with heuristic, location and screenshot (https://www.nngroup.com/articles/ten-usability-heuristics/, https://www.nngroup.com/articles/how-to-conduct-a-heuristic-evaluation/). Use 3 to 5 independent evaluator passes (separate fresh AI reviewers, not one reviewer run longer), then merge, because single evaluators find roughly a third of problems. (5) Rate severity 0 to 4 from frequency, impact and persistence (https://www.nngroup.com/articles/how-to-rate-the-severity-of-usability-problems/); fix 4s and 3s first, batch 2s, log 1s. (6) Re-run the same tasks and the same screenshots after fixing, and diff against the previous round's issue list; an issue is closed only when its screenshot passes. Every few rounds, test with 3 to 5 real users in the target age band, since heuristic review finds different problems than people do (https://www.nngroup.com/articles/why-you-only-need-to-test-with-5-users/).

## 1. Process rules for the review loop

1. Every review round names the task, the viewport width, and the zoom level of each screenshot it judges. https://www.nngroup.com/articles/how-to-conduct-a-heuristic-evaluation/
2. Each finding cites one of Nielsen's 10 heuristics or one numbered rule from this file; findings with neither are labelled "taste" and ranked last. https://www.nngroup.com/articles/ten-usability-heuristics/
3. Each finding gets a 0 to 4 severity; a round may not end with any open 4 (catastrophe) or 3 (major). https://www.nngroup.com/articles/how-to-rate-the-severity-of-usability-problems/
4. Evaluators work independently before findings are merged, so one reviewer's framing doesn't anchor the others. https://www.nngroup.com/articles/how-to-conduct-a-heuristic-evaluation/
5. Each key task gets a cognitive walkthrough using the four questions (right goal, visible action, action matches goal, feedback visible). https://www.nngroup.com/articles/cognitive-walkthroughs/
6. Measure, don't eyeball: spacing, font size, contrast ratio and target size are read from computed styles or devtools, not judged by eye. https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
7. Fix systemic causes in tokens (spacing, type, colour variables) rather than per-component overrides; a fix that adds a one-off pixel value is incomplete. https://m3.material.io/foundations/design-tokens/overview
8. Periodically validate with 5 users from the target group; heuristics don't replace testing. https://www.nngroup.com/articles/why-you-only-need-to-test-with-5-users/

## 2. Visual system

Spacing and grid
1. All margins, paddings and gaps come from one scale: 4, 8, 12, 16, 24, 32, 48, 64 px. No other values appear in the CSS. https://m3.material.io/foundations/layout/understanding-layout/spacing and https://www.refactoringui.com/
2. Related items sit closer together than unrelated ones: space inside a group is at most half the space between groups (e.g. 8 inside, 24 between). https://www.nngroup.com/articles/gestalt-proximity/
3. Start with too much white space and remove it; dense default spacing is the commonest cause of a "cramped" feel. https://www.refactoringui.com/
4. Each panel has one left edge for all its text, labels, inputs and buttons; a screenshot with a vertical guide line shows no element starting 1 to 6 px off it. https://developer.apple.com/design/human-interface-guidelines/layout
5. Panel inner padding is at least 24 px on desktop and 16 px on phone. https://design-system.service.gov.uk/styles/layout/

Type
6. Body text 16 px minimum, 18 px preferred for long reading in the conversation panel; secondary text (hints, captions, axis labels) never below 14 px (house rule for 50 to 70 readers). https://www.nngroup.com/articles/usability-for-senior-citizens/ and https://www.w3.org/WAI/older-users/
7. Use at most 5 text sizes in the whole app, from a fixed ratio scale (e.g. 14, 16, 19, 24, 32). https://design-system.service.gov.uk/styles/type-scale/ and https://m3.material.io/styles/typography/type-scale-tokens
8. Body line height 1.4 to 1.6; headings 1.1 to 1.25. Text must survive user overrides of 1.5 line height and 2x paragraph spacing without clipping. https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html
9. Prose lines are 45 to 75 characters; never over 80. In the conversation panel, cap message width at about 65ch even when the panel is wider. https://practicaltypography.com/line-length.html and https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html
10. Use 2 weights only (regular 400 and semibold 600). Hierarchy comes from size, weight and colour, in that order, not from boxes or underlines. https://www.refactoringui.com/
11. De-emphasise secondary text with a softer grey that still passes 4.5:1, not with a smaller size below 14 px. https://www.refactoringui.com/ and https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
12. Sentence case for all headings, labels and buttons; no all-caps text longer than two words. https://design-system.service.gov.uk/styles/headings/

Borders, boxes and colour
13. Separate groups with space or a background tint first; use a border only where neither works. A screenshot should not show boxes inside boxes inside boxes (at most two levels of containment). https://www.refactoringui.com/
14. Three colour jobs, kept apart. The brand colour carries every action and the primary button. One accent marks what wants attention: cards waiting for an answer, the current guide step, the active tab, the hero figure in layout B, the edge of a headline card; it is never body text and never a whole tinted card. The status colours (positive, caution, negative) say good, caution and bad and never double as the accent. The plan side sits on the warm surface so white cards lift off it; the one hero figure (chance the money lasts) sits on the dark brand band. All are theme tokens (theme/schema.ts EXTRA_TOKENS), contrast-checked in both variants. (Owner, 2026-11-05: "too blended", add accent colour; Captomi cream allowed.) https://m3.material.io/styles/color/roles and https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale
15. Colour is never the only carrier of meaning (good/bad, today vs future dollars, chart series); add text, icon or pattern. https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
16. Text contrast at least 4.5:1 (body) and 3:1 (text 24 px+ or 18.66 px bold); this product targets 7:1 for body text (AAA) given its audience. https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html and https://www.w3.org/WAI/WCAG22/Understanding/contrast-enhanced.html
17. Input borders, focus rings, chart lines and icons have at least 3:1 contrast against their background. https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
18. Semantic colours (red error, green success, amber warning) are reserved; red never appears as decoration or as a chart series. Lever marks (sure, likely, a bet) are facts about a lever, so they share one neutral tag style: colouring them good or bad would read as a recommendation. Chart series use the four chart tokens in a fixed, colour-blind-safe order, each at 3:1 against the surface, with a colour key beside every direct label. https://design-system.service.gov.uk/styles/colour/ and https://carbondesignsystem.com/data-visualization/color-palettes/

Numbers and density
19. Every column or stack of numbers uses tabular figures (font-variant-numeric: tabular-nums) so digits line up. https://developer.mozilla.org/en-US/docs/Web/CSS/font-variant-numeric
20. Numbers in tables and lists are right-aligned and their column headers are right-aligned to match; text columns are left-aligned. https://www.refactoringui.com/ and https://www.perceptualedge.com/articles/Whitepapers/Common_Pitfalls.pdf
21. Round displayed money to the precision that matters: whole dollars in forms, $1,000s or $k / $M in dashboards ("$1.24M"); never cents on projections. https://www.perceptualedge.com/articles/Whitepapers/Common_Pitfalls.pdf
22. Every money figure says its basis: today's dollars by default with no label noise, future dollars always explicitly labelled ("$84,000 in 2041 dollars"). https://www.nngroup.com/articles/ten-usability-heuristics/ (match between system and real world)

## 3. Forms

Layout
1. Labels sit above their input, left-aligned, with 4 to 8 px between label and input. https://baymard.com/blog/mobile-form-usability-label-position and https://www.lukew.com/resources/web_form_design.asp
2. Forms are a single column; two fields share a row only when they are one logical value (e.g. month and year, or amount and frequency). https://baymard.com/blog/avoid-multi-column-forms
3. Field width matches the expected answer: age and year about 5 to 6 characters, percent about 6, money about 12 to 14, names and text about 20 to 30. A full-width input for a 2-digit age fails. https://baymard.com/blog/form-field-usability-matching-user-expectations and https://design-system.service.gov.uk/components/text-input/
4. Every input has a visible persistent label; placeholder text is never the label and never holds required format info. https://www.nngroup.com/articles/form-design-placeholders/ and https://www.w3.org/WAI/tutorials/forms/labels/
5. Hint text sits between the label and the input, is one short sentence, and is linked with aria-describedby. https://design-system.service.gov.uk/components/text-input/ and https://www.w3.org/WAI/tutorials/forms/instructions/
6. Related fields are grouped under a fieldset with a legend or a heading (e.g. "Social Security", "Pension"), with 24 to 32 px between groups. https://www.w3.org/WAI/tutorials/forms/grouping/
7. Mark optional fields "(optional)" rather than marking required ones with asterisks; ask only what the plan uses. https://design-system.service.gov.uk/patterns/question-pages/ and https://baymard.com/blog/required-optional-form-fields
8. Inputs are at least 44 px tall with 16 px+ text (also prevents phone browsers zooming on focus). https://developer.apple.com/design/human-interface-guidelines/accessibility

Input formats
9. Money inputs show a fixed "$" prefix outside the editable text and accept "85000", "85,000", "$85,000" and "85k" alike; format with thousands separators on blur, not while typing. https://www.nngroup.com/articles/usability-for-senior-citizens/ and https://baymard.com/blog/input-masking-form-field
10. Percent inputs show a "%" suffix outside the text and accept "4" and "4.0"; the unit (per year, of salary) is in the label or suffix. https://design-system.service.gov.uk/components/text-input/ (prefixes and suffixes)
11. Numeric fields use type="text" with inputmode="numeric" or "decimal", not type="number" (which scroll-wheel changes and drops formatting). https://design-system.service.gov.uk/components/text-input/
12. Dates people know exactly (birth date) use three separate day/month/year text boxes or month/year; future events ask for an age or a year, not a calendar picker. https://design-system.service.gov.uk/components/date-input/ and https://design-system.service.gov.uk/patterns/dates/
13. Amount fields that recur say the period next to them (per month / per year), via a select in the same row or a fixed suffix. https://www.lukew.com/resources/web_form_design.asp
14. Defaults are shown as pre-filled sensible values only where most users would accept them (inflation, return assumptions), with a visible "default" note and the source; personal facts are never pre-guessed. https://www.nngroup.com/articles/the-power-of-defaults/

Errors
15. Validate on blur or submit, never on each keystroke; don't show an error before the user has finished the field. https://baymard.com/research-articles/inline-form-validation
16. Error message appears directly above the input (below the label), in red text with an icon, and the input border turns red; the message says how to fix it ("Enter an age between 50 and 100"), not just "Invalid". https://design-system.service.gov.uk/components/error-message/
17. On a submit with errors, show an error summary at the top that links to each field, and move focus to it. https://design-system.service.gov.uk/components/error-summary/
18. Never clear what the user typed when showing an error. https://www.w3.org/WAI/tutorials/forms/notifications/
19. Don't ask for the same fact twice; anything the conversation captured pre-fills the form. https://www.w3.org/WAI/WCAG22/Understanding/redundant-entry.html

Structure and length
20. Use progressive disclosure: show the 3 to 6 fields most households need; put rare ones (e.g. cost basis, survivor benefit percent) behind a clearly named "More options" expander. https://www.nngroup.com/articles/progressive-disclosure/ and https://design-system.service.gov.uk/components/details/
21. Prefer one topic per screen in the workspace (people, income, expenses...), each short enough to fit in about two viewport heights; this is the "one thing per page" idea scaled to an editing workspace rather than a linear transaction. https://www.gov.uk/service-manual/design/form-structure
22. Save automatically on blur with a visible "Saved" status message, or have one clear Save per topic; never both, never neither. https://www.nngroup.com/articles/ten-usability-heuristics/ (visibility of system status) and https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html

Lists of entities (people, accounts, income streams)
23. Show existing items as a summary list (name, key amount, Change and Remove actions on the right of each row), with an "Add another account" button below the list. https://design-system.service.gov.uk/components/summary-list/ and https://design-patterns.service.justice.gov.uk/patterns/add-to-a-list
24. Action text names the thing: "Add another account", "Change Mary's pension", with the item name hidden-but-read for screen readers. https://design-system.service.gov.uk/components/summary-list/
25. Edit one item at a time, inline expanded or in a focused panel; don't render every item's full form at once. https://design-system.dwp.gov.uk/patterns/add-another-thing/how-it-works
26. Remove asks for confirmation naming the item, or (preferred) removes immediately with a visible Undo for at least 10 seconds. https://www.nngroup.com/articles/user-control-and-freedom/
27. An empty list shows one sentence of what goes here and the Add button, not a blank table. https://www.nngroup.com/articles/empty-state-interface-design/

## 4. Dashboard and numbers

Headline metrics
1. At most 3 to 5 headline numbers, top-left of the workspace, each with a plain-language label ("Chance your money lasts to age 95"), the number at 32 px+, and one line of context. https://www.perceptualedge.com/articles/Whitepapers/Common_Pitfalls.pdf
2. Every headline number has a comparison so it means something: a target, the previous plan, or a "what would change it" lever. A bare number with no reference fails. https://www.perceptualedge.com/articles/Whitepapers/Common_Pitfalls.pdf
3. No gauges, dials, 3D, gradients or decorative icons; every pixel either carries data or supports reading it. https://www.edwardtufte.com/tufte/books_vdqi and https://www.perceptualedge.com/articles/Whitepapers/Common_Pitfalls.pdf
4. The dashboard fits a 1440x900 screen without scrolling for the headline row and first chart. https://www.perceptualedge.com/articles/Whitepapers/Common_Pitfalls.pdf

Probability and uncertainty
5. Express probability as both a percentage and a natural frequency: "82% - in 82 of 100 simulated futures, your money lasts". https://www.bmj.com/content/327/7417/741 (Gigerenzer & Edwards, natural frequencies)
6. Never present a single projected balance alone; show a central line plus a shaded band, with the band labelled in words ("most likely range: 80 of 100 futures fall in here"). https://www.science.org/doi/10.1126/science.1191181 (Spiegelhalter et al., visualizing uncertainty about the future)
7. Use at most two band levels (e.g. middle 50% darker, middle 80% lighter); more bands confuse non-experts. https://doi.org/10.1145/2858036.2858558 (Kay et al., uncertainty for lay users)
8. Label the downside case concretely ("in a bad market, money runs out at 88") rather than as a percentile ("10th percentile"). https://doi.org/10.1145/2858036.2858558
9. Avoid traffic-light colouring of probability (green above 80%, red below) as the sole signal; pair any colour with words and keep thresholds explained. https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html

Charts
10. Label series directly at the line end or on the bar, not in a separate legend; a legend is acceptable only above 4 series. https://www.edwardtufte.com/tufte/books_vdqi and https://www.perceptualedge.com/articles/Whitepapers/Common_Pitfalls.pdf
11. Every axis shows its unit and dollar basis in the title or axis label ("Net worth, today's dollars"); the x-axis shows age, not just calendar year, with year secondary. https://www.perceptualedge.com/articles/Whitepapers/Common_Pitfalls.pdf
12. Bar charts start at zero; line charts may not but must say so. Gridlines are light (or removed) and fewer than 6. https://www.edwardtufte.com/tufte/books_vdqi
13. Mark key life events on the timeline (retirement, Social Security start, home sale) with direct text annotations. https://www.edwardtufte.com/tufte/books_vdqi
14. Yearly cash-flow bars use one hue per category family (income vs spending), at most 5 to 6 categories, with "other" grouping the rest. https://m3.material.io/styles/color/roles
15. Every chart has a text equivalent: a one-sentence summary above it and a "Show table" link with the yearly numbers. https://www.w3.org/WAI/tutorials/images/complex/
16. Tooltips are optional extras; no information exists only in a hover tooltip. https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html

Levers and decisions
17. Each lever states the change and its effect in the same units as the headline ("Retire at 67 instead of 65: chance rises from 72% to 85%"). https://www.nngroup.com/articles/ten-usability-heuristics/
18. Levers are sorted by size of effect, largest first. https://www.perceptualedge.com/articles/Whitepapers/Common_Pitfalls.pdf

## 5. Conversational UI with structured proposals

Layout
1. The composer is always visible at the bottom of the conversation panel without scrolling, at every viewport, including while a reply is streaming. https://www.nngroup.com/articles/ai-chatbots-design-guidelines/
2. Assistant messages are left-aligned plain text (no bubble or a very light tint); user messages right-aligned in a tinted bubble; vertical gap between messages 16 to 24 px, between turns larger than within a turn. https://www.nngroup.com/articles/gestalt-proximity/
3. Message text max width about 65ch; the panel itself is at least 360 px wide on desktop and never narrower than the nav. https://practicaltypography.com/line-length.html
4. Ask one question per assistant turn; long multi-question turns get split. https://developers.google.com/assistant/conversation-design/write-sample-dialogs
5. The assistant's questions name the expected answer form ("About how much do you spend a month? A rough number is fine."). https://developers.google.com/assistant/conversation-design/welcome

Fact cards (proposed changes)
6. A fact card shows the field in plain words, the proposed value, and where it will go ("Income > Mary > Pension: $2,400 / month, starts age 65"). https://www.nngroup.com/articles/ten-usability-heuristics/ (visibility of system status)
7. When a card changes an existing value, show old and new together ("$2,000 -> $2,400"); never show only the new value. https://www.nngroup.com/articles/ten-usability-heuristics/
8. Each card has visible Accept and Edit actions (Edit opens the value inline), plus Dismiss; buttons are text-labelled, at least 44 px tall, primary Accept on the left. https://developer.apple.com/design/human-interface-guidelines/accessibility
9. Several cards from one turn are grouped with "Accept all (3)" and per-card controls; batch acceptance never hides which values were included. https://www.nngroup.com/articles/user-control-and-freedom/
10. Nothing changes the plan until the user accepts; pending cards look visibly different from accepted ones (accepted shows a check and "Added to plan"). https://www.nngroup.com/articles/ten-usability-heuristics/
11. After acceptance, the workspace shows what changed: the affected field or headline number briefly highlighted, and the headline change stated in the chat ("Chance your money lasts: 72% -> 78%"). https://www.nngroup.com/articles/ten-usability-heuristics/
12. Every accepted card can be undone from the card itself for the session, and all changes are visible in a change history. https://www.nngroup.com/articles/user-control-and-freedom/
13. Assumptions the assistant made (rather than facts the user stated) are marked "Assumed" with the reason, and are editable. https://www.nngroup.com/articles/explainable-ai/

Empty state, suggestions, trust
14. The first assistant message says in one or two sentences what it can help with and offers 3 to 4 suggested replies as buttons. https://www.nngroup.com/articles/ai-chatbots-design-guidelines/ and https://www.nngroup.com/articles/new-AI-users-onboarding/
15. After each answer, offer 2 to 3 short suggested replies that fit the current question (e.g. "Skip for now", "I'm not sure", a common answer); the free-text composer stays available. https://www.nngroup.com/articles/ai-chatbots-design-guidelines/
16. Always offer an "I'm not sure" path that records a reasonable default as Assumed, rather than blocking. https://developers.google.com/assistant/conversation-design/welcome
17. Show a progress indicator for long work ("Running 1,000 market scenarios...") and a visible stop control. https://www.nngroup.com/articles/progress-indicators/
18. State the local-first fact plainly near the composer or in the first message (where data lives, what leaves the machine). https://www.nngroup.com/articles/trustworthy-design/
19. The assistant never states a number the plan does not contain; numbers in chat link or point to their place in the workspace. https://www.nngroup.com/articles/explainable-ai/
20. New messages announce to screen readers via a polite live region; focus does not jump away from the composer. https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html

## 6. Accessibility and older adults

1. Body text 16 px minimum (18 px preferred), nothing interactive below 14 px; all sizes in rem so browser text settings apply. https://www.w3.org/WAI/older-users/ and https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html
2. The layout works at 200% browser zoom with no clipped text, and at 400% (320 CSS px) reflows to one column with no horizontal scroll except for charts and tables. https://www.w3.org/WAI/WCAG22/Understanding/reflow.html
3. Pointer targets are at least 24x24 CSS px with spacing (WCAG 2.2 AA floor); this product targets 44x44 px for all buttons, links in lists, and toggles. https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html and https://developer.apple.com/design/human-interface-guidelines/accessibility
4. Adjacent small targets (e.g. Change / Remove) are at least 8 px apart. https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
5. Every focusable element shows a focus ring at least 2 px thick with 3:1 contrast against adjacent colours, visible in every theme; outline: none without a replacement fails. https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html and https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html
6. A focused element is never hidden behind a sticky header, the composer, or the phone tab bar. https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html
7. Nothing is reachable only on hover: actions on list rows and chart details are visible or reachable by tap and keyboard. https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html
8. Icons that act alone (edit pencil, trash) carry a visible text label; icon-only buttons are not used for primary or destructive actions. A secondary action repeated on every item (copy a message, move a row) may be an icon alone when its accessible name and a hover title carry the word, and any result it reports is written in words. https://www.nngroup.com/articles/icon-usability/
9. Links and buttons look clickable at rest (colour plus underline for links, filled or outlined shape for buttons); no flat text acting as a button. https://www.nngroup.com/articles/clickable-elements/
10. Motion is limited to short (under 300 ms) state transitions; no auto-playing animation, and prefers-reduced-motion turns off non-essential animation including number count-ups. https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html
11. No time limits on any task; drafts survive leaving and returning. https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html
12. Language is plain: no finance jargon without an inline explanation ("withdrawal rate: how much you take out each year"). https://www.w3.org/WAI/older-users/ and https://www.gov.uk/guidance/content-design/writing-for-gov-uk
13. Keyboard order follows visual order: nav, conversation, workspace; a skip link jumps to each panel. https://www.w3.org/WAI/WCAG22/Understanding/bypass-blocks.html
14. Errors and confirmations are placed where the eye already is (next to the field or card), not only in a toast at a screen corner. https://www.nngroup.com/articles/usability-for-senior-citizens/

## 7. Responsive layout

1. Breakpoints: from 840 px show two panels (conversation and plan); under 840 px show one panel, switched by a two-sided Chat | Plan toggle along the bottom (the shown side filled, so it reads as one or the other and tapping Plan is how the chat closes). The plan's sections replace a separate topic nav. https://m3.material.io/foundations/layout/applying-layout and https://m3.material.io/foundations/adaptive-design/canonical-layouts
2. The plan (primary content) gets the most width: the conversation starts at 45% of the window (360 px floor; drag the visible handle between the panels, double-click it to reset), the plan takes the rest and never drops under 480 px. https://m3.material.io/foundations/layout/scaffold/panes
3. Each panel scrolls independently; the page itself does not scroll on desktop, and the composer and panel headers stay put. https://m3.material.io/foundations/layout/scaffold/panes
4. On phones, use a bottom tab bar of 3 to 4 labelled tabs (Chat, Plan, Details) with icon plus text, at least 48 px tall; never icons only. https://m3.material.io/components/navigation-bar/guidelines and https://www.nngroup.com/articles/icon-usability/
5. Switching tabs keeps scroll position and draft text in each tab. https://www.nngroup.com/articles/ten-usability-heuristics/ (user control and freedom)
6. When a fact card is accepted on a phone, a one-line confirmation stays in the chat with a "See in plan" link, instead of auto-switching tabs. https://www.nngroup.com/articles/user-control-and-freedom/
7. The layout choice (A or B) lives in the Settings menu on every screen size; it is a preference, not navigation. Layout B pins only the ring and the key numbers there, at most 30% of the screen, and the savings chart scrolls with the sections, so the sections stay reachable. https://m3.material.io/components/navigation-bar/guidelines
7. On phones, forms go full width with 16 px gutters, but fixed-width short fields (age, percent) keep their short width. https://baymard.com/blog/form-field-usability-matching-user-expectations
8. Wide tables (yearly cash flow, assumptions) scroll horizontally inside their own container with the first column pinned, or switch to stacked label/value rows. https://www.w3.org/WAI/WCAG22/Understanding/reflow.html
9. The phone keyboard never covers the focused input or the composer (test with the on-screen keyboard open). https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html
10. Charts on phones simplify (fewer ticks, direct labels kept) rather than shrink; minimum chart text stays 14 px. https://www.edwardtufte.com/tufte/books_vdqi

## Checklist

1. Every spacing value is on the 4/8 scale (4, 8, 12, 16, 24, 32, 48, 64).
2. Space inside groups is visibly smaller than space between groups.
3. All labels and inputs in a panel share one left edge.
4. Panel padding is 24 px desktop, 16 px phone, or more.
5. Body text is 16 px or larger; no text anywhere is below 14 px.
6. No more than 5 font sizes and 2 weights appear on screen.
7. Prose and chat message lines are no wider than about 75 characters.
8. Hierarchy reads correctly with borders turned off (size, weight, colour carry it).
9. No more than two levels of nested boxes.
10. Body text contrast is 7:1 (minimum 4.5:1); borders, icons and chart lines 3:1.
11. Colour never carries meaning alone.
12. Number columns use tabular figures and are right-aligned with right-aligned headers.
13. Future-dollar figures are labelled; unlabelled money means today's dollars.
14. Projections show no cents.
15. Every form label sits above its input and is always visible.
16. Forms are single column except one-value pairs.
17. Each input's width matches its expected answer (age and percent short, money medium).
18. Hint text sits between label and input, one sentence.
19. Money and percent fields show $ and % outside the editable text and accept common formats.
20. No type="number" fields.
21. Errors appear above the field, say how to fix it, and keep the user's input.
22. A failed submit shows a linked error summary.
23. Optional fields are marked "(optional)".
24. Rare fields are behind a named "More options" expander.
25. Entity lists show a summary list with Change/Remove per row and "Add another X" below.
26. Remove has confirmation or Undo.
27. Empty states say what goes here and show the Add action.
28. Save behaviour is single and visible ("Saved" status).
29. Dashboard shows 3 to 5 headline numbers, each with a plain label and a comparison.
30. Probability is shown as a percent plus "in X of 100 futures".
31. Projections show a central line plus at most two labelled bands.
32. Downside is described concretely, not as a percentile.
33. Chart series are directly labelled; no legend for 4 or fewer series.
34. Every axis states its unit and dollar basis; time axis shows age.
35. Every chart has a one-sentence summary and a table view.
36. No information is available only on hover.
37. Levers state their effect in the headline's units, largest first.
38. The chat composer is visible without scrolling at every width.
39. Each assistant turn asks one question.
40. Fact cards show field, destination, and old -> new value.
41. Fact cards have text-labelled Accept / Edit / Dismiss buttons at least 44 px tall.
42. Pending and accepted cards look different; nothing changes before Accept.
43. After Accept, the changed field and headline effect are shown.
44. Every accepted change can be undone.
45. Assistant-assumed values are marked "Assumed" and editable.
46. Empty chat shows scope and 3 to 4 suggested replies, including "I'm not sure".
47. All targets are 44x44 px (never under 24x24) with 8 px between neighbours.
48. Focus ring is visible on every control and never hidden by sticky UI or the keyboard.
49. Layout works at 200% zoom and reflows at 320 px wide.
50. Two panels from 840 px, labelled bottom tabs below 840 px; reduced-motion is respected.
