# GitHub Upload Setup

This repository contains a local server and must not publish complaint workbooks or API keys.

## Before Uploading

Run the same checks used by GitHub Actions:

```bash
npm run ci
git status --short
git diff --check
```

Confirm that `.env`, uploaded workbooks, `uploads/`, `data/`, and generated `dist/` files are not staged.

## Connect Your Repository

The current `origin` points to the upstream Pixel Agents project. Create an empty repository in your GitHub account, then preserve upstream and add your repository:

```bash
git remote rename origin upstream
git remote add origin https://github.com/YOUR_ID/YOUR_REPOSITORY.git
git remote -v
```

Commit and push intentionally:

```bash
git add .
git commit -m "Add OpenRouter civil complaint agents"
git push -u origin HEAD
```

GitHub Actions runs type checks, lint, tests, and a production build on pushes to `main` and on pull requests.

## Secrets And Deployment

Do not commit `OPENROUTER_API_KEY`. For a server hosting platform, add it through that platform's secret or environment-variable settings.

GitHub Pages cannot run this application because it requires a Node.js server and an API secret. Keep the server bound to `127.0.0.1` when processing real complaints. Public hosting requires authentication, access controls, encrypted storage policy, audit logging, and a privacy review before use.
