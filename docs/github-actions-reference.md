# GitHub Actions — engineering reference

Scope: Soft Web Services, ChopChow, Well Durham and future client projects. Recommended practice, not a claim that every repository implements it.

## Purpose
GitHub Actions is a CI/CD and automation platform, not a programming language. YAML in .github/workflows defines events, jobs, runners and steps; application and maintenance logic stays in JavaScript/Node.js. Run the same scripts locally or in CI. CI means continuous integration; CD means continuous delivery/deployment.

## When to use it
- Pull requests: lint, unit/integration tests, builds and security checks before merge.
- Manual workflows: read-only diagnostics, performance benchmarks, reviewed maintenance tasks.
- Scheduled workflows: bounded non-critical audits; schedules are not guaranteed exact.
- Artifacts: retain sanitized test reports and benchmark results for comparison.

## Alternatives within our stack
Node/npm scripts locally: simplest and portable, but require a person or runner.
Vercel and Render native builds/deployments: keep existing hosting automation; useful for build validation, not a general replacement for cross-repository testing.
Render cron jobs or Vercel Cron: useful for runtime scheduled application jobs, subject to plan limits and costs; not PR CI replacements.
Node timers/node-cron: only while a process is alive; unsuitable for sleeping/serverless services or reliable distributed scheduling without safeguards.

## Example
```yaml
name: Tests
on: pull_request
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          persist-credentials: false
      - uses: actions/setup-node@v5
        with:
          node-version: 22
      - run: npm ci
      - run: npm test
```
Match Node version to each project's runtime. Review action versions and pin trusted actions to reviewed commit SHAs for sensitive workflows. Use minimal permissions, environment-scoped secrets, no secrets in logs, timeouts and concurrency limits. Do not execute untrusted PR code with production credentials. Keep production writes separate, manually approved, backed up and reversible. Read-only checks against production must be bounded and not expose customer data. Verify plan quotas before adding paid services.

## ChopChow example
[Performance baseline PR](https://github.com/olasubomi/ChopChowSD/pull/235): Node script measures public endpoint timing and decoded response size; workflow runs it and retains a report. It does not measure browser rendering or prove p95 from three samples. Workflow execution must be verified separately from ordinary CI.

## Official references
- [GitHub Actions documentation](https://docs.github.com/en/actions)
- [Workflow syntax](https://docs.github.com/en/actions/writing-workflows/workflow-syntax-for-github-actions)
- [Node.js test runner](https://nodejs.org/api/test.html)
- [Vercel Cron Jobs](https://vercel.com/docs/cron-jobs)
- [Render Cron Jobs](https://render.com/docs/cronjobs)
