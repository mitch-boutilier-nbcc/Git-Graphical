// Graph rendering engine - builds a visual commit graph similar to git log --graph

class GraphRenderer {
  constructor() {
    // Color palette for graph lanes
    this.colors = [
      '#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4',
      '#42d4f4', '#f032e6', '#bfef45', '#fabed4', '#469990',
      '#dcbeff', '#9A6324', '#800000', '#aaffc3', '#808000',
      '#000075', '#a9a9a9'
    ];
  }

  /**
   * Build the graph layout from commits.
   * Each commit gets assigned a column (lane) and connection lines to parents.
   */
  buildGraph(commits) {
    if (!commits || commits.length === 0) return [];

    const shaToIndex = new Map();
    commits.forEach((c, i) => shaToIndex.set(c.sha, i));

    // activeLanes: array of SHA strings representing active graph lanes
    // Each lane tracks which commit SHA it's "waiting for" (heading toward)
    let activeLanes = [];
    const graphRows = [];

    // Legend tracking: record every column that appears and collect branch names per column
    this.laneColors = new Map(); // column index -> Set of branch names (or empty if unnamed)
    this.allUsedColumns = new Set();
    this.unnamedLaneMergeCommits = new Map(); // column index -> merge commit SHA that spawned this lane

    for (let i = 0; i < commits.length; i++) {
      const commit = commits[i];
      const sha = commit.sha;
      const parents = commit.parents || [];

      // Find which lane this commit occupies
      let col = activeLanes.indexOf(sha);
      let isNew = false;

      if (col === -1) {
        // This commit isn't in any lane yet — new branch head
        // Find first empty slot or add new lane
        col = activeLanes.indexOf(null);
        if (col === -1) {
          col = activeLanes.length;
          activeLanes.push(sha);
        } else {
          activeLanes[col] = sha;
        }
        isNew = true;
      }

      // Track this column as used
      this.allUsedColumns.add(col);

      // Record branch names for this column
      if (commit.branches && commit.branches.length > 0) {
        if (!this.laneColors.has(col)) this.laneColors.set(col, new Set());
        for (const branchName of commit.branches) {
          this.laneColors.get(col).add(branchName);
        }
      }

      const row = {
        commit,
        col,
        totalCols: activeLanes.length,
        connections: [], // { fromCol, toCol, type: 'straight'|'merge'|'branch' }
        activeLanes: [...activeLanes],
        isNew
      };

      // Process parents
      if (parents.length === 0) {
        // Root commit — lane ends
        activeLanes[col] = null;
      } else {
        const firstParent = parents[0];

        // First parent continues in the same lane
        activeLanes[col] = firstParent;

        row.connections.push({
          fromCol: col,
          toCol: col,
          type: 'straight',
          parentSha: firstParent
        });

        // Additional parents (merge commits)
        for (let p = 1; p < parents.length; p++) {
          const parentSha = parents[p];
          let parentCol = activeLanes.indexOf(parentSha);

          if (parentCol === -1) {
            // Parent not in any lane yet - allocate new lane
            parentCol = activeLanes.indexOf(null);
            if (parentCol === -1) {
              parentCol = activeLanes.length;
              activeLanes.push(parentSha);
            } else {
              activeLanes[parentCol] = parentSha;
            }
            // Track the new lane column
            this.allUsedColumns.add(parentCol);
            if (!this.laneColors.has(parentCol)) this.laneColors.set(parentCol, new Set());
            // Record the merge commit that spawned this lane (for PR lookup)
            if (!this.unnamedLaneMergeCommits.has(parentCol)) {
              this.unnamedLaneMergeCommits.set(parentCol, commit.sha);
            }

            row.connections.push({
              fromCol: col,
              toCol: parentCol,
              type: 'branch',
              parentSha
            });
          } else {
            row.connections.push({
              fromCol: col,
              toCol: parentCol,
              type: 'merge',
              parentSha
            });
          }
        }
      }

      // Collapse empty trailing lanes
      while (activeLanes.length > 0 && activeLanes[activeLanes.length - 1] === null) {
        activeLanes.pop();
      }

      row.totalCols = Math.max(activeLanes.length, col + 1);
      graphRows.push(row);
    }

    // Pass-through lanes also use columns — scan activeLanes across all rows
    for (const gRow of graphRows) {
      for (let l = 0; l < gRow.activeLanes.length; l++) {
        if (gRow.activeLanes[l] !== null) {
          this.allUsedColumns.add(l);
        }
      }
    }

    return graphRows;
  }

