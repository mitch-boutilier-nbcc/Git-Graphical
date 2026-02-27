// GitHub API client - fetches commits, branches, and tags via background script

class GitHubAPI {
  constructor() {
    this.token = '';
    this.cache = new Map();
    this.cacheExpiry = 5 * 60 * 1000; // 5 minutes
  }

  async init(owner) {
    const username = this.detectCurrentUser();
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { type: 'GET_TOKEN', username, owner: owner || '' },
        (response) => {
          if (response && response.token) {
            this.token = response.token;
          }
          resolve();
        }
      );
    });
  }

  detectCurrentUser() {
    // GitHub puts the logged-in username in a meta tag
    const meta = document.querySelector('meta[name="user-login"]');
    if (meta) return meta.getAttribute('content') || '';
    return '';
  }

  async apiRequest(url) {
    const cached = this.cache.get(url);
    if (cached && Date.now() - cached.time < this.cacheExpiry) {
      return cached.result;
    }

    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        { type: 'GITHUB_API_REQUEST', url, token: this.token },
        (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (response.error) {
            reject(new Error(response.error));
            return;
          }
          this.cache.set(url, { result: response, time: Date.now() });
          resolve(response);
        }
      );
    });
  }

  async fetchAllPages(baseUrl, maxPages = 20) {
    let allData = [];
    let url = baseUrl;
    let page = 0;

    while (url && page < maxPages) {
      const result = await this.apiRequest(url);
      allData = allData.concat(result.data);
      url = result.nextUrl;
      page++;
    }

    return allData;
  }

  async getBranches(owner, repo) {
    const url = `https://api.github.com/repos/${owner}/${repo}/branches?per_page=100`;
    return this.fetchAllPages(url, 10);
  }

  async getTags(owner, repo) {
    const url = `https://api.github.com/repos/${owner}/${repo}/tags?per_page=100`;
    return this.fetchAllPages(url, 5);
  }

  async getCommits(owner, repo, sha, perPage = 100, maxPages = 10) {
    const url = `https://api.github.com/repos/${owner}/${repo}/commits?sha=${sha}&per_page=${perPage}`;
    return this.fetchAllPages(url, maxPages);
  }

  async getDefaultBranch(owner, repo) {
    const url = `https://api.github.com/repos/${owner}/${repo}`;
    const result = await this.apiRequest(url);
    return result.data.default_branch;
  }

  /**
   * Fetch associated PRs for a list of merge commit SHAs.
   * Returns a Map of commitSha -> headBranchRef (the PR source branch name).
   * Fetches in parallel with concurrency limit to avoid hammering the API.
   */
  async getPRBranchNames(owner, repo, mergeShas, onProgress) {
    const result = new Map(); // sha -> branch name
    if (!mergeShas || mergeShas.length === 0) return result;

    const CONCURRENCY = 5;
    let completed = 0;

    const fetchOne = async (sha) => {
      try {
        const url = `https://api.github.com/repos/${owner}/${repo}/commits/${sha}/pulls`;
        const response = await this.apiRequest(url);
        const pulls = response.data;
        if (Array.isArray(pulls) && pulls.length > 0) {
          // Use the first (most relevant) PR's head ref
          const pr = pulls[0];
          if (pr.head && pr.head.ref) {
            result.set(sha, pr.head.ref);
          }
        }
      } catch (e) {
        // Non-critical — just skip this commit
        console.warn(`GitGraph: Failed to fetch PRs for ${sha}:`, e.message);
      }
      completed++;
      if (onProgress) onProgress(`Resolving branch names... (${completed}/${mergeShas.length})`);
    };

    // Process in batches for controlled concurrency
    for (let i = 0; i < mergeShas.length; i += CONCURRENCY) {
      const batch = mergeShas.slice(i, i + CONCURRENCY).map(sha => fetchOne(sha));
      await Promise.all(batch);
    }

    return result;
  }

  async getAllCommitsAllBranches(owner, repo, onProgress) {
    if (onProgress) onProgress('Fetching repository info...');
    const defaultBranch = await this.getDefaultBranch(owner, repo);

    if (onProgress) onProgress('Fetching branches...');
    const branches = await this.getBranches(owner, repo);

    if (onProgress) onProgress('Fetching tags...');
    const tags = await this.getTags(owner, repo);

    const commitMap = new Map();
    const branchMap = new Map(); // sha -> branch names
    const tagMap = new Map();    // sha -> tag names

    // Map branch names to their head commit SHAs
    for (const branch of branches) {
      const sha = branch.commit.sha;
      if (!branchMap.has(sha)) branchMap.set(sha, []);
      branchMap.get(sha).push(branch.name);
    }

    // Map tag names to their commit SHAs
    for (const tag of tags) {
      const sha = tag.commit.sha;
      if (!tagMap.has(sha)) tagMap.set(sha, []);
      tagMap.get(sha).push(tag.name);
    }

    // Fetch commits from each branch
    let branchIndex = 0;
    for (const branch of branches) {
      branchIndex++;
      if (onProgress) onProgress(`Fetching commits from branch ${branchIndex}/${branches.length}: ${branch.name}...`);

      try {
        const commits = await this.getCommits(owner, repo, branch.name);
        for (const commit of commits) {
          if (!commitMap.has(commit.sha)) {
            commitMap.set(commit.sha, {
              sha: commit.sha,
              shortSha: commit.sha.substring(0, 7),
              message: commit.commit.message.split('\n')[0],
              author: commit.commit.author.name,
              authorEmail: commit.commit.author.email,
              date: new Date(commit.commit.author.date),
              parents: commit.parents.map(p => p.sha),
              branches: branchMap.get(commit.sha) || [],
              tags: tagMap.get(commit.sha) || [],
              avatarUrl: commit.author ? commit.author.avatar_url : null,
              authorLogin: commit.author ? commit.author.login : null,
              htmlUrl: commit.html_url
            });
          }
        }
      } catch (e) {
        console.warn(`GitGraph: Failed to fetch commits for branch ${branch.name}:`, e);
      }
    }

    // Sort commits by date descending
    const allCommits = Array.from(commitMap.values());
    allCommits.sort((a, b) => b.date - a.date);

    return {
      commits: allCommits,
      branches,
      tags,
      defaultBranch
    };
  }
}

// GitHubAPI is available in content script context via manifest content_scripts
