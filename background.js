// Background service worker for Git Graph extension
// Handles GitHub API requests to avoid CORS issues in content scripts

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'GITHUB_API_REQUEST') {
    handleApiRequest(message.url, message.token)
      .then(result => sendResponse(result))
      .catch(err => sendResponse({ error: err.message }));
    return true; // keep channel open for async response
  }

  if (message.type === 'OPEN_OPTIONS') {
    chrome.runtime.openOptionsPage();
    return false;
  }

  if (message.type === 'GET_TOKEN') {
    // Multi-account: find the best matching token for the given username
    const requestedUser = (message.username || '').toLowerCase();
    chrome.storage.sync.get(['github_accounts', 'github_token'], (result) => {
      const accounts = result.github_accounts || [];

      // Try to match by username
      if (requestedUser && accounts.length > 0) {
        const match = accounts.find(a => (a.username || '').toLowerCase() === requestedUser);
        if (match) {
          sendResponse({ token: match.token });
          return;
        }
      }

      // Try to match by repo owner (org accounts)
      const requestedOwner = (message.owner || '').toLowerCase();
      if (requestedOwner && accounts.length > 0) {
        const ownerMatch = accounts.find(a =>
          (a.username || '').toLowerCase() === requestedOwner ||
          (a.orgs || []).map(o => o.toLowerCase()).includes(requestedOwner)
        );
        if (ownerMatch) {
          sendResponse({ token: ownerMatch.token });
          return;
        }
      }

      // Fall back to first account or legacy single token
      if (accounts.length > 0) {
        sendResponse({ token: accounts[0].token });
      } else if (result.github_token) {
        sendResponse({ token: result.github_token });
      } else {
        sendResponse({ token: '' });
      }
    });
    return true;
  }

  if (message.type === 'GET_ALL_ACCOUNTS') {
    chrome.storage.sync.get(['github_accounts'], (result) => {
      sendResponse({ accounts: result.github_accounts || [] });
    });
    return true;
  }

  if (message.type === 'SAVE_ACCOUNTS') {
    chrome.storage.sync.set({ github_accounts: message.accounts }, () => {
      sendResponse({ success: true });
    });
    return true;
  }
});

async function handleApiRequest(url, token) {
  // The /commits/{sha}/pulls endpoint may need the groot preview Accept header
  const isPullsEndpoint = /\/commits\/[a-f0-9]+\/pulls/.test(url);
  const headers = {
    'Accept': isPullsEndpoint
      ? 'application/vnd.github.groot-preview+json'
      : 'application/vnd.github.v3+json',
    'User-Agent': 'GitGraphForGitHub-Extension'
  };
  if (token) {
    headers['Authorization'] = `token ${token}`;
  }

  const response = await fetch(url, { headers });

  if (!response.ok) {
    const rateLimitRemaining = response.headers.get('X-RateLimit-Remaining');
    if (response.status === 403 && rateLimitRemaining === '0') {
      throw new Error('GitHub API rate limit exceeded. Add a Personal Access Token in extension options.');
    }
    if (response.status === 404) {
      throw new Error('Repository not found (404). If this is a private repo, add a Personal Access Token with "repo" scope in extension options.');
    }
    if (response.status === 401) {
      throw new Error('Authentication failed (401). Your Personal Access Token may be invalid or expired. Update it in extension options.');
    }
    throw new Error(`GitHub API error: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();

  // Extract pagination link header
  const linkHeader = response.headers.get('Link');
  let nextUrl = null;
  if (linkHeader) {
    const match = linkHeader.match(/<([^>]+)>;\s*rel="next"/);
    if (match) nextUrl = match[1];
  }

  return { data, nextUrl };
}