  /**
   * Return a map of column -> merge commit SHA for lanes that have no branch name.
   * Used to look up PR data for historical branch naming.
   */
  getUnnamedLanes() {
    const unnamed = new Map();
    for (const [col, mergeSha] of this.unnamedLaneMergeCommits) {
      const names = this.laneColors.has(col) ? this.laneColors.get(col) : new Set();
      if (names.size === 0) {
        unnamed.set(col, mergeSha);
      }
    }
    return unnamed;
  }

  /**
   * Inject resolved PR branch names into lane colors for unnamed lanes.
   * @param {Map<number, string>} resolvedNames - column index -> branch name from PR
   */
  applyResolvedBranchNames(resolvedNames) {
    for (const [col, branchName] of resolvedNames) {
      if (!this.laneColors.has(col)) this.laneColors.set(col, new Set());
      this.laneColors.get(col).add(branchName);
    }
  }

  /**
   * Render graph rows to an SVG + HTML table
   */
  renderToContainer(graphRows, container, displayLimit = 0) {
    if (!graphRows || graphRows.length === 0) {
      container.innerHTML = '<div class="gg-empty">No commits found.</div>';
      return;
    }

    const totalRows = graphRows.length;
    const limitedRows = displayLimit > 0 ? graphRows.slice(0, displayLimit) : graphRows;
    const hasMore = displayLimit > 0 && totalRows > displayLimit;

    const ROW_HEIGHT = 32;
    const COL_WIDTH = 16;
    const NODE_RADIUS = 4;
    const PADDING_LEFT = 8;

    // Calculate max columns for SVG width
    let maxCols = 0;
    for (const row of graphRows) {
      maxCols = Math.max(maxCols, row.totalCols);
    }
    const svgWidth = maxCols * COL_WIDTH + PADDING_LEFT * 2;

    const table = document.createElement('div');
    table.className = 'gg-table';

    // Create the scrollable wrapper
    const wrapper = document.createElement('div');
    wrapper.className = 'gg-scroll-wrapper';

    // Build each row
    for (let i = 0; i < limitedRows.length; i++) {
      const row = limitedRows[i];
      const commit = row.commit;

      const rowEl = document.createElement('div');
      rowEl.className = 'gg-row';
      rowEl.dataset.sha = commit.sha;

      // --- Graph cell (SVG) ---
      const graphCell = document.createElement('div');
      graphCell.className = 'gg-graph-cell';
      graphCell.style.width = svgWidth + 'px';
      graphCell.style.minWidth = svgWidth + 'px';

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', svgWidth);
      svg.setAttribute('height', ROW_HEIGHT);
      svg.style.display = 'block';

      const cx = PADDING_LEFT + row.col * COL_WIDTH + COL_WIDTH / 2;
      const cy = ROW_HEIGHT / 2;

      // Draw pass-through lanes (lanes that are active but not this commit)
      for (let l = 0; l < row.activeLanes.length; l++) {
        if (row.activeLanes[l] !== null && l !== row.col) {
          const lx = PADDING_LEFT + l * COL_WIDTH + COL_WIDTH / 2;
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          line.setAttribute('x1', lx);
          line.setAttribute('y1', 0);
          line.setAttribute('x2', lx);
          line.setAttribute('y2', ROW_HEIGHT);
          line.setAttribute('stroke', this.getColor(l));
          line.setAttribute('stroke-width', '2');
          svg.appendChild(line);
        }
      }

      // Draw connections from this commit to parents
      for (const conn of row.connections) {
        const fromX = PADDING_LEFT + conn.fromCol * COL_WIDTH + COL_WIDTH / 2;
        const toX = PADDING_LEFT + conn.toCol * COL_WIDTH + COL_WIDTH / 2;

        if (conn.type === 'straight') {
          // Straight line down from commit node
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          line.setAttribute('x1', fromX);
          line.setAttribute('y1', cy);
          line.setAttribute('x2', toX);
          line.setAttribute('y2', ROW_HEIGHT);
          line.setAttribute('stroke', this.getColor(conn.toCol));
          line.setAttribute('stroke-width', '2');
          svg.appendChild(line);

          // Line from top to commit node
          const lineTop = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          lineTop.setAttribute('x1', fromX);
          lineTop.setAttribute('y1', 0);
          lineTop.setAttribute('x2', fromX);
          lineTop.setAttribute('y2', cy);
          lineTop.setAttribute('stroke', this.getColor(conn.fromCol));
          lineTop.setAttribute('stroke-width', '2');
          if (row.isNew) lineTop.setAttribute('stroke-opacity', '0'); // no line above new branch head
          svg.appendChild(lineTop);
        } else {
          // Merge or branch line — curve from commit to target lane
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          const midY = ROW_HEIGHT;
          const d = `M ${fromX} ${cy} C ${fromX} ${midY}, ${toX} ${cy}, ${toX} ${midY}`;
          path.setAttribute('d', d);
          path.setAttribute('stroke', this.getColor(conn.toCol));
          path.setAttribute('stroke-width', '2');
          path.setAttribute('fill', 'none');
          svg.appendChild(path);
        }
      }

      // Draw commit node
      const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      circle.setAttribute('cx', cx);
      circle.setAttribute('cy', cy);
      circle.setAttribute('r', NODE_RADIUS);
      circle.setAttribute('fill', this.getColor(row.col));
      circle.setAttribute('stroke', '#fff');
      circle.setAttribute('stroke-width', '1.5');

      // Merge commits get a larger node
      if (commit.parents.length > 1) {
        circle.setAttribute('r', NODE_RADIUS + 1.5);
      }

      svg.appendChild(circle);
      graphCell.appendChild(svg);
      rowEl.appendChild(graphCell);

      // --- Info cell ---
      const infoCell = document.createElement('div');
      infoCell.className = 'gg-info-cell';

      // Refs (branches, tags)
      if (commit.branches.length > 0 || commit.tags.length > 0) {
        const refsEl = document.createElement('span');
        refsEl.className = 'gg-refs';

        for (const branch of commit.branches) {
          const badge = document.createElement('span');
          badge.className = 'gg-ref gg-branch-ref';
          badge.textContent = branch;
          refsEl.appendChild(badge);
        }

        for (const tag of commit.tags) {
          const badge = document.createElement('span');
          badge.className = 'gg-ref gg-tag-ref';
          badge.textContent = tag;
          refsEl.appendChild(badge);
        }

        infoCell.appendChild(refsEl);
      }

      // Commit message
      const msgEl = document.createElement('a');
      msgEl.className = 'gg-message';
      msgEl.textContent = commit.message;
      msgEl.href = commit.htmlUrl;
      msgEl.title = commit.message;
      infoCell.appendChild(msgEl);

      rowEl.appendChild(infoCell);

      // --- SHA cell ---
      const shaCell = document.createElement('div');
      shaCell.className = 'gg-sha-cell';
      const shaLink = document.createElement('a');
      shaLink.href = commit.htmlUrl;
      shaLink.textContent = commit.shortSha;
      shaLink.className = 'gg-sha-link';
      shaCell.appendChild(shaLink);
      rowEl.appendChild(shaCell);

      // --- Author cell ---
      const authorCell = document.createElement('div');
      authorCell.className = 'gg-author-cell';

      if (commit.avatarUrl) {
        const avatar = document.createElement('img');
        avatar.src = commit.avatarUrl + '&s=32';
        avatar.className = 'gg-avatar';
        avatar.width = 16;
        avatar.height = 16;
        avatar.alt = commit.author;
        authorCell.appendChild(avatar);
      }

      const authorName = document.createElement('span');
      authorName.className = 'gg-author-name';
      authorName.textContent = commit.author;
      authorCell.appendChild(authorName);
      rowEl.appendChild(authorCell);

      // --- Date cell ---
      const dateCell = document.createElement('div');
      dateCell.className = 'gg-date-cell';
      dateCell.textContent = this.formatDate(commit.date);
      dateCell.title = commit.date.toISOString();
      rowEl.appendChild(dateCell);

      wrapper.appendChild(rowEl);
    }

    table.appendChild(wrapper);

    // Load More button
    if (hasMore) {
      const loadMoreWrap = document.createElement('div');
      loadMoreWrap.className = 'gg-load-more-wrap';
      const loadMoreBtn = document.createElement('button');
      loadMoreBtn.className = 'gg-load-more-btn';
      loadMoreBtn.textContent = `Load more commits (showing ${limitedRows.length} of ${totalRows})`;
      loadMoreBtn.addEventListener('click', () => {
        this.renderToContainer(graphRows, container, displayLimit + 100);
      });
      loadMoreWrap.appendChild(loadMoreBtn);
      table.appendChild(loadMoreWrap);
    }

    container.innerHTML = '';
    container.appendChild(table);
  }

