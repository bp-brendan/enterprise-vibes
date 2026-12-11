// HAND-AUTHORED Carbon composition + usage rules for the core components.
// Every tag and attribute named here is checked against components.json by test/carbon/rules.test.js,
// so this file can never invent a tag. Snippets are validated with zero errors by the same test.
//
// Rule fields (per tag):
//   parents   : allowed DIRECT parent tags (element names). Omitted = anywhere.
//   ancestors : must be somewhere inside one of these tags. Omitted = no constraint.
//   children  : tags that must appear somewhere inside (each entry: tag, or [alternatives]).
//   name      : accessible-name sources; at least one must be present:
//               'attr:<name>' (non-empty attribute), 'slot:<name>' (child with slot=<name>),
//               'child:<tag>' (descendant element), 'text' (text content)
//   required  : attributes that must be present and non-empty (error).
//   recommended: attributes that should be present (warn).
//   slot      : the slot attribute value this element must carry (e.g. slot="title").
//   enums     : enum overrides where the generated manifest types an attribute as a plain string.
import { ASSET_TAGS_HTML, CARBON_VERSION, CSS_HREF, JS_SRC } from './manifest.js';

export const FAMILIES = [
  {
    id: 'ui-shell-header',
    title: 'UI shell — header',
    useWhen:
      'Top-level product chrome for any app/dashboard page: product name, primary navigation links and global actions. One per page, first element in <body>.',
    avoidWhen: 'Marketing one-pagers with no navigation (a plain heading is fine).',
    keywords: ['header', 'navbar', 'nav bar', 'navigation', 'top bar', 'app bar', 'shell', 'menu', 'dashboard', 'product name', 'logo'],
    tags: {
      'cds-header': {
        name: ['attr:aria-label'],
        children: ['cds-header-name']
      },
      'cds-header-menu-button': {
        parents: ['cds-header'],
        required: ['button-label-active', 'button-label-inactive']
      },
      'cds-header-name': { parents: ['cds-header'], name: ['text'], recommended: ['href'] },
      'cds-header-nav': { parents: ['cds-header'], required: ['menu-bar-label'] },
      'cds-header-nav-item': { parents: ['cds-header-nav'], name: ['text'], required: ['href'] },
      'cds-header-menu': { parents: ['cds-header-nav'], required: ['menu-label', 'trigger-content'] },
      'cds-header-menu-item': { parents: ['cds-header-menu'], name: ['text'], required: ['href'] },
      'cds-header-global-action': {
        ancestors: ['cds-header'],
        name: ['attr:aria-label', 'attr:tooltip-text'],
        notes: 'Icon-only: put a 20px Carbon SVG icon inside with slot="icon" and give it aria-label/tooltip-text. Wrap global actions in <div class="cds--header__global">.'
      },
      'cds-header-panel': { ancestors: ['cds-header'], recommended: ['id', 'aria-label'] }
    },
    snippet: `<cds-header aria-label="Acme Insights">
  <cds-header-menu-button button-label-active="Close menu" button-label-inactive="Open menu"></cds-header-menu-button>
  <cds-header-name href="./" prefix="Acme">Insights</cds-header-name>
  <cds-header-nav menu-bar-label="Acme Insights">
    <cds-header-nav-item href="./">Overview</cds-header-nav-item>
    <cds-header-nav-item href="reports">Reports</cds-header-nav-item>
    <cds-header-menu menu-label="Settings" trigger-content="Settings">
      <cds-header-menu-item href="settings">General</cds-header-menu-item>
      <cds-header-menu-item href="billing">Billing</cds-header-menu-item>
    </cds-header-menu>
  </cds-header-nav>
</cds-header>`
  },
  {
    id: 'ui-shell-side-nav',
    title: 'UI shell — side navigation',
    useWhen:
      'Secondary/section navigation for multi-page apps and dashboards. Place right after <cds-header>; pair with <cds-header-menu-button> so it collapses on small screens.',
    avoidWhen: 'Fewer than ~4 destinations (use header nav items instead).',
    keywords: ['sidebar', 'side nav', 'side navigation', 'left nav', 'drawer', 'sections', 'dashboard', 'admin'],
    tags: {
      'cds-side-nav': { name: ['attr:aria-label'], children: ['cds-side-nav-items'], recommended: ['collapse-mode'] },
      'cds-side-nav-items': { parents: ['cds-side-nav'] },
      'cds-side-nav-link': { parents: ['cds-side-nav-items'], name: ['text'], required: ['href'] },
      'cds-side-nav-menu': { parents: ['cds-side-nav-items'], required: ['title'], children: ['cds-side-nav-menu-item'] },
      'cds-side-nav-menu-item': { parents: ['cds-side-nav-menu'], name: ['text'], required: ['href'] },
      'cds-side-nav-divider': { parents: ['cds-side-nav-items'] }
    },
    snippet: `<cds-side-nav aria-label="Side navigation" collapse-mode="responsive">
  <cds-side-nav-items>
    <cds-side-nav-link href="./" active>Dashboard</cds-side-nav-link>
    <cds-side-nav-menu title="Reports">
      <cds-side-nav-menu-item href="reports/monthly">Monthly</cds-side-nav-menu-item>
      <cds-side-nav-menu-item href="reports/annual">Annual</cds-side-nav-menu-item>
    </cds-side-nav-menu>
    <cds-side-nav-divider></cds-side-nav-divider>
    <cds-side-nav-link href="settings">Settings</cds-side-nav-link>
  </cds-side-nav-items>
</cds-side-nav>`
  },
  {
    id: 'button',
    title: 'Button',
    useWhen:
      'Any action (submit, save, open a modal, start a flow). One primary button per area; secondary/tertiary/ghost for lesser actions; danger for destructive ones. Use cds-button-set for side-by-side actions.',
    avoidWhen: 'Navigation to another page (use cds-link, or cds-button with href only for call-to-action).',
    keywords: ['button', 'action', 'submit', 'save', 'cancel', 'cta', 'call to action', 'click', 'delete', 'confirm'],
    tags: {
      'cds-button': {
        name: ['text', 'attr:aria-label', 'attr:tooltip-text'],
        enums: { size: ['xs', 'sm', 'md', 'lg', 'xl', '2xl'] }
      },
      'cds-button-set': { children: ['cds-button'] }
    },
    snippet: `<cds-button-set>
  <cds-button kind="secondary">Cancel</cds-button>
  <cds-button kind="primary" type="submit">Save changes</cds-button>
</cds-button-set>`
  },
  {
    id: 'icon-button',
    title: 'Icon button',
    useWhen: 'Compact icon-only actions in toolbars; always give a tooltip label.',
    keywords: ['icon button', 'icon', 'toolbar action', 'overflow'],
    tags: {
      'cds-icon-button': { name: ['attr:aria-label', 'slot:tooltip-content'], enums: { size: ['sm', 'md', 'lg'] } }
    },
    snippet: `<cds-icon-button kind="ghost" aria-label="Refresh">
  <svg slot="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="16" height="16" aria-hidden="true"><path d="M12 10H6.78A11 11 0 0 1 27 16h2A13 13 0 0 0 6 7.68V4H4v8h8zM20 22h5.22A11 11 0 0 1 5 16H3a13 13 0 0 0 23 8.32V28h2v-8h-8z"/></svg>
  <span slot="tooltip-content">Refresh</span>
</cds-icon-button>`
  },
  {
    id: 'link',
    title: 'Link',
    useWhen: 'Navigation to another page or resource, including inline links in body text (add inline).',
    avoidWhen: 'Triggering an in-page action (use cds-button).',
    keywords: ['link', 'href', 'anchor', 'learn more', 'read more', 'url'],
    tags: { 'cds-link': { name: ['text', 'attr:aria-label'], required: ['href'], enums: { size: ['sm', 'md', 'lg'] } } },
    snippet: `<p>Read the <cds-link href="docs/getting-started" inline>getting started guide</cds-link> first.</p>`
  },
  {
    id: 'text-input',
    title: 'Text input',
    useWhen: 'Single-line free text: names, emails, URLs, passwords (type="password"). Always labelled; use helper-text for format hints and invalid + invalid-text for errors.',
    avoidWhen: 'Choosing from a known list (select/dropdown/combo-box) or numbers (number-input).',
    keywords: ['input', 'text field', 'field', 'email', 'name', 'password', 'form', 'textbox', 'url', 'phone'],
    tags: {
      'cds-text-input': { name: ['attr:label', 'slot:label-text', 'attr:aria-label'] }
    },
    snippet: `<cds-text-input label="Work email" name="email" type="email" placeholder="you@example.com" helper-text="We'll only use this for receipts." required></cds-text-input>`
  },
  {
    id: 'textarea',
    title: 'Text area',
    useWhen: 'Multi-line free text such as comments, descriptions and feedback.',
    keywords: ['textarea', 'text area', 'comment', 'message', 'description', 'feedback', 'notes', 'multi-line'],
    tags: { 'cds-textarea': { name: ['attr:label', 'slot:label-text', 'attr:aria-label'] } },
    snippet: `<cds-textarea label="Message" name="message" rows="4" helper-text="Max 500 characters" enable-counter max-count="500"></cds-textarea>`
  },
  {
    id: 'number-input',
    title: 'Number input',
    useWhen: 'Numeric values with a sensible min/max/step (quantity, age, percentage).',
    keywords: ['number', 'quantity', 'amount', 'count', 'numeric', 'age', 'stepper'],
    tags: { 'cds-number-input': { name: ['attr:label', 'slot:label-text', 'attr:aria-label'], recommended: ['min', 'max'] } },
    snippet: `<cds-number-input label="Seats" name="seats" min="1" max="100" step="1" value="5"></cds-number-input>`
  },
  {
    id: 'select',
    title: 'Select',
    useWhen: 'Choosing one option from a short, static list inside a form (native-like, submits with the form).',
    avoidWhen: 'Long lists that need filtering (cds-combo-box) or styled menus outside forms (cds-dropdown).',
    keywords: ['select', 'picker', 'choose', 'option', 'country', 'list of options', 'form'],
    tags: {
      'cds-select': { name: ['attr:label-text', 'slot:label-text', 'attr:aria-label'], children: ['cds-select-item'] },
      'cds-select-item': { parents: ['cds-select', 'cds-select-item-group', 'cds-fluid-select', 'cds-pagination'], required: ['value'], name: ['text', 'attr:label'] },
      'cds-select-item-group': { parents: ['cds-select', 'cds-fluid-select'], required: ['label'] }
    },
    snippet: `<cds-select label-text="Region" name="region" placeholder="Choose a region" helper-text="Where your data is stored">
  <cds-select-item value="us-south">Dallas (us-south)</cds-select-item>
  <cds-select-item value="eu-de">Frankfurt (eu-de)</cds-select-item>
</cds-select>`
  },
  {
    id: 'dropdown',
    title: 'Dropdown',
    useWhen: 'Choosing one option from a list in a Carbon-styled menu, e.g. filters and settings. title-text is the visible label; label is the placeholder.',
    avoidWhen: 'More than ~15 options or free typing (cds-combo-box).',
    keywords: ['dropdown', 'menu', 'filter', 'choose', 'sort by', 'picker'],
    tags: {
      'cds-dropdown': { name: ['attr:title-text', 'slot:title-text', 'attr:aria-label'], children: ['cds-dropdown-item'] },
      'cds-dropdown-item': { parents: ['cds-dropdown'], required: ['value'], name: ['text'] }
    },
    snippet: `<cds-dropdown title-text="Sort by" label="Choose an option" value="newest">
  <cds-dropdown-item value="newest">Newest first</cds-dropdown-item>
  <cds-dropdown-item value="oldest">Oldest first</cds-dropdown-item>
  <cds-dropdown-item value="name">Name (A–Z)</cds-dropdown-item>
</cds-dropdown>`
  },
  {
    id: 'combo-box',
    title: 'Combo box',
    useWhen: 'Choosing one option from a long list where the user types to filter.',
    keywords: ['combo box', 'combobox', 'autocomplete', 'typeahead', 'search select', 'filterable'],
    tags: {
      'cds-combo-box': { name: ['attr:title-text', 'slot:title-text', 'attr:aria-label'], children: ['cds-combo-box-item'] },
      'cds-combo-box-item': { parents: ['cds-combo-box'], required: ['value'], name: ['text'] }
    },
    snippet: `<cds-combo-box title-text="Country" label="Type to filter" helper-text="Start typing a country name">
  <cds-combo-box-item value="ca">Canada</cds-combo-box-item>
  <cds-combo-box-item value="ie">Ireland</cds-combo-box-item>
  <cds-combo-box-item value="us">United States</cds-combo-box-item>
</cds-combo-box>`
  },
  {
    id: 'checkbox',
    title: 'Checkbox',
    useWhen: 'Independent on/off choices or picking several options from a list; group related ones in cds-checkbox-group with legend-text.',
    avoidWhen: 'An instant setting that takes effect immediately (cds-toggle) or exactly one of several (radio).',
    keywords: ['checkbox', 'check box', 'agree', 'terms', 'multiple choice', 'opt in', 'consent'],
    tags: {
      'cds-checkbox': { name: ['attr:label-text', 'text', 'attr:aria-label'] },
      'cds-checkbox-group': { required: ['legend-text'], children: ['cds-checkbox'] }
    },
    snippet: `<cds-checkbox-group legend-text="Notify me about">
  <cds-checkbox name="notify" value="releases" label-text="New releases" checked></cds-checkbox>
  <cds-checkbox name="notify" value="outages" label-text="Service outages"></cds-checkbox>
</cds-checkbox-group>`
  },
  {
    id: 'radio-button',
    title: 'Radio button group',
    useWhen: 'Exactly one choice from 2–6 visible options.',
    avoidWhen: 'More than ~6 options (select/dropdown).',
    keywords: ['radio', 'radio button', 'single choice', 'option', 'plan', 'choose one'],
    tags: {
      'cds-radio-button-group': { required: ['legend-text', 'name'], children: ['cds-radio-button'] },
      'cds-radio-button': { parents: ['cds-radio-button-group'], required: ['value'], name: ['attr:label-text', 'attr:aria-label'] }
    },
    snippet: `<cds-radio-button-group legend-text="Plan" name="plan" value="lite" orientation="vertical">
  <cds-radio-button label-text="Lite (free)" value="lite"></cds-radio-button>
  <cds-radio-button label-text="Standard" value="standard"></cds-radio-button>
</cds-radio-button-group>`
  },
  {
    id: 'toggle',
    title: 'Toggle',
    useWhen: 'A setting that takes effect immediately (on/off), e.g. dark mode, notifications.',
    avoidWhen: 'Choices that are only applied when a form is submitted (checkbox).',
    keywords: ['toggle', 'switch', 'on off', 'enable', 'disable', 'setting', 'dark mode'],
    tags: { 'cds-toggle': { name: ['attr:label-text', 'attr:aria-label'], enums: { size: ['sm', 'md'] } } },
    snippet: `<cds-toggle label-text="Email notifications" label-a="On" label-b="Off" toggled></cds-toggle>`
  },
  {
    id: 'search',
    title: 'Search',
    useWhen: 'Free-text search or filtering of a page or list. label-text is read by screen readers.',
    keywords: ['search', 'find', 'filter', 'lookup', 'query'],
    tags: { 'cds-search': { name: ['attr:label-text', 'attr:aria-label'], recommended: ['placeholder'] } },
    snippet: `<cds-search label-text="Search projects" placeholder="Search projects" size="lg"></cds-search>`
  },
  {
    id: 'form',
    title: 'Form, form item and form group',
    useWhen:
      'Any data-entry form. Wrap fields in a native <form> (Carbon inputs add their values to its FormData), put each field in <cds-form-item>, group related fields in <cds-form-group legend-text>, end with a cds-button type="submit". cds-button renders in shadow DOM and does not submit the form by itself: add a click listener that calls form.requestSubmit().',
    keywords: ['form', 'sign up', 'signup', 'register', 'contact', 'checkout', 'settings', 'fields', 'survey', 'application'],
    tags: {
      'cds-form': {},
      'cds-form-item': {},
      'cds-form-group': { required: ['legend-text'] }
    },
    snippet: `<form action="#" method="post">
  <cds-form-group legend-text="Contact details">
    <cds-form-item>
      <cds-text-input label="Full name" name="name" required></cds-text-input>
    </cds-form-item>
    <cds-form-item>
      <cds-text-input label="Email" name="email" type="email" required></cds-text-input>
    </cds-form-item>
  </cds-form-group>
  <cds-button type="submit">Send</cds-button>
</form>
<script type="module">
  const form = document.querySelector('form');
  form.querySelector('cds-button[type="submit"]').addEventListener('click', () => form.requestSubmit());
</script>`
  },
  {
    id: 'fluid-form',
    title: 'Fluid form',
    useWhen: 'Dense, full-width forms where the label sits inside the field (productive, edge-to-edge layouts).',
    keywords: ['fluid form', 'fluid', 'compact form', 'dense form', 'inline label'],
    tags: {
      'cds-fluid-form': {},
      'cds-fluid-text-input': { ancestors: ['cds-fluid-form'], name: ['attr:label', 'attr:aria-label'] },
      'cds-fluid-select': { ancestors: ['cds-fluid-form'], name: ['attr:label-text', 'attr:aria-label'], children: ['cds-select-item'] }
    },
    snippet: `<cds-fluid-form>
  <cds-fluid-text-input label="Project name" name="project"></cds-fluid-text-input>
  <cds-fluid-select label-text="Environment" name="env">
    <cds-select-item value="dev">Development</cds-select-item>
    <cds-select-item value="prod">Production</cds-select-item>
  </cds-fluid-select>
</cds-fluid-form>`
  },
  {
    id: 'data-table',
    title: 'Data table',
    useWhen:
      'Tabular data people scan, sort, filter or act on. Title + description slots, an optional toolbar with search, head with header cells, body with rows; add cds-pagination below for >10 rows.',
    avoidWhen: 'Key/value details of one item (structured-list) or page layout (CSS grid).',
    keywords: ['table', 'data table', 'grid of data', 'rows', 'columns', 'list of', 'records', 'users', 'orders', 'invoices', 'spreadsheet', 'sortable'],
    tags: {
      'cds-table': { children: ['cds-table-head', 'cds-table-body'], recommended: ['aria-label'] },
      'cds-table-header-title': { parents: ['cds-table'], slot: 'title' },
      'cds-table-header-description': { parents: ['cds-table'], slot: 'description' },
      'cds-table-toolbar': { parents: ['cds-table'], slot: 'toolbar', children: ['cds-table-toolbar-content'] },
      'cds-table-toolbar-content': { parents: ['cds-table-toolbar'] },
      'cds-table-toolbar-search': { parents: ['cds-table-toolbar-content'], recommended: ['placeholder'] },
      'cds-table-batch-actions': { parents: ['cds-table-toolbar'] },
      'cds-table-head': { parents: ['cds-table'], children: ['cds-table-header-row'] },
      'cds-table-header-row': { parents: ['cds-table-head'], children: ['cds-table-header-cell'] },
      'cds-table-header-cell': { parents: ['cds-table-header-row'] },
      'cds-table-body': { parents: ['cds-table'] },
      'cds-table-row': { parents: ['cds-table-body'], children: ['cds-table-cell'] },
      'cds-table-expanded-row': { parents: ['cds-table-body'] },
      'cds-table-cell': { parents: ['cds-table-row'] }
    },
    snippet: `<cds-table aria-label="Deployments" is-sortable>
  <cds-table-header-title slot="title">Deployments</cds-table-header-title>
  <cds-table-header-description slot="description">Most recent first</cds-table-header-description>
  <cds-table-toolbar slot="toolbar">
    <cds-table-toolbar-content>
      <cds-table-toolbar-search placeholder="Filter deployments"></cds-table-toolbar-search>
      <cds-button>New deployment</cds-button>
    </cds-table-toolbar-content>
  </cds-table-toolbar>
  <cds-table-head>
    <cds-table-header-row>
      <cds-table-header-cell>Name</cds-table-header-cell>
      <cds-table-header-cell>Status</cds-table-header-cell>
    </cds-table-header-row>
  </cds-table-head>
  <cds-table-body>
    <cds-table-row>
      <cds-table-cell>api-gateway</cds-table-cell>
      <cds-table-cell><cds-tag type="green">Healthy</cds-tag></cds-table-cell>
    </cds-table-row>
  </cds-table-body>
</cds-table>`
  },
  {
    id: 'pagination',
    title: 'Pagination',
    useWhen: 'Below a data table or long list with more than one page. Children cds-select-item set the page-size options.',
    keywords: ['pagination', 'pages', 'page size', 'next page', 'paging'],
    tags: {
      'cds-pagination': { recommended: ['total-items', 'page-size'], children: ['cds-select-item'] }
    },
    snippet: `<cds-pagination page-size="10" total-items="42">
  <cds-select-item value="10">10</cds-select-item>
  <cds-select-item value="20">20</cds-select-item>
  <cds-select-item value="50">50</cds-select-item>
</cds-pagination>`
  },
  {
    id: 'modal',
    title: 'Modal',
    useWhen:
      'Short, focused tasks or confirmations that block the page: header (close button, optional label, heading), body, footer with secondary then primary cds-modal-footer-button. Open by setting the open attribute from script; data-modal-close closes it.',
    avoidWhen: 'Long forms or content people need to compare with the page (use a page or side panel).',
    keywords: ['modal', 'dialog', 'popup', 'pop-up', 'confirm', 'confirmation', 'overlay', 'lightbox'],
    tags: {
      'cds-modal': { children: ['cds-modal-header', 'cds-modal-body'], name: ['attr:aria-label', 'child:cds-modal-heading'] },
      'cds-modal-header': { parents: ['cds-modal'], children: ['cds-modal-heading'] },
      'cds-modal-close-button': { parents: ['cds-modal-header'] },
      'cds-modal-label': { parents: ['cds-modal-header'] },
      'cds-modal-heading': { parents: ['cds-modal-header'], name: ['text'] },
      'cds-modal-body': { parents: ['cds-modal'] },
      'cds-modal-body-content': { parents: ['cds-modal-body'] },
      'cds-modal-footer': { parents: ['cds-modal'], children: ['cds-modal-footer-button'] },
      'cds-modal-footer-button': { parents: ['cds-modal-footer'], name: ['text'] }
    },
    snippet: `<cds-modal id="delete-modal" aria-label="Delete project" size="sm">
  <cds-modal-header>
    <cds-modal-close-button></cds-modal-close-button>
    <cds-modal-label>Project settings</cds-modal-label>
    <cds-modal-heading>Delete this project?</cds-modal-heading>
  </cds-modal-header>
  <cds-modal-body>
    <p>This permanently removes the project and its data.</p>
  </cds-modal-body>
  <cds-modal-footer>
    <cds-modal-footer-button kind="secondary" data-modal-close>Cancel</cds-modal-footer-button>
    <cds-modal-footer-button kind="danger">Delete</cds-modal-footer-button>
  </cds-modal-footer>
</cds-modal>`
  },
  {
    id: 'tabs',
    title: 'Tabs',
    useWhen:
      'Switching between related views of the same content. Each cds-tab has value and target = id of its panel; panels are elements with role="tabpanel" and hidden on all but the selected one.',
    avoidWhen: 'Steps in a process (progress-indicator) or page navigation (side nav).',
    keywords: ['tabs', 'tab', 'tabbed', 'switch view', 'sections', 'panels'],
    tags: {
      'cds-tabs': { children: ['cds-tab'], recommended: ['value'] },
      'cds-tab': { parents: ['cds-tabs'], required: ['value'], recommended: ['target', 'id'], name: ['text'] }
    },
    snippet: `<cds-tabs value="overview">
  <cds-tab id="tab-overview" target="panel-overview" value="overview">Overview</cds-tab>
  <cds-tab id="tab-activity" target="panel-activity" value="activity">Activity</cds-tab>
</cds-tabs>
<div id="panel-overview" role="tabpanel" aria-labelledby="tab-overview">Overview content</div>
<div id="panel-activity" role="tabpanel" aria-labelledby="tab-activity" hidden>Activity content</div>`
  },
  {
    id: 'accordion',
    title: 'Accordion',
    useWhen: 'Progressive disclosure of several sections, e.g. FAQs or advanced settings.',
    keywords: ['accordion', 'faq', 'collapsible', 'expand', 'collapse', 'questions', 'disclosure'],
    tags: {
      'cds-accordion': { children: ['cds-accordion-item'] },
      'cds-accordion-item': { parents: ['cds-accordion'], required: ['title'] }
    },
    snippet: `<cds-accordion>
  <cds-accordion-item title="How much does it cost?">
    <p>The Lite plan is free.</p>
  </cds-accordion-item>
  <cds-accordion-item title="Can I cancel anytime?">
    <p>Yes, from Settings &gt; Billing.</p>
  </cds-accordion-item>
</cds-accordion>`
  },
  {
    id: 'tile',
    title: 'Tile',
    useWhen:
      'A container for a self-contained piece of content (stat, card, feature). cds-clickable-tile when the whole tile navigates (needs href); cds-selectable-tile / cds-radio-tile inside cds-tile-group for choices.',
    keywords: ['tile', 'card', 'cards', 'feature', 'stat', 'kpi', 'metric', 'summary', 'panel', 'pricing'],
    tags: {
      'cds-tile': {},
      'cds-clickable-tile': { required: ['href'], name: ['text', 'attr:aria-label'] },
      'cds-expandable-tile': {},
      'cds-selectable-tile': { required: ['value'], recommended: ['name'] },
      'cds-radio-tile': { parents: ['cds-tile-group'], required: ['value', 'name'] },
      'cds-tile-group': {}
    },
    snippet: `<cds-tile>
  <h3>Monthly active users</h3>
  <p>12,480</p>
</cds-tile>
<cds-clickable-tile href="reports/usage">
  <h3>Usage report</h3>
  <p>See which features people use most.</p>
</cds-clickable-tile>`
  },
  {
    id: 'notification',
    title: 'Notification (inline, toast, actionable)',
    useWhen:
      'Status messages. Inline: in-context feedback in a form/section. Toast: transient confirmation in a corner (add timeout). Actionable: needs a response (one cds-actionable-notification-button slot="action"). kind = success|info|warning|error.',
    keywords: ['notification', 'alert', 'banner', 'toast', 'message', 'error message', 'success message', 'warning', 'status', 'snackbar'],
    tags: {
      'cds-inline-notification': { required: ['title'], recommended: ['kind'] },
      'cds-toast-notification': { required: ['title'], recommended: ['kind'] },
      'cds-actionable-notification': { required: ['title'], recommended: ['kind'] },
      'cds-actionable-notification-button': { parents: ['cds-actionable-notification'], slot: 'action', name: ['text'] },
      'cds-callout-notification': { required: ['title'], recommended: ['kind'] }
    },
    snippet: `<cds-inline-notification kind="success" title="Saved" subtitle="Your changes are live." low-contrast></cds-inline-notification>
<cds-actionable-notification kind="warning" title="Trial ends soon" subtitle="Upgrade to keep your data.">
  <cds-actionable-notification-button slot="action">Upgrade</cds-actionable-notification-button>
</cds-actionable-notification>`
  },
  {
    id: 'tag',
    title: 'Tag',
    useWhen: 'Short labels for status, category or metadata. Pick type by meaning (green=healthy, red=failed, gray=neutral).',
    avoidWhen: 'Actions (button) or long text.',
    keywords: ['tag', 'badge', 'label', 'chip', 'pill', 'status', 'category'],
    tags: {
      'cds-tag': { name: ['text'] },
      'cds-dismissible-tag': { required: ['text'] }
    },
    snippet: `<cds-tag type="green" size="md">Healthy</cds-tag>
<cds-tag type="red">Failed</cds-tag>
<cds-tag type="gray">Draft</cds-tag>`
  },
  {
    id: 'breadcrumb',
    title: 'Breadcrumb',
    useWhen: 'Showing where a page sits in a hierarchy, above the page title. Last item is the current page (is-currentpage, no href).',
    keywords: ['breadcrumb', 'breadcrumbs', 'hierarchy', 'path', 'you are here'],
    tags: {
      'cds-breadcrumb': { children: ['cds-breadcrumb-item'] },
      'cds-breadcrumb-item': { parents: ['cds-breadcrumb'], children: ['cds-breadcrumb-link'] },
      'cds-breadcrumb-link': { parents: ['cds-breadcrumb-item'], name: ['text'] }
    },
    snippet: `<cds-breadcrumb no-trailing-slash>
  <cds-breadcrumb-item><cds-breadcrumb-link href="./">Home</cds-breadcrumb-link></cds-breadcrumb-item>
  <cds-breadcrumb-item><cds-breadcrumb-link href="projects">Projects</cds-breadcrumb-link></cds-breadcrumb-item>
  <cds-breadcrumb-item><cds-breadcrumb-link is-currentpage>Apollo</cds-breadcrumb-link></cds-breadcrumb-item>
</cds-breadcrumb>`
  },
  {
    id: 'structured-list',
    title: 'Structured list',
    useWhen: 'Read-only key/value or comparison lists (plan features, item details) without sorting/filtering.',
    avoidWhen: 'Interactive data (data-table).',
    keywords: ['structured list', 'details', 'key value', 'properties', 'specs', 'comparison', 'summary list'],
    tags: {
      'cds-structured-list': { children: ['cds-structured-list-body'] },
      'cds-structured-list-head': { parents: ['cds-structured-list'], children: ['cds-structured-list-header-row'] },
      'cds-structured-list-header-row': { parents: ['cds-structured-list-head'] },
      'cds-structured-list-header-cell': { parents: ['cds-structured-list-header-row'] },
      'cds-structured-list-body': { parents: ['cds-structured-list'] },
      'cds-structured-list-row': { parents: ['cds-structured-list-body'] },
      'cds-structured-list-cell': { parents: ['cds-structured-list-row'] }
    },
    snippet: `<cds-structured-list>
  <cds-structured-list-head>
    <cds-structured-list-header-row>
      <cds-structured-list-header-cell>Property</cds-structured-list-header-cell>
      <cds-structured-list-header-cell>Value</cds-structured-list-header-cell>
    </cds-structured-list-header-row>
  </cds-structured-list-head>
  <cds-structured-list-body>
    <cds-structured-list-row>
      <cds-structured-list-cell>Region</cds-structured-list-cell>
      <cds-structured-list-cell>us-south</cds-structured-list-cell>
    </cds-structured-list-row>
  </cds-structured-list-body>
</cds-structured-list>`
  },
  {
    id: 'loading',
    title: 'Loading and inline loading',
    useWhen: 'cds-loading for whole-region/page loads (overlay for blocking). cds-inline-loading next to the control that triggered a save/submit.',
    keywords: ['loading', 'spinner', 'progress', 'busy', 'saving', 'wait'],
    tags: {
      'cds-loading': { recommended: ['description'] },
      'cds-inline-loading': { recommended: ['status'], name: ['text', 'attr:assistive-text'] }
    },
    snippet: `<cds-loading description="Loading dashboard" small></cds-loading>
<cds-inline-loading status="active">Saving…</cds-inline-loading>`
  },
  {
    id: 'progress',
    title: 'Progress indicator and progress bar',
    useWhen: 'cds-progress-indicator for multi-step flows (wizards, onboarding): set current-index (0-based) on the indicator, not state on steps. cds-progress-bar for measurable progress of a task.',
    keywords: ['progress', 'steps', 'stepper', 'wizard', 'onboarding', 'checkout steps', 'progress bar', 'upload'],
    tags: {
      'cds-progress-indicator': { children: ['cds-progress-step'], recommended: ['current-index'] },
      'cds-progress-step': { parents: ['cds-progress-indicator'], required: ['label'] },
      'cds-progress-bar': { required: ['label'] }
    },
    snippet: `<cds-progress-indicator current-index="1">
  <cds-progress-step label="Account"></cds-progress-step>
  <cds-progress-step label="Billing" secondary-label="Optional"></cds-progress-step>
  <cds-progress-step label="Review"></cds-progress-step>
</cds-progress-indicator>
<cds-progress-bar label="Uploading report.pdf" value="40" max="100" helper-text="40 of 100 MB"></cds-progress-bar>`
  },
  {
    id: 'content-switcher',
    title: 'Content switcher',
    useWhen: 'Toggling between 2–5 alternate views of the same data (e.g. Chart / Table).',
    keywords: ['content switcher', 'segmented control', 'toggle view', 'switch view', 'chart table'],
    tags: {
      'cds-content-switcher': { children: ['cds-content-switcher-item'] },
      'cds-content-switcher-item': { parents: ['cds-content-switcher'], required: ['value'], name: ['text'] }
    },
    snippet: `<cds-content-switcher value="chart">
  <cds-content-switcher-item value="chart">Chart</cds-content-switcher-item>
  <cds-content-switcher-item value="table">Table</cds-content-switcher-item>
</cds-content-switcher>`
  },
  {
    id: 'list',
    title: 'Lists',
    useWhen: 'Bulleted or numbered body-copy lists with Carbon typography.',
    keywords: ['list', 'bullets', 'bulleted', 'numbered', 'ordered list'],
    tags: {
      'cds-unordered-list': { children: ['cds-list-item'] },
      'cds-ordered-list': { children: ['cds-list-item'] },
      'cds-list-item': { parents: ['cds-unordered-list', 'cds-ordered-list', 'cds-list-item'] }
    },
    snippet: `<cds-unordered-list>
  <cds-list-item>Zero monthly cost</cds-list-item>
  <cds-list-item>Single sign-on</cds-list-item>
</cds-unordered-list>`
  },
  {
    id: 'layout',
    title: 'Layout: CSS grid, layer, stack, heading',
    useWhen:
      'Page layout. Use Carbon CSS grid classes: a container with class "cds--css-grid" and children with "cds--css-grid-column" plus span classes (cds--sm:col-span-4 = full width on small, cds--md:col-span-8, cds--lg:col-span-16; 16 columns at lg). cds-layer for nested surfaces, cds-stack for vertical/horizontal spacing (gap = Carbon spacing step 1–13). Theme with class cds--white|cds--g10|cds--g90|cds--g100 on <body> or a section.',
    avoidWhen: 'Custom float/flex grids with hard-coded widths.',
    keywords: ['grid', 'layout', 'columns', 'responsive', 'section', 'hero', 'landing', 'page', 'theme', 'dark', 'light', 'spacing', 'stack', 'layer'],
    tags: {
      'cds-layer': {},
      'cds-stack': {},
      'cds-heading': { name: ['text'] }
    },
    snippet: `<main id="main-content" class="cds--css-grid">
  <section class="cds--css-grid-column cds--sm:col-span-4 cds--md:col-span-8 cds--lg:col-span-10">
    <h1>Page title</h1>
  </section>
  <aside class="cds--css-grid-column cds--sm:col-span-4 cds--md:col-span-8 cds--lg:col-span-6">
    <cds-stack gap="5">
      <cds-tile>First</cds-tile>
      <cds-tile>Second</cds-tile>
    </cds-stack>
  </aside>
</main>`
  }
];

