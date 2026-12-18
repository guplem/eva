# Projects

A project is work that leaves something built: an app, a book, a building, or one of Eva's specialists.

**Name:** each project is a folder `Projects/YYYY-MM-DD-HHmm-name/`, named after the local date and time when it is created, which never change. When only the day is known, such as for an old project, the folder is `Projects/YYYY-MM-DD-name/`. `name` is lowercase, with hyphens. The main file is `AGENTS.md`, and it starts with YAML front matter:

```yaml
---
created: 2026-01-31T09:15+01:00 # the folder's date and time, with the offset from UTC
status: active # active, paused or closed
in-use: true # optional: the person uses the project now
closed: # YYYY-MM-DD, when the status becomes closed
objective: The app plans a full week with no manual step. # optional, one line
deadline: { date: 2026-06-15, cost: The demo day passes } # optional
type: software # general, software or specialist. No type means general
summary: A web app that plans the meals of the week. # one line
repos:
  - https://github.com/example/example-app
result: https://example.com/meal-planner # optional: where to use the result
task-app-list: https://example.com/lists/example-app # optional: the project's list in the task app
---
```

- **`created`** is the moment when the project was created, and the work started. It has the date and time of the folder name. When only the day is known, it is that day, such as `2013-07-31`. When the work started much later, say so in the text.
- **`status`** is the work on the project: `active` while the person works on it, `paused` while the work stops, and `closed` when it ends.
- **`in-use: true`** says that the person uses the project now, whatever its status: a tool that they still build and use every day, or a finished one. Leave the key out when the person does not use the project.
- **`closed`** is the day the work ended. Set it in the same change that sets `status: closed`. Ask the person whether the work ended today or on another day. Remove it when the work starts again.
- **`objective`** says in one line when the project is done. Leave it out for a project that never ends. When the objective is reached, propose to close the project, and ask whether the person keeps using it.
- **`deadline`** has the shape and meaning of the `deadline` of `Life/Cases/AGENTS.md`: a date that someone else set, where missing it costs something. Leave it out when nothing is lost by waiting. Eva's `due-soon` schedule warns of it, as the rule "A near due day" of the root `AGENTS.md` says.
- **`repos`** lists the address of each repository that `git clone` accepts, such as `https://github.com/example/example-app`. Never list a link to a folder or a branch, such as `.../tree/main/web`: Eva cannot clone it. When the code is one folder of a shared repository, list the repository, and name the folder in the text.
- **`result`** is the one address where the person uses the result: a website, a download or a page in an app store. Leave it out when the result has no address. Put other addresses in the _Links_ section.
- **`task-app-list`** is the web link to the project's own list in the task app. Leave it out when the project has none.

**The text under the front matter** starts with a paragraph that describes the project. Two sections can follow it, each only when it has content:

- **`## Work and achievements`:** one to three lines for a CV, with no dates. They say what the person built or achieved.
- **`## Links`:** each other address of the project, one per line, with a short label, such as `- Demo video: https://example.com/demo`.

**The types:**

- **General:** a folder of notes and files, such as plans, reference photos or drafts: building a house, a scale model, a book.
- **Software:** work in repositories. The text names the repository to read first. Each repository's own `AGENTS.md` holds the rules for its code.
- **Specialist:** a chat with its own rules and memory, such as a gym coach. The text under the front matter holds its rules.

**Beside `AGENTS.md`:** the project's notes, loose. Create a subfolder, such as `Meetings/`, only when many notes of one kind exist. `repos/` holds the clones of its repositories. Git ignores them. Never edit a clone as part of note work.

**Things still to do for a project,** such as a task, a habit, a reminder or an idea, go to its list in the task app when `task-app-list` names one. Otherwise, they go where the root `AGENTS.md` sends them. A reminder at a fixed moment always goes to the reminder app. The work on a repository's code goes where that repository's own `AGENTS.md` says, such as its GitHub issues.

**Closing:** set `status: closed` and `closed`. Never move or rename the folder.