  /**
   * Build and return a legend element mapping graph line colors to branch names.
   * Shows every color that appears in the graph, with branch names where known.
   */
  buildLegend() {
    const legend = document.createElement('div');
    legend.className = 'gg-legend';

    const toggle = document.createElement('button');
    toggle.className = 'gg-legend-toggle';
    toggle.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="14" height="14" style="vertical-align: text-bottom; margin-right: 4px;">
        <path fill="currentColor" d="M1 2.75A.75.75 0 011.75 2h12.5a.75.75 0 010 1.5H1.75A.75.75 0 011 2.75zm0 5A.75.75 0 011.75 7h12.5a.75.75 0 010 1.5H1.75A.75.75 0 011 7.75zm0 5A.75.75 0 011.75 12h12.5a.75.75 0 010 1.5H1.75a.75.75 0 01-.75-.75z"/>
      </svg>
      Branch Legend
      <svg class="gg-legend-chevron" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="12" height="12" style="margin-left: 4px; vertical-align: text-bottom; transition: transform 0.2s;">
        <path fill="currentColor" d="M12.78 5.22a.749.749 0 010 1.06l-4.25 4.25a.749.749 0 01-1.06 0L3.22 6.28a.749.749 0 111.06-1.06L8 8.939l3.72-3.719a.749.749 0 011.06 0z"/>
      </svg>
    `;

    const content = document.createElement('div');
    content.className = 'gg-legend-content';
    content.style.display = 'none';

    if (!this.allUsedColumns || this.allUsedColumns.size === 0) {
      content.innerHTML = '<span class="gg-legend-empty">No branch data available</span>';
    } else {
      // Build legend entries: one per used column, sorted by column index
      const sortedCols = Array.from(this.allUsedColumns).sort((a, b) => a - b);

      // Collect entries as [label, colIndex] pairs
      const entries = [];
      let unnamedCount = 0;
      for (const col of sortedCols) {
        const names = this.laneColors.has(col) ? this.laneColors.get(col) : new Set();
        if (names.size > 0) {
          // Named lane — one entry per branch name sharing this color
          for (const name of names) {
            entries.push({ label: name, col, isNamed: true });
          }
        } else {
          // Unnamed lane — historical or deleted branch
          unnamedCount++;
          entries.push({ label: `(unnamed branch ${unnamedCount})`, col, isNamed: false });
        }
      }

      // Sort: named branches first (common ones prioritized), then unnamed
      const priority = ['main', 'master', 'develop', 'development', 'staging', 'release'];
      entries.sort((a, b) => {
        // Named before unnamed
        if (a.isNamed && !b.isNamed) return -1;
        if (!a.isNamed && b.isNamed) return 1;
        if (a.isNamed && b.isNamed) {
          const ai = priority.indexOf(a.label);
          const bi = priority.indexOf(b.label);
          if (ai !== -1 && bi !== -1) return ai - bi;
          if (ai !== -1) return -1;
          if (bi !== -1) return 1;
          return a.label.localeCompare(b.label);
        }
        // Both unnamed — sort by column
        return a.col - b.col;
      });

      for (const entry of entries) {
        const item = document.createElement('div');
        item.className = 'gg-legend-item';

        const swatch = document.createElement('span');
        swatch.className = 'gg-legend-swatch';
        swatch.style.backgroundColor = this.getColor(entry.col);

        const label = document.createElement('span');
        label.className = 'gg-legend-label';
        if (!entry.isNamed) label.classList.add('gg-legend-label-unnamed');
        label.textContent = entry.label;

        item.appendChild(swatch);
        item.appendChild(label);
        content.appendChild(item);
      }
    }

    toggle.addEventListener('click', () => {
      const isOpen = content.style.display !== 'none';
      content.style.display = isOpen ? 'none' : 'flex';
      const chevron = toggle.querySelector('.gg-legend-chevron');
      if (chevron) chevron.style.transform = isOpen ? '' : 'rotate(180deg)';
    });

    legend.appendChild(toggle);
    legend.appendChild(content);
    return legend;
  }

  getColor(index) {
    return this.colors[index % this.colors.length];
  }

  formatDate(date) {
    const now = new Date();
    const diffMs = now - date;
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 30) return `${diffDays}d ago`;

    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    if (date.getFullYear() === now.getFullYear()) {
      return `${months[date.getMonth()]} ${date.getDate()}`;
    }
    return `${months[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
  }
}

// GraphRenderer is available in content script context via manifest content_scripts
