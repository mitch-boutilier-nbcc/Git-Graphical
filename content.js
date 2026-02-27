// Content script - injects the Git Graph tab into GitHub repository pages

(function () {
  'use strict';

  const TAB_ID = 'gg-graph-tab';
  const PANEL_ID = 'gg-graph-panel';
  let api = null;
  let renderer = null;
  let currentRepo = null;
  let isLoading = false;

  function getRepoInfo() {
    const path = window.location.pathname.split('/').filter(Boolean);
    if (path.length < 2) return null;

    // Check if we're on a repo page (not user profile, settings, etc.)
    const nonRepoPages = ['settings', 'notifications', 'login', 'signup',
      'explore', 'topics', 'trending', 'collections', 'events',
      'sponsors', 'new', 'organizations', 'marketplace', 'pulls', 'issues'];
    if (nonRepoPages.includes(path[0])) return null;

    return { owner: path[0], repo: path[1] };
  }

  function isRepoPage() {
    return getRepoInfo() !== null;
  }

  function findTabNav() {
    // GitHub's repo tab navigation — try multiple selectors for compatibility
    const selectors = [
      '.UnderlineNav-body',                         // Classic layout
      '[class*="UnderlineNav"] nav',                 // Newer layout
      'nav[aria-label="Repository"] ul',             // React-based layout
      '.js-repo-nav',                                // Legacy
      '#repository-container-header nav ul',         // Current 2025 layout
      '.repository-content .BorderGrid',             // Fallback
    ];

    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) return el;
    }

    // Broader search: find the nav that contains the "Code" tab
    const allNavs = document.querySelectorAll('nav ul, nav');
    for (const nav of allNavs) {
      const links = nav.querySelectorAll('a');
      for (const link of links) {
        if (link.textContent.trim() === 'Code' && link.getAttribute('data-tab-item')) {
          return nav.closest('ul') || nav;
        }
      }
    }

    return null;
  }

  function createTab() {
    // Remove existing tab if present
    const existing = document.getElementById(TAB_ID);
    if (existing) existing.remove();

    const tabNav = findTabNav();
    if (!tabNav) return null;

    // Clone structure from an existing tab for visual consistency
    const existingTabs = tabNav.querySelectorAll(':scope > li, :scope > a');
    let tab;

    if (existingTabs.length > 0) {
      const sample = existingTabs[0];

      if (sample.tagName === 'LI') {
        // List-style tabs
        tab = document.createElement('li');
        tab.className = sample.className;
        tab.id = TAB_ID;

        const link = document.createElement('a');
        link.className = 'UnderlineNav-item';
        link.href = '#git-graph';
        link.setAttribute('data-tab-item', 'git-graph');

        // Try to match the existing tab link class
        const sampleLink = sample.querySelector('a');
        if (sampleLink) {
          link.className = sampleLink.className;
        }

        link.innerHTML = `
          <svg class="octicon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" style="margin-right: 4px; vertical-align: text-bottom;">
            <path fill="currentColor" d="M15 12a3 3 0 11-6 0 3 3 0 016 0zM2.5 12.5a2.5 2.5 0 115 0 2.5 2.5 0 01-5 0zm8-8a2.5 2.5 0 115 0 2.5 2.5 0 01-5 0zM2 5.5a3 3 0 116 0 3 3 0 01-6 0z"/>
            <path fill="currentColor" d="M5 5.5v5M12.5 9.5v-1M10 7l-3.5-3"/>
          </svg>
          <span>Git Graph</span>
        `;

        link.addEventListener('click', onTabClick);
        tab.appendChild(link);
      } else {
        // Direct link tabs
        tab = document.createElement('a');
        tab.id = TAB_ID;
        tab.className = sample.className;
        tab.href = '#git-graph';

        tab.innerHTML = `
          <svg class="octicon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" style="margin-right: 4px; vertical-align: text-bottom;">
            <path fill="currentColor" d="M15 12a3 3 0 11-6 0 3 3 0 016 0zM2.5 12.5a2.5 2.5 0 115 0 2.5 2.5 0 01-5 0zm8-8a2.5 2.5 0 115 0 2.5 2.5 0 01-5 0zM2 5.5a3 3 0 116 0 3 3 0 01-6 0z"/>
            <path fill="currentColor" d="M5 5.5v5M12.5 9.5v-1M10 7l-3.5-3"/>
          </svg>
          <span>Git Graph</span>
        `;

        tab.addEventListener('click', onTabClick);
      }
    } else {
      // Fallback generic tab
      tab = document.createElement('a');
      tab.id = TAB_ID;
      tab.className = 'gg-tab-link';
      tab.href = '#git-graph';
      tab.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" style="margin-right: 4px; vertical-align: text-bottom;">
          <path fill="currentColor" d="M15 12a3 3 0 11-6 0 3 3 0 016 0zM2.5 12.5a2.5 2.5 0 115 0 2.5 2.5 0 01-5 0zm8-8a2.5 2.5 0 115 0 2.5 2.5 0 01-5 0zM2 5.5a3 3 0 116 0 3 3 0 01-6 0z"/>
          <path fill="currentColor" d="M5 5.5v5M12.5 9.5v-1M10 7l-3.5-3"/>
        </svg>
        <span>Git Graph</span>
      `;
      tab.addEventListener('click', onTabClick);
    }

    tabNav.appendChild(tab);
    return tab;
  }

  function createPanel() {
    const existing = document.getElementById(PANEL_ID);
    if (existing) existing.remove();

    const panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.className = 'gg-panel';
    panel.style.display = 'none';

    panel.innerHTML = `
      <div class="gg-toolbar">
        <div class="gg-toolbar-left">
          <h2 class="gg-title">Commit Graph</h2>
          <span class="gg-commit-count"></span>
        </div>
        <div class="gg-toolbar-right">
          <input type="text" class="gg-search-input" placeholder="Filter commits..." />
          <button class="gg-refresh-btn" title="Refresh">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">
              <path fill="currentColor" d="M8 2.5a5.487 5.487 0 00-4.131 1.869l1.204 1.204A.25.25 0 014.896 6H1.25A.25.25 0 011 5.75V2.104a.25.25 0 01.427-.177l1.38 1.38A7.001 7.001 0 0115 8a.75.75 0 01-1.5 0A5.5 5.5 0 008 2.5zM1.75 8a.75.75 0 01.75.75A5.5 5.5 0 008 14.5a5.487 5.487 0 004.131-1.869l-1.204-1.204A.25.25 0 0111.104 11h3.646a.25.25 0 01.25.25v3.646a.25.25 0 01-.427.177l-1.38-1.38A7.001 7.001 0 011 8.75.75.75 0 011.75 8z"/>
            </svg>
          </button>
        </div>
      </div>
      <div class="gg-header-row">
        <div class="gg-header-graph">Graph</div>
        <div class="gg-header-message">Message</div>
        <div class="gg-header-sha">SHA</div>
        <div class="gg-header-author">Author</div>
        <div class="gg-header-date">Date</div>
      </div>
      <div class="gg-content">
        <div class="gg-loading">
          <div class="gg-spinner"></div>
          <div class="gg-loading-text">Loading commit graph...</div>
        </div>
      </div>
    `;

    // Insert panel after the repo nav / before main content
    const mainContent = document.querySelector('#repo-content-turbo-frame')
      || document.querySelector('.repository-content')
      || document.querySelector('[data-turbo-frame="repo-content-turbo-frame"]')
      || document.querySelector('main');

    if (mainContent) {
      mainContent.parentNode.insertBefore(panel, mainContent);
    } else {
      document.body.appendChild(panel);
    }

    // Wire up refresh button
    panel.querySelector('.gg-refresh-btn').addEventListener('click', () => {
      if (api) api.cache.clear();
      loadGraphData();
    });

    // Wire up search/filter
    let filterTimeout;
    panel.querySelector('.gg-search-input').addEventListener('input', (e) => {
      clearTimeout(filterTimeout);
      filterTimeout = setTimeout(() => filterCommits(e.target.value), 200);
    });

    return panel;
  }

  function filterCommits(query) {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;

    const rows = panel.querySelectorAll('.gg-row');
    const q = query.toLowerCase().trim();

    rows.forEach(row => {
      if (!q) {
        row.style.display = '';
        return;
      }

      const message = row.querySelector('.gg-message')?.textContent.toLowerCase() || '';
      const sha = row.querySelector('.gg-sha-link')?.textContent.toLowerCase() || '';
      const author = row.querySelector('.gg-author-name')?.textContent.toLowerCase() || '';
      const refs = Array.from(row.querySelectorAll('.gg-ref')).map(r => r.textContent.toLowerCase()).join(' ');

      const match = message.includes(q) || sha.includes(q) || author.includes(q) || refs.includes(q);
      row.style.display = match ? '' : 'none';
    });
  }

  async function onTabClick(e) {
    e.preventDefault();
    e.stopPropagation();

    const panel = document.getElementById(PANEL_ID) || createPanel();

    if (panel.style.display === 'none') {
      // Hide other repo content
      hideRepoContent(true);
      panel.style.display = '';

      // Highlight our tab
      setTabActive(true);

      // Load data if needed
      const repoInfo = getRepoInfo();
      const repoKey = `${repoInfo.owner}/${repoInfo.repo}`;
      if (currentRepo !== repoKey) {
        currentRepo = repoKey;
        await loadGraphData();
      }
    } else {
      // Toggle off
      panel.style.display = 'none';
      hideRepoContent(false);
      setTabActive(false);
    }
  }

  function hideRepoContent(hide) {
    const contentAreas = [
      '#repo-content-turbo-frame',
      '.repository-content',
      '[data-turbo-frame="repo-content-turbo-frame"]'
    ];

    for (const sel of contentAreas) {
      const el = document.querySelector(sel);
      if (el) {
        el.style.display = hide ? 'none' : '';
        break;
      }
    }
  }

  function setTabActive(active) {
    const tab = document.getElementById(TAB_ID);
    if (!tab) return;

    const link = tab.querySelector('a') || tab;

    if (active) {
      // Remove selected state from other tabs
      const tabNav = tab.closest('ul, nav');
      if (tabNav) {
        tabNav.querySelectorAll('[aria-current]').forEach(el => {
          el.removeAttribute('aria-current');
        });
        tabNav.querySelectorAll('.selected').forEach(el => {
          el.classList.remove('selected');
          el.classList.add('gg-was-selected');
        });
      }
      link.setAttribute('aria-current', 'page');
      link.classList.add('selected');
    } else {
      link.removeAttribute('aria-current');
      link.classList.remove('selected');
      // Restore previously selected tab
      const tabNav = tab.closest('ul, nav');
      if (tabNav) {
        tabNav.querySelectorAll('.gg-was-selected').forEach(el => {
          el.classList.remove('gg-was-selected');
          el.classList.add('selected');
        });
      }
    }
  }

  async function loadGraphData() {
    if (isLoading) return;
    isLoading = true;

    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;

    const content = panel.querySelector('.gg-content');
    const countEl = panel.querySelector('.gg-commit-count');

    content.innerHTML = `
      <div class="gg-loading">
        <div class="gg-spinner"></div>
        <div class="gg-loading-text">Loading commit graph...</div>
      </div>
    `;

    try {
      const repoInfo = getRepoInfo();

      // (Re)init API each time to pick up the right token for this repo's owner
      api = new GitHubAPI();
      await api.init(repoInfo.owner);

      if (!renderer) {
        renderer = new GraphRenderer();
      }

      const loadingText = content.querySelector('.gg-loading-text');

      const result = await api.getAllCommitsAllBranches(
        repoInfo.owner,
        repoInfo.repo,
        (status) => {
          if (loadingText) loadingText.textContent = status;
        }
      );

      if (result.commits.length === 0) {
        content.innerHTML = '<div class="gg-empty">No commits found. The repository may be empty.</div>';
        countEl.textContent = '';
        isLoading = false;
        return;
      }

      countEl.textContent = `${result.commits.length} commits across ${result.branches.length} branches`;

      const graphRows = renderer.buildGraph(result.commits);
      renderer.renderToContainer(graphRows, content, 100);

      // Insert initial legend (may have unnamed branches)
      const insertLegend = () => {
        const existingLegend = panel.querySelector('.gg-legend');
        if (existingLegend) existingLegend.remove();
        const legend = renderer.buildLegend();
        const headerRow = panel.querySelector('.gg-header-row');
        if (headerRow) {
          headerRow.parentNode.insertBefore(legend, headerRow);
        } else {
          panel.insertBefore(legend, content);
        }
      };
      insertLegend();

      // Resolve historical branch names from PRs for unnamed lanes
      const unnamedLanes = renderer.getUnnamedLanes();
      if (unnamedLanes.size > 0) {
        const mergeShas = Array.from(new Set(unnamedLanes.values()));

        // Show resolving status in the legend area
        const legendEl = panel.querySelector('.gg-legend');
        let resolveStatus = null;
        if (legendEl) {
          resolveStatus = document.createElement('span');
          resolveStatus.className = 'gg-legend-resolving';
          resolveStatus.textContent = 'Resolving branch names from PRs...';
          legendEl.appendChild(resolveStatus);
        }

        try {
          const prNames = await api.getPRBranchNames(
            repoInfo.owner,
            repoInfo.repo,
            mergeShas,
            (status) => { if (resolveStatus) resolveStatus.textContent = status; }
          );
          // Map resolved names back to lane columns
          if (prNames.size > 0) {
            const resolvedNames = new Map();
            for (const [col, mergeSha] of unnamedLanes) {
              if (prNames.has(mergeSha)) {
                resolvedNames.set(col, prNames.get(mergeSha));
              }
            }
            renderer.applyResolvedBranchNames(resolvedNames);
          }
        } catch (e) {
          console.warn('GitGraph: PR branch name resolution failed:', e);
        }

        // Rebuild legend with resolved names
        insertLegend();
      }

    } catch (err) {
      console.error('GitGraph error:', err);
      content.innerHTML = `
        <div class="gg-error">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="24" height="24">
            <path fill="currentColor" d="M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0114.082 15H1.918a1.75 1.75 0 01-1.543-2.575zM8 5a.75.75 0 00-.75.75v2.5a.75.75 0 001.5 0v-2.5A.75.75 0 008 5zm1 6a1 1 0 11-2 0 1 1 0 012 0z"/>
          </svg>
          <div class="gg-error-title">Failed to load commit graph</div>
          <div class="gg-error-message">${escapeHtml(err.message)}</div>
          <div class="gg-error-hint">
            If you're hitting rate limits, add a GitHub Personal Access Token in the
            <a href="#" class="gg-options-link">extension options</a>.
          </div>
        </div>
      `;

      const optionsLink = content.querySelector('.gg-options-link');
      if (optionsLink) {
        optionsLink.addEventListener('click', (e) => {
          e.preventDefault();
          chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS' });
        });
      }
    }

    isLoading = false;
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  // --- Initialization ---

  function initialize() {
    if (!isRepoPage()) return;

    // Don't double-inject
    if (document.getElementById(TAB_ID)) return;

    createTab();
  }

  // Run on page load
  initialize();

  // GitHub uses Turbo (SPA navigation) — watch for page changes
  const observer = new MutationObserver(() => {
    // Debounce
    clearTimeout(observer._timeout);
    observer._timeout = setTimeout(() => {
      if (isRepoPage() && !document.getElementById(TAB_ID)) {
        // Re-inject tab on navigation
        currentRepo = null;
        const panel = document.getElementById(PANEL_ID);
        if (panel) panel.remove();
        initialize();
      }
    }, 300);
  });

  observer.observe(document.body, { childList: true, subtree: true });

  // Also listen for turbo:load events
  document.addEventListener('turbo:load', () => {
    setTimeout(initialize, 100);
  });

  // Listen for popstate (back/forward navigation)
  window.addEventListener('popstate', () => {
    setTimeout(initialize, 100);
  });
})();
