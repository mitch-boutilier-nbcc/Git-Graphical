# Git Graph for GitHub

A Chrome/Edge extension that adds a **Git Graph** tab to GitHub repository pages, showing a visual commit tree similar to `git log --oneline --graph --all`.

## Features

- **Visual commit graph** with colored lanes for branches and merge lines
- **Branch & tag labels** displayed inline on commits
- **Search/filter** commits by message, SHA, author, or branch name
- **GitHub API integration** with pagination to fetch all branches and commits
- **Dark mode support** — adapts to GitHub's theme
- **SPA-aware** — works with GitHub's Turbo navigation
- **Private repo support** — via Personal Access Token (PAT)

## Installation

### Chrome
1. Open `chrome://extensions/`
2. Enable **Developer mode** (toggle in top-right)
3. Click **Load unpacked**
4. Select the `Extension` folder

### Edge
1. Open `edge://extensions/`
2. Enable **Developer mode** (toggle in bottom-left)
3. Click **Load unpacked**
4. Select the `Extension` folder

## Setup (Optional but Recommended)

Without a GitHub token, the API rate limit is **60 requests/hour**. With a token it's **5,000/hour**.

1. Go to extension options (right-click extension icon → Options, or find it in `chrome://extensions`)
2. Create a [GitHub Personal Access Token](https://github.com/settings/tokens/new?scopes=repo&description=Git+Graph+Extension) with `repo` scope
3. Paste the token and click **Save**

## Usage

1. Navigate to any GitHub repository
2. Click the **Git Graph** tab in the repository navigation bar
3. The extension fetches commits from all branches and renders the graph
4. Use the search box to filter commits
5. Click the refresh button to reload data

## Architecture

| File | Purpose |
|------|---------|
| `manifest.json` | Extension manifest (Manifest V3) |
| `background.js` | Service worker — proxies GitHub API requests |
| `github-api.js` | GitHub REST API client with caching and pagination |
| `graph-renderer.js` | Graph layout algorithm + SVG rendering |
| `content.js` | Injects the Git Graph tab into GitHub repo pages |
| `graph.css` | Styles matching GitHub's design system |
| `options.html/js` | Token configuration page |

## How It Works

1. **Content script** detects GitHub repository pages and injects a "Git Graph" tab
2. When clicked, the **GitHub API client** fetches all branches, tags, and commits
3. The **graph renderer** assigns commits to lanes (columns) based on parent relationships
4. Each row is rendered as an SVG graph cell + commit metadata (message, SHA, author, date)
5. Branch/merge connections are drawn as lines and curves between lanes

## Notes

- The extension uses GitHub's REST API v3 (not GraphQL) for broad compatibility
- Commit history is fetched per-branch; very large repos may take a few seconds
- Results are cached for 5 minutes to reduce API calls
- Your PAT is stored locally in browser extension storage and only sent to `api.github.com`