/** Global HTML attributes allowed on every element (in addition to aria-*, data-*, on*). */
export const GLOBAL_ATTRIBUTES = new Set([
  'id', 'class', 'style', 'slot', 'title', 'role', 'hidden', 'tabindex', 'lang', 'dir', 'part', 'exportparts',
  'inert', 'autofocus', 'translate', 'accesskey', 'draggable', 'spellcheck', 'contenteditable', 'enterkeyhint',
  'inputmode', 'is', 'itemid', 'itemprop', 'itemref', 'itemscope', 'itemtype', 'nonce', 'popover'
]);

/**
 * Raw HTML elements that have a vendored Carbon equivalent. For <input>, keyed by type.
 * Severity: warn in report mode, error in enforce mode.
 */
export const RAW_ELEMENT_ALTERNATIVES = {
  button: 'cds-button (or cds-icon-button for icon-only actions)',
  select: 'cds-select (forms) or cds-dropdown / cds-combo-box',
  textarea: 'cds-textarea',
  table: 'cds-table with cds-table-head/-body/-row/-cell (or cds-structured-list for read-only details)',
  dialog: 'cds-modal with cds-modal-header/-body/-footer',
  progress: 'cds-progress-bar',
  details: 'cds-accordion with cds-accordion-item',
  'input:text': 'cds-text-input',
  'input:email': 'cds-text-input type="email"',
  'input:password': 'cds-text-input type="password"',
  'input:tel': 'cds-text-input type="tel"',
  'input:url': 'cds-text-input type="url"',
  'input:search': 'cds-search',
  'input:number': 'cds-number-input',
  'input:checkbox': 'cds-checkbox',
  'input:radio': 'cds-radio-button inside cds-radio-button-group',
  'input:submit': 'cds-button type="submit"',
  'input:button': 'cds-button',
  'input:reset': 'cds-button type="reset"'
};

