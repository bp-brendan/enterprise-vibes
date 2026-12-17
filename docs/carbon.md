# Carbon mode

Build pages that look and behave like IBM products. Carbon mode gives the studio, the AI assistant and your coding agents IBM's **Carbon Design System** components, and checks every page you save against Carbon's rules.

<sub>Carbon Web Components (`cds-*` tags), vendored into the app image and served at `/_carbon/<version>/` (currently v2.69.0). Nothing is loaded from a CDN.</sub>

---

## Turn it on

- **New deployment:** choose the **Carbon** flavor in the catalog. It is the Quickstart with `design_system = "carbon"` set for you.
- **Existing deployment:** in IBM Cloud Projects, open the configuration's advanced or hidden inputs, set `design_system = "carbon"`, then **Validate** and **Deploy**.

Choose how strict the check is with `design_enforcement`:

| `design_enforcement` | What happens when you save a page with problems |
| --- | --- |
| `report` (default) | The page is saved. The **Carbon check** lists errors and warnings with line numbers and a suggested fix: in the AI builder after an AI change, in **Upload** after an upload or a new page. |
| `enforce` | Pages with **errors** are not saved (the API returns `422`); warnings still save. Raw HTML controls that have a Carbon equivalent count as errors. |
| `off` | No checks. Templates and Carbon tools are still available. |

**⋮ → Security Posture** shows the mode.

## What you get in the studio

- **New page from Carbon template.** Four starter pages that pass the check with no errors:
  - `shell-dashboard`: dark app shell with header, side nav, KPI tiles, data table, progress indicator.
  - `form-page`: multi-section form with labelled inputs, combo box, radio group, toggle, button set and FAQ accordion.
  - `data-table`: sortable, filterable table with toolbar, tags, pagination and an "Add" modal.
  - `landing`: hero, feature tiles, pricing list, FAQ and footer links.
- **An AI assistant that knows Carbon.** For HTML files, watsonx.ai is given guidance for the components your request needs, starts from a template when the file is empty, and if its draft fails the check, gets one automatic repair attempt (this also counts against your monthly tokens). A change to a header, menu or footer that several pages share is made once and checked on every page it goes to; in `enforce` mode, if one of those pages fails, none is saved. You still review the diff before applying, or undo it after.

## What the check looks at

The same rules run on every save path: HTML and ZIP uploads, new pages from a template, the AI builder, and MCP or REST writes from agents. Restoring a version or resetting to the starter is never blocked.

- **Components:** unknown `cds-*` tags (with "did you mean" suggestions), Carbon components not included in this studio's bundle, self-closing or unclosed custom elements.
- **Attributes:** unknown or deprecated attributes, invalid values (for example a `kind` that doesn't exist), boolean attributes written as `="false"` (which still turns them on).
- **Structure:** required parents, ancestors, children and slots (for example table rows inside a table body).
- **Accessibility:** controls without a label or accessible name, images without `alt`, missing `lang` and viewport, duplicate ids, tabs pointing at missing panels.
- **Assets:** Carbon CSS and script loaded, as ES modules, from `/_carbon/<version>/`, at the right version, and with root-absolute paths (relative paths break under share links). Loading Carbon from an external CDN gives a warning.
- **Styling:** raw HTML controls where a Carbon component exists (`<button>` → `<cds-button>`), non-Carbon colours instead of tokens, non-IBM Plex fonts, and CSS that restyles a component's internals.

Very large pages are checked up to a size limit, with a warning that the rest wasn't checked.

## For coding agents (IBM Bob, Claude Code, Cursor, and others)

Five MCP tools are available in every mode, so an agent can design with Carbon before Carbon mode is even turned on:

| Tool | Use it to |
| --- | --- |
| `list_carbon_components` | See the vendored component families and the asset tags every page needs |
| `get_carbon_component` | Get one family's rules: when to use it, parents and children, required attributes, valid values, and a correct snippet |
| `validate_carbon` | Check HTML (a full page, or a fragment with `fragment: true`) with the rules used on save |
| `list_carbon_templates` / `get_carbon_template` | Fetch a starter page, write it with `write_file`, then edit it |

Suggested loop: `get_carbon_template` → edit → `validate_carbon` until there are no errors → `write_file`. In `enforce` mode a write with errors fails and saves nothing, and the error lists the problems. REST equivalents: `GET /api/carbon/templates[/<name>]` and `POST /api/carbon/validate`. See [`AGENTS.md`](../AGENTS.md) for connecting an agent.

## Known gaps

- **`cds-button type="submit"` does not submit its form on its own** (the real button lives in shadow DOM). The check warns about this. Add a small script that calls `form.requestSubmit()` when the button is clicked.
- **Exported pages need `/_carbon`.** **Export ZIP** contains your files, not Carbon's. A page that links `/_carbon/2.69.0/…` works in the studio, on share links and on the public site, but if you host the export elsewhere you must also serve those assets at the same path or point the tags at your own copy of Carbon. Uploading the ZIP into another Enterprise Vibes Clubhouse works as is.
- Only the Carbon components included in the bundle are available; the check names an included alternative when it can.
- The check is static: it reads your HTML and CSS but doesn't run the page, so it can't catch everything (for example content added later by scripts).
