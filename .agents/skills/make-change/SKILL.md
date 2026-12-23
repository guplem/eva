---
name: make-change
description: Make any change to this repository, from a chat request or a GitHub issue: issue, branch, red-green TDD, sub-agent review and a merged PR, sized to the change. Use for every request to add, fix, change or remove code, docs or config, however small. With no input, pick the oldest open issue. Not for questions.
---

# Make a change

## Scope

Follow this skill for every change to this repository: code, tests, docs or config. This includes a request in the chat and a change of one word. Only the person can tell you to skip it.

## Size the work

- **A small change** touches one module and has no open decision, such as a text fix or a small bug. Skip steps 2 to 4: write no plan and fill no gaps. In step 6, start 1 review sub-agent. Skip step 7.
- **Any other change** follows every step.

A small change skips only the steps and reviewers that its line above names. Do every other step, including step 9 when it applies. Follow the whole `create-issue` skill, including its review with sub-agents.

Every change, small or not, gets an issue, its own branch, a failing test first when code changes, a commit, a PR and auto-merge.

## Pick the issue

- **An issue number or link:** implement that issue. If the link points to another repository, work in that repository.
- **A request in the chat:** that request is the task. Find or create its issue with the `create-issue` skill, then continue.
- **An issue description:** find the open issue that matches it. If none exists, create one with the `create-issue` skill.
- **No input:** take the oldest open issue that has none of the labels `waiting-for-human-check`, `auto-developing` and `requires-human-intervention`.

Add the `auto-developing` label to the issue, and assign yourself. Do the same for the PR when you open it.

## Steps

0. **Create the issue branch.** Name it `<issue-number>-<short-name>`, such as `42-fix-login`. Create it from the default branch, and switch to it. Keep the current branch only when it already is the branch of this issue. The default branch and a generic branch, such as one that a tool named, are not.
1. **Understand the motivation.** Find why the reporter wants the change, and where it fits in the project goals and the architecture.
2. **Write a plan** in `docs/plans/<name>.md`. List each gap: a missing fact or an open decision. Push the plan as the first commit of a draft PR.
3. **Fill the gaps.** For each gap, start 3 sub-agents: 2 mid-tier and 1 top-tier. A top-tier sub-agent uses a strong general model of your own vendor, such as Claude Opus or GPT Sol, not a special top model such as Claude Fable or GPT Astra. A mid-tier sub-agent uses a mid-size model of that vendor. Each looks for an obvious answer: a rule in `AGENTS.md`, a pattern in the code, a past decision, or a similar solved case. Write the decisions in the plan.
4. **Stop and ask the person** when a gap that matters has no clear answer. Write the answer in the plan.
5. **Implement the plan,** or the issue when you wrote no plan, with red-green TDD. Make one commit for each feature or module. Follow the `write-commit` skill.
6. **Review the work.** Start 5 sub-agents (3 mid-tier, 2 top-tier). Each looks for real errors, or for a clear mismatch with the plan or the issue, the architecture or the project rules. Fix each finding that is valid.
7. **Review again.** Start 3 new sub-agents (2 mid-tier, 1 top-tier). Give them the findings that you rejected, with your reasons. They raise a rejected finding again only with new evidence. They also look for new problems. Fix each finding that is valid.
8. **Prepare the PR.** Delete the plan file, if you wrote one: the branch history keeps it. Write what changed, why, and the effects, with links to the related issues. Mark the PR as ready for review. When you wrote no plan, no draft PR exists yet: open the PR now.
9. **Show the change to the user interface.** Do this step when a capture of a screen on `origin/main` and a capture on the PR branch would look different: the PR adds or removes a screen, or changes its layout, its style or its parts. Skip it when no screen looks different, such as a change to logic, tests or docs. Skip it also for a change of a few words. The section [Before and after captures](#before-and-after-captures) gives the steps. When a changed screen is a page of the EVE design guide, also update its captures in the PR: `docs/design/eve/README.md` says when and how.
10. **Turn on auto-merge.** First, make sure that the PR description has the captures of step 9. Without them, write in the description why step 9 does not apply, or why the captures failed. A merged PR cannot get its captures in time for review. Update a branch that is behind `main` once, so the checks run on the newest code. Then turn on auto-merge. Do not update the branch again when other PRs merge. Never bypass the merge ruleset, for example with an admin merge.
11. **Watch the PR until it merges or closes, or only the approval of a person is missing.** Do not end your work while the PR is open and has a problem that you can fix. Wait for the checks to finish, for example with `gh pr checks <number> --watch`. Then look at the whole PR:
    - **A red check:** find the cause in the log. When the cause is outside this PR, look for a fix on `main`. If `main` has the fix, merge `main` into the PR branch: this is the one reason to update the branch again. Otherwise, fix the cause in this PR. Treat a flaky test as a bug: make it reliable. Push, and watch again. Run a job again only when it stopped before its steps ran, such as a lost runner.
    - **A merge conflict:** merge the default branch into the PR branch, and resolve the conflict as [Merge conflicts](#merge-conflicts) says. Push, and watch again.
    - **A review comment:** fix it and push. Ask the person first when the comment changes the scope of the issue.
12. **Clean up.** Remove the `auto-developing` label from the issue and the PR when the PR merges or closes. When the PR waits for a person, remove the label before you stop: you no longer work on it.

## Merge conflicts

The checks can pass after you delete the work of another person or agent, because its tests are gone too. So keep the work of both sides:

- **Learn what the other side wanted** before you resolve a conflict. Read the commit that changed those lines, its PR and its issue.
- **Keep what both sides wanted.** Never take one side of a whole file. Never delete a feature, a test or a sentence only to end a conflict.
- **When both cannot be true,** follow the project goals. If the goals do not decide, keep what the default branch does, and write the open point in the PR description. When this drops a change that the issue asks for, turn off auto-merge before you push, and ask the person.
- **Generate each lock file and generated file again** from the merged sources. Do not edit it by hand.
- **Look for a break that git does not show,** such as two features that use the same key, or a new call to a function that the other side renamed.
- **Run every check again** on the merged code before you push. Never skip a test or weaken a limit to make a check pass.

## Before and after captures

- Capture each changed screen on `origin/main` and on the PR branch. If the repository has a way to take captures, use it. Capture only example data, never a person's real data.
- Take both captures with the capture script of the PR branch, so that both show the same screen. When the steps need the new screen, they fail on `origin/main`. Then capture the nearest screen that exists, and say so in the PR.
- In Eva, "Captures" in `src/frontends/web/AGENTS.md` gives the steps: a scene for a screen behind a tap, and a demo of `origin/main` for the "before" capture.
- Put the captures in the PR description, before and after side by side. If the repository has a command for this, use it.
- In Eva, run `bun run pr-picture <PR number> "<caption>" <new capture> --before=<old capture>` once for each view that shows the change. Leave out `--before` only when no screen of `origin/main` is near enough to compare. In the caption, name the view and what to look at, such as `Settings, phone: the new button`. A second run with the same caption replaces that picture.
- Without such a command, commit the captures to one lasting branch, `captures`, in the folder `pr-<number>/`. If the branch does not exist, create it with no history. If another agent pushed first, fetch the branch and add your files to its new tip. Give each file a short name: some cloud sessions break an image link with a long one. Link each image by its commit, so that the link keeps working: `https://github.com/<owner>/<repo>/blob/<sha>/<path>?raw=true`.
- The branch `captures` is permanent. Never merge or delete it. Never force a push to it. Do not open a PR from it.
- When a capture fails, find the cause and fix it. Never skip a capture silently. When you cannot fix it, write the cause in the PR description and tell the person. Then turn on auto-merge.
