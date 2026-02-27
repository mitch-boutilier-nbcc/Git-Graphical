// Options page script — multi-account management

document.addEventListener('DOMContentLoaded', () => {
  const accountListEl = document.getElementById('account-list');
  const addBtn = document.getElementById('add-account');
  const saveBtn = document.getElementById('save-all');
  const statusEl = document.getElementById('status');

  let accounts = [];

  function showStatus(msg, isError) {
    statusEl.textContent = msg;
    statusEl.style.color = isError ? '#cf222e' : '#1a7f37';
    statusEl.classList.add('show');
    setTimeout(() => statusEl.classList.remove('show'), 2500);
  }

  function renderAccounts() {
    accountListEl.innerHTML = '';

    if (accounts.length === 0) {
      accountListEl.innerHTML = '<div class="empty-state">No accounts added yet. Click "+ Add Account" to get started.</div>';
      return;
    }

    accounts.forEach((account, index) => {
      const card = document.createElement('div');
      card.className = 'account-card';

      card.innerHTML = `
        <div class="account-card-header">
          <span class="account-card-label">${account.label || 'Account ' + (index + 1)}</span>
          <button class="btn btn-danger btn-sm" data-remove="${index}">Remove</button>
        </div>
        <div class="account-card-fields">
          <div class="field-group">
            <label>Label</label>
            <input type="text" data-field="label" data-index="${index}"
              value="${escapeAttr(account.label || '')}"
              placeholder="e.g. Personal, Work" />
          </div>
          <div class="field-group">
            <label>GitHub Username</label>
            <input type="text" data-field="username" data-index="${index}"
              value="${escapeAttr(account.username || '')}"
              placeholder="your-github-username" />
          </div>
          <div class="field-group">
            <label>Organizations (comma-separated)</label>
            <input type="text" data-field="orgs" data-index="${index}"
              value="${escapeAttr((account.orgs || []).join(', '))}"
              placeholder="e.g. my-company, my-org" />
          </div>
          <div class="field-group">
            <label>Personal Access Token</label>
            <input type="password" data-field="token" data-index="${index}"
              value="${escapeAttr(account.token || '')}"
              placeholder="ghp_xxxxxxxxxxxxxxxxxxxx" autocomplete="off" />
          </div>
        </div>
      `;

      accountListEl.appendChild(card);
    });

    // Wire remove buttons
    accountListEl.querySelectorAll('[data-remove]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.remove);
        accounts.splice(idx, 1);
        renderAccounts();
      });
    });

    // Wire input changes
    accountListEl.querySelectorAll('input[data-field]').forEach(input => {
      input.addEventListener('input', () => {
        const idx = parseInt(input.dataset.index);
        const field = input.dataset.field;

        if (field === 'orgs') {
          accounts[idx].orgs = input.value.split(',').map(s => s.trim()).filter(Boolean);
        } else {
          accounts[idx][field] = input.value;
        }

        // Update card label in real-time
        if (field === 'label') {
          const card = input.closest('.account-card');
          const labelEl = card.querySelector('.account-card-label');
          labelEl.textContent = input.value || 'Account ' + (idx + 1);
        }
      });
    });
  }

  function escapeAttr(str) {
    return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // Load accounts
  chrome.runtime.sendMessage({ type: 'GET_ALL_ACCOUNTS' }, (response) => {
    if (response && response.accounts && response.accounts.length > 0) {
      accounts = response.accounts;
    } else {
      // Migrate legacy single token if present
      chrome.storage.sync.get(['github_token'], (result) => {
        if (result.github_token) {
          accounts = [{
            label: 'Migrated Account',
            username: '',
            orgs: [],
            token: result.github_token
          }];
          showStatus('Migrated existing token. Please add your username and save.', false);
        }
        renderAccounts();
      });
      return;
    }
    renderAccounts();
  });

  addBtn.addEventListener('click', () => {
    accounts.push({ label: '', username: '', orgs: [], token: '' });
    renderAccounts();
    // Scroll to and focus the new card
    const lastCard = accountListEl.lastElementChild;
    if (lastCard) {
      lastCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      const firstInput = lastCard.querySelector('input');
      if (firstInput) setTimeout(() => firstInput.focus(), 100);
    }
  });

  saveBtn.addEventListener('click', () => {
    // Validate
    for (let i = 0; i < accounts.length; i++) {
      if (!accounts[i].token) {
        showStatus(`Account ${i + 1}: Token is required`, true);
        return;
      }
      if (!accounts[i].username) {
        showStatus(`Account ${i + 1}: Username is required`, true);
        return;
      }
    }

    chrome.runtime.sendMessage(
      { type: 'SAVE_ACCOUNTS', accounts },
      (response) => {
        if (response && response.success) {
          showStatus('All accounts saved!', false);
        } else {
          showStatus('Failed to save', true);
        }
      }
    );
  });
});
