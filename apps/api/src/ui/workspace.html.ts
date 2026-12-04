export const workspaceHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>MoonWitness — Status</title>
    <link rel="stylesheet" href="/workspace/assets/workspace.css" />
  </head>
  <body>
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark">MW</span>
        <div>
          <h1>Status</h1>
          <p class="brand-sub">Read-only repository observation</p>
        </div>
      </div>
      <div class="topbar-actions" id="session-actions" hidden>
        <button type="button" id="refresh-button" class="btn btn-primary">Refresh</button>
        <button type="button" id="signout-button" class="btn btn-secondary">Sign Out</button>
      </div>
    </header>

    <main class="shell">
      <section id="login-panel" class="panel">
        <h2>Sign in</h2>
        <form id="login-form" class="form-grid" autocomplete="off">
          <label class="field">
            <span>Login</span>
            <input type="text" id="login-input" name="login" required autocomplete="username" />
          </label>
          <label class="field">
            <span>Password</span>
            <input type="password" id="password-input" name="password" required autocomplete="current-password" />
          </label>
          <div class="form-actions">
            <button type="submit" id="login-button" class="btn btn-primary">Sign In</button>
          </div>
        </form>
        <p id="login-message" class="message" role="status"></p>
      </section>

      <section id="status-panel" class="panel" hidden>
        <div class="status-head">
          <div>
            <h2>Status</h2>
            <p id="status-meta" class="muted"></p>
          </div>
        </div>

        <div id="summary-cards" class="cards"></div>

        <div class="toolbar">
          <label class="field">
            <span>Search</span>
            <input type="search" id="search-input" placeholder="repo, branch, profile" />
          </label>
          <label class="field">
            <span>Status</span>
            <select id="status-filter">
              <option value="">All</option>
              <option value="clean">Clean</option>
              <option value="dirty">Dirty</option>
              <option value="missing">Missing</option>
              <option value="mismatch">Mismatch</option>
              <option value="orphan">Orphan</option>
            </select>
          </label>
        </div>

        <p id="status-message" class="message" role="status"></p>

        <div class="table-wrap">
          <table class="grid">
            <thead>
              <tr>
                <th scope="col">Repo</th>
                <th scope="col">Profile</th>
                <th scope="col">Status</th>
                <th scope="col">Branch</th>
                <th scope="col">Head</th>
                <th scope="col">Dirty</th>
                <th scope="col">Remote</th>
                <th scope="col">Branch Match</th>
                <th scope="col">Manifest Branch</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody id="repo-rows"></tbody>
          </table>
        </div>
      </section>
    </main>

    <script src="/workspace/assets/workspace.js"></script>
  </body>
</html>
`;