/** CSS properties a page may set on a cds-* host for layout (anything else overrides Carbon internals). */
export const LAYOUT_PROPERTIES = /^(margin|margin-[a-z-]+|grid-[a-z-]+|grid|flex|flex-[a-z-]+|order|align-self|justify-self|place-self|width|min-width|max-width|inline-size|min-inline-size|max-inline-size|block-size|min-block-size|max-block-size|height|min-height|max-height|position|inset|inset-[a-z-]+|top|right|bottom|left|z-index|display|visibility|box-sizing|vertical-align)$/;

/** Short, model-facing summary of the rules (used in the AI system prompt and the agent guide). */
export const CORE_RULES = [
  `Load Carbon once in <head>: <link rel="stylesheet" href="${CSS_HREF}" /> and <script type="module" src="${JS_SRC}"></script> (absolute /_carbon/ paths; never a CDN; keep both when editing).`,
  'Use Carbon Web Components (cds-*) instead of raw <button>, <input>, <select>, <textarea>, <table>, <dialog>; only use tags and attributes from the component cards.',
  'Compose families exactly: e.g. cds-table > cds-table-head > cds-table-header-row > cds-table-header-cell; cds-modal > cds-modal-header/-body/-footer; cds-tabs > cds-tab; cds-select > cds-select-item.',
  'Every field needs a visible label via its label attribute (text-input/textarea/number-input: label; select/checkbox/radio/toggle/search: label-text; dropdown/combo-box: title-text; radio group/checkbox group/form group: legend-text).',
  'Give landmarks accessible names: cds-header aria-label, cds-header-nav menu-bar-label, cds-side-nav aria-label; one <h1>; <html lang>; alt on images.',
  'Lay out pages with Carbon CSS grid classes (cds--css-grid, cds--css-grid-column, cds--sm:col-span-4 / cds--md:col-span-8 / cds--lg:col-span-N) and theme with a class on <body> (cds--white or cds--g100).',
  'Style only with Carbon tokens (var(--cds-background), var(--cds-text-primary), var(--cds-layer-01), var(--cds-border-subtle), var(--cds-spacing-05)…) and IBM Plex Sans; no hard-coded hex colours, other fonts, or inline styles that restyle cds-* components (margins/grid placement are fine).',
  'cds-button type="submit" does not submit a <form> by itself (shadow DOM): add a click listener that calls form.requestSubmit().',
  'Custom elements always need an explicit closing tag (<cds-button>Save</cds-button>, never <cds-button />). Boolean attributes are on when present; remove them to turn off (never ="false").'
];

