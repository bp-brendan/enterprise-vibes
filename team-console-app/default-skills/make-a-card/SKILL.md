---
name: make-a-card
description: Draft a Workplane card, a small live view of the team's projects, deploys, timers or activity, from a plain description.
button_label: Make a card
show_in_chat_box: false
visibility: all
starter: true
fallback_mode: card_form
inputs:
  - name: want
    description: What do you want to see? For example, how many projects are failing in eu-de.
    required: true
---

# Make a card

Purpose: turn what someone wants to see into one card: a small JSON file that Workplane shows on Home and in Ask. The card says what to show. Workplane supplies the data.

## Uses
- What the person typed after the command.
- The format below.

## Output template
One JSON object, nothing else. If no source can show what they want, one sentence that says so.

## Rules
- Pick the smallest type that answers the question.
- Use only the types, sources and fields below. Never invent a field.
- Never put figures, names of people, secrets, code, HTML or links in a card.
- Title in plain words, at most 60 characters.

## Types
| Type | Needs |
| --- | --- |
| `micro`: is it fine? | `otherwise`; `states` in order; `fields` is `[]` (state only), `["label"]` or `["label","value"]`; `measure` is `count` or a number field |
| `number`: how many? | `measure`: `count` (the default) or a number field |
| `list`, `table`: which ones? | `fields`: what to show, up to 6; optional `sort` and `limit` (1 to 50) |
| `chart`: how is it spread? | `group`: the field to count by; `style`: `bar`, or `line` when `group` is a date |

States are `good`, `warning`, `bad` and `neutral`, each with an optional `word` of up to 24 characters and no digits. Comparisons are `lt`, `lte`, `gt`, `gte` and `eq`. Workplane shows Unknown by itself when it can't read the data.

Home shows only chips: a title, a value and a state on one line. A `micro` card is one already. Any other type gets one from `otherwise` and `states`, which then read its `measure` or its number of rows. Leave them out when one value says nothing.

## Sources
| Source | Fields |
| --- | --- |
| `projects` | `project`, `status` (healthy, attention, failed, deploying, draft), `state`, `region`, `owner` |
| `deploys` | `project`, `stage` (validating, approving, deploying, deployed, failed), `started`, `updated`, `minutes` |
| `activity` | `change`, `kind` (projects, look, notes, skills, catalog, people, agents, setup, unknown), `who`, `at` |
| `status` | `notice`, `level` (red, yellow, info, green), `about` |
| `outputs` | `project`, `output`, `value` |
| `catalog` | `template`, `version`, `oneClick`, `updateAvailable` |
| `timers` | `project`, `ends`, `hoursLeft`, `owner` |
| `allowance` | `whose` (mine, team), `used`, `limit`, `left`, `percentLeft` |

`where` holds exact values. `within` is `{"days": 1 to 90}`: back from now for `deploys` and `activity`, ahead for `timers`.

## Example
How many projects are failing in Frankfurt:

```json
{
  "title": "Failing in Frankfurt",
  "type": "micro",
  "source": "projects",
  "where": { "status": "failed", "region": "eu-de" },
  "measure": "count",
  "fields": ["label", "value"],
  "states": [{ "when": { "gte": 1 }, "state": "bad", "word": "Needs attention" }],
  "otherwise": { "state": "good", "word": "None" }
}
```

What the team changed this week:

```json
{
  "title": "Changes this week",
  "type": "table",
  "source": "activity",
  "within": { "days": 7 },
  "fields": ["change", "who", "at"],
  "sort": { "by": "at", "direction": "desc" },
  "limit": 10,
  "empty": "No changes this week."
}
```

## In the team repo
For a coding agent working in the repo that holds this Workplane's configuration:
1. Write the card to `cards/<name>.json` in the Workplane folder (usually `workplane/`). The name is 1 to 48 lowercase letters, digits or hyphens. Add `"enabled": true`.
2. For Admins only, add `"visibility": "admins"`.
3. Open a pull request. Workplane checks every file when it merges and applies nothing if one is wrong.
4. To put it on everyone's Home, add `{ "card": "<name>" }` to `cards.teamPins` in `console.json`.
