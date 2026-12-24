---
name: Obsidian Tasks Guide
description: Helps mark tasks done (with the next occurrence of a recurring task) and write Tasks queries, task notation, recurring schedules, filters, sorting and groups.
trigger_keywords: [tasks, to-do, todo, to-do list, checkbox, recurring schedule, recurring task, due date, remaining tasks, overdue tasks, mark complete, mark as done]
applies_to: [markdown]
preferred-tools:
  - plg__verbex-tasks-bridge__toggle_done
  - plg__verbex-tasks-bridge__check_note_queries
required-plugins: [verbex-tasks-bridge, obsidian-tasks-plugin]
---

Apply this skill when the user asks about writing Tasks plugin queries, task notation, recurring schedules, or filtering, sorting, and grouping.

## Tasks overview

Tasks is a plugin that collects, filters, and displays checkboxes (`- [ ]`) across the whole Obsidian vault. It adds emoji-based date, priority, and recurrence information to the task text, and renders dynamic task lists from code block queries.

## Task notation

```markdown
- [ ] Task title 🔺 📅 2026-06-30 🔁 every week ⏳ 2026-06-18 ✅ 2026-06-15
```

| Emoji | Meaning | Example |
|--------|------|------|
| 🔺 | Highest priority | |
| ⏫ | High | |
| 🔼 | Medium | |
| 🔽 | Low | |
| ⏬ | Lowest | |
| 📅 | Due date (due) | `📅 2026-06-30` |
| ⏳ | Scheduled date (scheduled) | `⏳ 2026-06-18` |
| 🛫 | Start date (start) | `🛫 2026-06-15` |
| 🔁 | Recurrence (recurrence) | `🔁 every week` |
| ✅ | Done date (done) | `✅ 2026-06-15` |
| ❌ | Cancelled date (cancelled) | `❌ 2026-06-15` |
| 🆔 | Task ID | `🆔 abc123` |
| ⛔ | Depends-on ID | `⛔ abc123` |

## Task status symbols

The table below is an example of a common setup. In Tasks the user can change status symbols and types, so check the actual vault's settings and the source text.

| Symbol | Meaning |
|------|------|
| `- [ ]` | Not done |
| `- [x]` | Done |
| `- [-]` | Cancelled |
| `- [/]` | In progress |
| `- [>]` | Forwarded |

## Recurrence expressions (`🔁`)

| Expression | Meaning |
|------|------|
| `every day` | Every day |
| `every week` | Every week (same weekday) |
| `every month` | Every month (same day of the month) |
| `every year` | Every year |
| `every 2 weeks` | Every other week |
| `every weekday` | Every weekday |
| `every monday` | Every Monday |
| `every month on the 1st` | The 1st of every month |
| `when done` | N period after completion (for example `every week when done`) |

## Tasks query code block

````markdown
```tasks
filter conditions
sorting
grouping
display settings
```
````

## Main filters

### Date filters

```
due today
due before today
due after 2026-06-30
due this week
no due date
has due date
scheduled today
scheduled before today
starts today or before
done today
```

### Status filters

```
not done
done
is cancelled
```

### Priority filters

```
priority is highest
priority is high
priority is medium
priority is low or lowest
priority is not none
```

### Text and path filters

```
description includes keyword
description does not include keyword
path includes Projects/
path does not include Archive
filename includes meeting notes
tag includes #important
tags do not include #done
heading includes Today's goals
```

### Date ranges

```
due date is before 2026-07-01
due date is on or after 2026-06-01
due date is between 2026-06-01 and 2026-06-30
```

## Sorting (`sort by`)

```
sort by due
sort by priority
sort by scheduled
sort by done
sort by path
sort by description
sort by created reverse
```

Compound sorting: list several lines and they are applied in order.

```
sort by priority reverse
sort by due
sort by description
```

## Grouping (`group by`)

```
group by due
group by priority
group by path
group by folder
group by filename
group by heading
group by status
group by tags
group by recurrence
```

There is no `owner` group. `group by function` uses JavaScript, which is off by default. When Dataview is on, use a Dataview `TASK … WHERE !completed GROUP BY outlinks[0]` block to group by a person linked in task text.

## Display settings

