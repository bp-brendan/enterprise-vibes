/** The cards Workplane ships. Each can be switched off; a team's own file of the same name in its repo replaces one. */
export const STARTER_CARDS = {
  'failed-deploys': {
    title: 'Failed deploys',
    type: 'micro',
    source: 'projects',
    where: { status: 'failed' },
    measure: 'count',
    fields: ['label', 'value'],
    states: [{ when: { gte: 1 }, state: 'bad', word: 'Needs attention' }],
    otherwise: { state: 'good', word: 'None' }
  },
  'ai-allowance-left': {
    title: 'AI allowance left',
    type: 'micro',
    source: 'allowance',
    where: { whose: 'mine' },
    measure: 'percentLeft',
    fields: ['label', 'value'],
    states: [{ when: { lte: 5 }, state: 'bad', word: 'Almost out' }, { when: { lte: 25 }, state: 'warning', word: 'Running low' }],
    otherwise: { state: 'good', word: 'Plenty' }
  },
  'needs-attention': {
    title: 'Needs attention',
    type: 'list',
    source: 'projects',
    where: { status: 'attention' },
    fields: ['project', 'state', 'region'],
    sort: { by: 'project', direction: 'asc' },
    limit: 5,
    states: [{ when: { gte: 1 }, state: 'warning', word: 'Needs a look' }],
    otherwise: { state: 'good', word: 'None' },
    empty: 'Nothing needs attention right now.'
  },
  'timers-ending-soon': {
    title: 'Timers ending soon',
    type: 'table',
    source: 'timers',
    within: { days: 3 },
    fields: ['project', 'ends', 'owner'],
    sort: { by: 'ends', direction: 'asc' },
    limit: 10,
    states: [{ when: { gte: 1 }, state: 'warning', word: 'Ending soon' }],
    otherwise: { state: 'neutral', word: 'None' },
    empty: 'No self-destruct timers end in the next 3 days.'
  },
  'projects-by-status': {
    title: 'Projects by status',
    type: 'chart',
    source: 'projects',
    group: 'status',
    style: 'bar',
    empty: 'No projects yet.'
  }
};
