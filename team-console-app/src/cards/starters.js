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
    otherwise: { state: 'good', word: 'None' },
    phrase: { one: '{n} failed deploy', many: '{n} failed deploys', none: 'No failed deploys' }
  },
  'ai-allowance-left': {
    title: 'AI allowance left',
    type: 'micro',
    source: 'allowance',
    where: { whose: 'mine' },
    measure: 'percentLeft',
    fields: ['label', 'value'],
    states: [{ when: { lte: 5 }, state: 'bad', word: 'Almost out' }, { when: { lte: 25 }, state: 'warning', word: 'Running low' }],
    otherwise: { state: 'good', word: 'Plenty' },
    phrase: { one: '{n}% of AI tokens left', many: '{n}% of AI tokens left', none: 'No AI tokens left' }
  },
  'needs-attention': {
    title: 'Needs attention',
    type: 'list',
    source: 'projects',
    where: { status: ['failed', 'attention'] },
    fields: ['project', 'state', 'region'],
    sort: { by: 'project', direction: 'asc' },
    limit: 5,
    states: [{ when: { gte: 1 }, state: 'warning', word: 'Needs a look' }],
    otherwise: { state: 'good', word: 'None' },
    phrase: { one: '{n} thing needs attention', many: '{n} things need attention', none: 'Nothing needs attention' },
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
    phrase: { one: '{n} timer ending soon', many: '{n} timers ending soon', none: 'No timers ending soon' },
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