export const CARBON_ASSET_SNIPPET = ASSET_TAGS_HTML;
export { CARBON_VERSION };

// ---------------------------------------------------------------------------
// Indexes
// ---------------------------------------------------------------------------
const TAG_RULES = new Map();
const TAG_FAMILY = new Map();
for (const fam of FAMILIES) {
  for (const [tag, rule] of Object.entries(fam.tags)) {
    TAG_RULES.set(tag, rule);
    TAG_FAMILY.set(tag, fam);
  }
}

export function ruleFor(tag) {
  return TAG_RULES.get(tag) || null;
}

export function familyForTag(tag) {
  return TAG_FAMILY.get(tag) || null;
}

/** Finds a family by id, title or any tag it contains (case-insensitive; "button" and "cds-button" both work). */
export function findFamily(name) {
  const q = String(name || '').trim().toLowerCase();
  if (!q) return null;
  const tagName = q.startsWith('cds-') ? q : `cds-${q}`;
  return (
    FAMILIES.find((f) => f.id === q) ||
    TAG_FAMILY.get(q) ||
    TAG_FAMILY.get(tagName) ||
    FAMILIES.find((f) => f.title.toLowerCase() === q) ||
    FAMILIES.find((f) => f.id.includes(q) || f.keywords.includes(q)) ||
    null
  );
}