```
limit 20                   // maximum number shown
short mode                 // hide dates and emoji
show urgency               // show the urgency score
hide task count            // hide the result count
hide due date              // hide the due date
hide priority              // hide the priority
show edit button           // show the edit button
explain                    // debug output of how the query is interpreted
```

## Query examples

### Tasks due today

````markdown
```tasks
not done
due today
sort by priority reverse
sort by description
```
````

### This week's schedule

````markdown
```tasks
not done
due this week
group by due
sort by priority reverse
```
````

### Unfinished tasks by project

````markdown
```tasks
not done
path includes Projects
group by path
sort by priority reverse
sort by due
limit 50
```
````

### All high-priority tasks

````markdown
```tasks
not done
priority is high
sort by due
sort by path
```
````

### Overdue tasks

````markdown
```tasks
not done
due before today
sort by due
group by path
```
````

## Guidelines for writing tasks

- **Due date required**: Add `📅 YYYY-MM-DD` to every task that needs tracking.
- **Use priority sparingly**: If every task gets a high priority, priority loses its meaning. Set High or above on no more than 20% of all tasks.
- **Make recurrence explicit**: Write a specific expression such as `every monday` rather than one with an unclear reference point such as `every week`.
- **Separate query files**: Keep dashboard queries together in a separate file (for example `📋 Dashboard.md`).
- **Consistent tags**: Use project and context tags (`#work`, `#home`) consistently, or tag filters will not work.

## Response format

When the request is to create or change a note, save the query in that note with a file tool and do not repeat the block in the answer. When you only show a query in the chat, wrap it in a `<verbex_block>` tag and add a one-line description of which tasks it shows. When inserting into an existing file, set the `filename` attribute:

<verbex_block filename="path/file.md" language="markdown">
> Shows unfinished tasks that are due today or overdue, in priority order.

```tasks
not done
due on or before today
sort by priority reverse
sort by due
group by path
```
</verbex_block>

## Actual execution and results

After saving a note with a `tasks` code block, check it with `check_note_queries` when available and correct the reported line.

Use `plg__verbex-tasks-bridge__toggle_done` only when it is actually exposed in the current request's definitions. Distinguish between installation, approval, the Tasks plugin being enabled, and tool selection. The result this tool returns for a normal or recurring task is only a computation, not a completed file edit (the note is not changed). Compare the returned line(s) with the source text, then apply them with the host's file edit tool by submitting an edit that replaces exactly that one original line, so it goes through the user's Diff approval; for a recurring task, check both returned lines (the completed line and the next occurrence). When the tool is absent or returns an error (for example `TASKS_DISABLED`), do not say you completed the task yourself. Pass `line` copied exactly from the note.


## Listing remaining to-dos

Confirm the target folder, the period, and the criteria for done status, then list the checkbox/Tasks items together with their source paths. Separate overdue items, items with a due date, and items with no due date, and do not guess an owner, due date, or priority that is not in the source text. For recurring tasks, separate past occurrences that are done from occurrences that still remain.

A Tasks query is a way to show checkbox-based items. Do not claim that you also found work described in ordinary prose, attached documents, or unindexed files. If the user asks you to include such material, check it separately with the available search and document-reading tools, and report the search scope together with the material you could not access. If you only wrote a query, do not call it an actual lookup result or a complete result for the whole Vault.

`plg__verbex-tasks-bridge__toggle_done` is not a tool for listing tasks. If Verbex Dataview Bridge is available, you can look over checkbox candidates with a DQL `TASK` query through `plg__verbex-dataview-bridge__query`. Use `GROUP BY file.link` to show the sources, and check the source text. If the Dataview result is truncated or fails, do not report it as the complete result. Tasks and Dataview may interpret status and dates differently, so check recurrence, cancellation, and done dates against the source text.

Do not conclude that everything returned by Dataview's `WHERE !completed` is remaining work. In a confirmed case with Dataview 0.5.68, `[-]` cancelled, `[/]` in progress, and `[>]` forwarded are also included in this result. For example, `TASK FROM "Projects" WHERE status = " " GROUP BY file.link` finds only the blank status and can miss other unfinished statuses such as in progress and forwarded. Check the candidates for each status, separate remaining, in-progress, forwarded, and cancelled items according to the vault's Tasks settings and the source text, and leave symbols whose meaning you cannot determine as unconfirmed. Do not arbitrarily count done items that have no done date toward the year's completed work.
