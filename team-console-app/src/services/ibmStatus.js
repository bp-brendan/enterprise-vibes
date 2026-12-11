export function createStatusService(config, { projectsService, fetchImpl = globalThis.fetch } = {}) {
  async function fetchCloudStatusSummary() {
    if (config.demoMode) return [];
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const res = await fetchImpl('https://cloud.ibm.com/status/api/v1/notifications?state=active', {
        headers: { Accept: 'application/json' },
        signal: controller.signal
      }).finally(() => clearTimeout(timer));
      if (!res.ok) return [];
      const data = await res.json();
      const items = Array.isArray(data?.notifications) ? data.notifications : Array.isArray(data) ? data : [];
      return items.slice(0, 5).map((n) => ({
        severity: String(n?.severity || '').toLowerCase() === 'high' ? 'red' : 'yellow',
        title: String(n?.title || n?.description || 'IBM Cloud Status notice').slice(0, 120),
        url: 'https://cloud.ibm.com/status'
      }));
    } catch {
      return [];
    }
  }

  async function getStatusPulse({ appsCount = 9, scenario = 'alerts' } = {}) {
    if (config.demoMode && scenario === 'healthy') {
      return {
        scenario: 'healthy',
        blocks: [
          {
            id: 'all-healthy',
            tone: 'green',
            badge: 'All Clear',
            text: `${appsCount} Apps & 3 Projects operational — All projects & apps healthy`,
            actionType: 'console',
            url: 'https://cloud.ibm.com/status'
          }
        ],
        counts: { urgent: 0, attention: 0, healthy: 3 }
      };
    }

    const [projects, cloudNotices] = await Promise.all([
      projectsService.listProjects(),
      fetchCloudStatusSummary()
    ]);

    const blocks = [];
    let urgentCount = 0;
    let attentionCount = 0;
    let healthyCount = 0;

    for (const p of projects) {
      if (p.statusTone === 'red') {
        urgentCount += 1;
        blocks.push({
          id: `urgent-${p.id}`,
          tone: 'red',
          projectId: p.id,
          projectName: p.name,
          badge: `${urgentCount} Urgent`,
          text: `${p.name}: ${p.status}`,
          actionType: 'outputs',
          url: p.consoleUrl
        });
      } else if (p.statusTone === 'yellow') {
        attentionCount += 1;
        const msg = p.needsAttentionState?.[0]?.message || 'needs attention';
        blocks.push({
          id: `attention-${p.id}`,
          tone: 'yellow',
          projectId: p.id,
          projectName: p.name,
          badge: `${config.demoMode ? 2 : attentionCount} Needs Attention`,
          text: `${p.name}: ${msg}`,
          actionType: 'outputs',
          url: p.consoleUrl
        });
      } else {
        healthyCount += 1;
      }
    }

    for (const n of cloudNotices) {
      if (n.severity === 'red') urgentCount += 1;
      else attentionCount += 1;
      blocks.push({
        id: `cloud-${blocks.length + 1}`,
        tone: n.severity,
        badge: n.severity === 'red' ? 'IBM Cloud Incident' : 'Maintenance Notice',
        text: n.title,
        actionType: 'external',
        url: n.url
      });
    }

    const operationalCount = config.demoMode ? Math.max(2, healthyCount + 1) : healthyCount;
    if (urgentCount === 0 && attentionCount === 0) {
      blocks.push({
        id: 'all-healthy',
        tone: 'green',
        badge: 'All projects & apps healthy',
        text: `${appsCount} Apps & ${operationalCount} Projects operational`,
        actionType: 'external',
        url: 'https://cloud.ibm.com/status'
      });
    } else {
      blocks.push({
        id: 'operational-summary',
        tone: 'green',
        badge: `${appsCount} Apps & ${operationalCount} Projects`,
        text: 'operational',
        actionType: 'external',
        url: 'https://cloud.ibm.com/status'
      });
    }

    return {
      scenario: config.demoMode ? scenario : 'live',
      blocks,
      counts: { urgent: urgentCount, attention: attentionCount, healthy: operationalCount }
    };
  }

  return { getStatusPulse };
}
