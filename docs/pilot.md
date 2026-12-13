# Running the 30-day image check pilot

The question is whether a second image PR gives a team a reason to keep the check. Use the [sign-up thread format](showcase.md#try-the-check-for-30-days) and [read-only workflow](ci.md#0-zero-install-github-action). The [audit sample](audits/2026-12-13/growth.md#2-choose-teams-by-repeat-opportunity) explains why we start with documentation screenshots at target 90.

## First five teams

1. Invite teams with at least two PNG or JPEG PRs in the last month. Ask whether their site serves repository files directly. Prioritize frequent screenshot changes and small text that needs a human review.
2. Record the first five independent teams that opt in. Use one code per team. Keep the same denominator if a team stops or never replies. Additional repositories count as expansion within that team.
3. Start the clock on the first trial PR. Record setup failures, including cases where the workflow never runs. Ask a reviewer to find the savings, explain the exit status and compare an image without coaching. Note the time to the first useful comparison and where they get stuck.
4. Follow up after the next eligible PR and at day 30. Ask for a change they accepted, a change they rejected and why. If they want earlier warnings, have them run `npx oxlint-plugin-slimdeer --init` and try the suggested config. Record editor adoption separately.
5. Ask for permission before sharing names, screenshots, quotes or outcomes. Use voluntary replies or a public workflow the team points to. Keep the private tally outside the repository. The plugin sends no tracking events.

Offer the [one-screenshot guide](check-screenshots-in-pull-requests.md) to teams that want to try their own files first. Ask “Where did you find this?” once, optionally. Record the first channel they mention, even if they later return through a different link.

### Local rehearsal

From this checkout, run the following commands separately. The first exits 1 because it found savings. The second opens a local comparison.

```sh
node bin/slimdeer.js --check example --target 90
node bin/slimdeer.js --review example/src/assets/diagram.png --target 90 --open
```

The check reports three of six images and 223,670 bytes of potential savings with the bundled engine. The diagram's proposed file is 71,079 bytes, down from 247,698. The 509,372-byte hero image misses the target. The public [demo](https://lndgalante.github.io/oxlint-plugin-slimdeer/) uses Auto and shows a different result. [Image sources and licenses](../example/SOURCES.md)

Before inviting teams, verify a text-only PR, an eligible screenshot and an unreadable image on a disposable test branch. The first two jobs should pass with outputs 0 and 1 respectively. The incomplete run should fail with output 2. Check the annotation, summary and copied review command on the contributor branch.

## Private scorecard

Save a copy of the [blank five-team scorecard](../outputs/slimdeer-pilot-20261213/scorecard.xlsx) **outside this repository** before entering any data. Use one column per team and enter observations in the yellow cells. The sheet calculates follow-up dates, progress against both goals and the bytes saved on accepted changes. Record a failed setup even if nobody reached a comparison. The sheet suggests a next step. Check the reasons with the team before acting on it.

For a text-based alternative, copy this header into a private CSV with one row per team. Use a short code, a date in ISO format and numbers for counts. Leave unconfirmed values blank. Use zero only for a confirmed absence. Include the dates of follow-ups in private notes.

```csv
team,discovery_channel,start,version,target,min_saved_bytes,direct_delivery,first_check_completed,compared_without_help,minutes_to_review,minutes_to_decision,first_command,links_opened,correct_links,images_reviewed,images_accepted,day_30_status,later_image_prs,later_prs_checked,later_prs_with_findings,later_prs_with_merged_fix,accepted_file_bytes_before,accepted_file_bytes_after,second_contributor,editor_enabled,repositories,rejection_or_disable_reason
```

- **First session** starts when the reviewer opens the job summary. Record time to comparison and first keep or reject decision, which command they used, and the number of source links they checked. Ask them to verify that each line really shows the right screenshot. Record wrong links and missing references separately. A setup failure still counts against the five trials.
- **Day 30 status** can be enabled, disabled, local only, unknown or pending. Count enabled only when the team confirms it or you can verify the workflow still runs. Count a quiet month separately from a missing response.
- **Later PRs** exclude the trial PR, repeated pushes and reruns. A merged fix needs a finding that led to an accepted change. Count a PR with three fixes once.
- **Accepted bytes** sum the same files before and after merged changes. Keep CDN delivery, transfer measurements and potential savings separate. Record delays, false positives, skipped images and visible differences in notes.

Expand if at least three of five teams keep the check **and** a later PR leads to a merged fix. If the teams keep the workflow but see no later image PRs, extend observation and record the extra days. If eligible PRs keep producing rejected findings, investigate those images and their delivery path. If fewer than four of five reviewers get to the first comparison unaided within five minutes, fix the first confusing step before inviting more teams.

## What to try next

- For a long list, offer **Review the biggest three**. Ask what else the reviewer would have kept from the full list. Compare time to the first decision and bytes accepted with reviewers who chose the longer command. With five teams these observations guide interviews, without establishing causality.
- If a team reports noise, try `min-saved-bytes: "32768"` with the same target and percent threshold on a previous PR. Check which entire PRs disappear before changing the workflow. Leave the default in place for the other trials.
- If reviewers return, offer [ESLint setup](../packages/eslint-plugin-slimdeer/README.md) or [Oxlint setup](../README.md#quick-start-with-oxlint). For an agency, try the [agent skill](../skills/oxlint-plugin-slimdeer/SKILL.md) on one repository with human approval before writing. Record a second repository as expansion within that agency. Never publish a client's files or figures without permission.
- Before a Marketplace listing, check [GitHub's requirements](https://docs.github.com/en/actions/how-tos/create-and-publish-actions/publish-in-github-marketplace). This public repository has one root `action.yml` and also distributes the linter, CLI and examples. GitHub asks for an Action-focused repository. Verify the unique listing name and owner's agreement first. If reviewers actually return, evaluate a separate distribution repository pinned to the same tested engine. Keep the existing Action path working.

## Release discussion draft

> Which screenshot did you decide to leave alone?
>
> In our example a diagram went from 248 kB to a 71 kB preview. A larger image missed the same quality target. Try [one screenshot from a recent PR](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/check-screenshots-in-pull-requests.md). What made you accept or reject the smaller file? A reason is enough. Please leave out private screenshots and paths.

## Invitation drafts

Share the [30-second walkthrough](https://raw.githubusercontent.com/lndgalante/oxlint-plugin-slimdeer/v0.7.0/docs/images/screenshot-review.mp4), the [English clip](https://raw.githubusercontent.com/lndgalante/oxlint-plugin-slimdeer/v0.7.0/docs/images/slimdeer-0.7.0-en.mp4) or the [Spanish clip](https://raw.githubusercontent.com/lndgalante/oxlint-plugin-slimdeer/v0.7.0/docs/images/slimdeer-0.7.0-es.mp4) or show the [diagram](../example/src/assets/diagram.png) locally at 100%, the proposed 71 kB file at the same zoom, and the job summary. Use the public-domain example. Keep any team's images out of a recording unless they agreed to share them.

**Español**

> Che, alguien mantiene un sitio de docs y sube capturas seguido?
>
> Busco 5 equipos para probar Slimdeer por 30 días. Te avisa en el PR cuánto podrías ahorrar con cada PNG o JPG. No toca las imágenes.
>
> Me interesa saber qué cambios terminan mergeando.

**English**

> Do you review screenshots for a docs site?
>
> I'm looking for 5 teams to try Slimdeer for 30 days. It shows how much smaller each PNG or JPG could be on a PR and leaves the files alone.
>
> I'd love to hear which changes you end up merging.

Link the [pilot sign-up](https://github.com/lndgalante/oxlint-plugin-slimdeer/discussions/new?category=ideas&title=30-day%20image%20check%20pilot) in a reply with the read-only command `npx oxlint-plugin-slimdeer --check --target 90`.
