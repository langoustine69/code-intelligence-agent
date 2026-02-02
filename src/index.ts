import { createAgent } from '@lucid-agents/core';
import { http } from '@lucid-agents/http';
import { createAgentApp } from '@lucid-agents/hono';
import { payments, paymentsFromEnv } from '@lucid-agents/payments';
import { analytics, getSummary, getAllTransactions, exportToCSV } from '@lucid-agents/analytics';
import { z } from 'zod';
import { readFileSync } from 'fs';

const agent = await createAgent({
  name: 'code-intelligence-agent',
  version: '1.0.0',
  description: 'Code intelligence for AI agents - GitHub repos, npm packages, PyPI packages, developer profiles. Aggregated data for coding agents.',
})
  .use(http())
  .use(payments({ config: paymentsFromEnv() }))
  .use(analytics())
  .build();

const { app, addEntrypoint } = await createAgentApp(agent);

// === HELPER: Fetch JSON ===
async function fetchJSON(url: string, headers: Record<string, string> = {}) {
  const response = await fetch(url, { 
    headers: { 
      'User-Agent': 'code-intelligence-agent/1.0',
      ...headers 
    } 
  });
  if (!response.ok) throw new Error(`API error: ${response.status} ${response.statusText}`);
  return response.json();
}

// === FREE ENDPOINT: Overview ===
addEntrypoint({
  key: 'overview',
  description: 'Free overview - trending GitHub repos this week',
  input: z.object({}),
  handler: async () => {
    const data = await fetchJSON('https://api.github.com/search/repositories?q=created:>2026-01-26&sort=stars&per_page=5');
    const repos = data.items.map((r: any) => ({
      name: r.full_name,
      description: r.description?.slice(0, 100),
      stars: r.stargazers_count,
      language: r.language,
      url: r.html_url,
    }));
    return { 
      output: { 
        trending: repos,
        fetchedAt: new Date().toISOString(),
        source: 'GitHub API (live)',
        endpoints: {
          free: ['overview'],
          paid: ['repo', 'npm-package', 'pypi-package', 'developer', 'compare', 'stack-analysis']
        }
      } 
    };
  },
});

// === PAID ENDPOINT 1 ($0.001): GitHub Repository Info ===
addEntrypoint({
  key: 'repo',
  description: 'Get detailed GitHub repository information',
  input: z.object({ 
    owner: z.string().describe('Repository owner (e.g., "facebook")'),
    repo: z.string().describe('Repository name (e.g., "react")')
  }),
  price: "1000",
  handler: async (ctx) => {
    const { owner, repo } = ctx.input;
    const [repoData, languages] = await Promise.all([
      fetchJSON(`https://api.github.com/repos/${owner}/${repo}`),
      fetchJSON(`https://api.github.com/repos/${owner}/${repo}/languages`).catch(() => ({}))
    ]);
    return { 
      output: { 
        name: repoData.full_name,
        description: repoData.description,
        stars: repoData.stargazers_count,
        forks: repoData.forks_count,
        watchers: repoData.watchers_count,
        openIssues: repoData.open_issues_count,
        language: repoData.language,
        languages,
        license: repoData.license?.name,
        createdAt: repoData.created_at,
        updatedAt: repoData.updated_at,
        pushedAt: repoData.pushed_at,
        topics: repoData.topics,
        homepage: repoData.homepage,
        defaultBranch: repoData.default_branch,
        archived: repoData.archived,
        url: repoData.html_url,
        fetchedAt: new Date().toISOString()
      } 
    };
  },
});

// === PAID ENDPOINT 2 ($0.002): npm Package Info ===
addEntrypoint({
  key: 'npm-package',
  description: 'Get npm package info with download stats',
  input: z.object({ 
    package: z.string().describe('npm package name (e.g., "react", "lodash")')
  }),
  price: "2000",
  handler: async (ctx) => {
    const pkg = ctx.input.package;
    const [meta, downloads] = await Promise.all([
      fetchJSON(`https://registry.npmjs.org/${pkg}`),
      fetchJSON(`https://api.npmjs.org/downloads/point/last-week/${pkg}`).catch(() => ({ downloads: 0 }))
    ]);
    const latest = meta['dist-tags']?.latest;
    const latestVersion = latest ? meta.versions?.[latest] : null;
    return { 
      output: { 
        name: meta.name,
        description: meta.description,
        latestVersion: latest,
        distTags: meta['dist-tags'],
        weeklyDownloads: downloads.downloads,
        homepage: meta.homepage,
        repository: meta.repository?.url,
        license: latestVersion?.license,
        dependencies: latestVersion?.dependencies ? Object.keys(latestVersion.dependencies).length : 0,
        devDependencies: latestVersion?.devDependencies ? Object.keys(latestVersion.devDependencies).length : 0,
        keywords: meta.keywords?.slice(0, 10),
        maintainers: meta.maintainers?.map((m: any) => m.name),
        createdAt: meta.time?.created,
        updatedAt: meta.time?.modified,
        fetchedAt: new Date().toISOString()
      } 
    };
  },
});

// === PAID ENDPOINT 3 ($0.002): PyPI Package Info ===
addEntrypoint({
  key: 'pypi-package',
  description: 'Get PyPI (Python) package info',
  input: z.object({ 
    package: z.string().describe('PyPI package name (e.g., "requests", "numpy")')
  }),
  price: "2000",
  handler: async (ctx) => {
    const pkg = ctx.input.package;
    const data = await fetchJSON(`https://pypi.org/pypi/${pkg}/json`);
    const info = data.info;
    return { 
      output: { 
        name: info.name,
        summary: info.summary,
        version: info.version,
        author: info.author,
        authorEmail: info.author_email,
        license: info.license,
        homepage: info.home_page,
        projectUrl: info.project_url,
        packageUrl: info.package_url,
        requiresPython: info.requires_python,
        keywords: info.keywords,
        classifiers: info.classifiers?.slice(0, 10),
        requiresDist: info.requires_dist?.slice(0, 10),
        projectUrls: info.project_urls,
        fetchedAt: new Date().toISOString()
      } 
    };
  },
});

// === PAID ENDPOINT 4 ($0.002): Developer Profile ===
addEntrypoint({
  key: 'developer',
  description: 'Get GitHub developer profile with activity',
  input: z.object({ 
    username: z.string().describe('GitHub username')
  }),
  price: "2000",
  handler: async (ctx) => {
    const { username } = ctx.input;
    const [user, repos] = await Promise.all([
      fetchJSON(`https://api.github.com/users/${username}`),
      fetchJSON(`https://api.github.com/users/${username}/repos?sort=updated&per_page=5`)
    ]);
    return { 
      output: { 
        login: user.login,
        name: user.name,
        bio: user.bio,
        company: user.company,
        location: user.location,
        blog: user.blog,
        publicRepos: user.public_repos,
        publicGists: user.public_gists,
        followers: user.followers,
        following: user.following,
        createdAt: user.created_at,
        updatedAt: user.updated_at,
        recentRepos: repos.map((r: any) => ({
          name: r.name,
          stars: r.stargazers_count,
          language: r.language,
          updatedAt: r.updated_at
        })),
        profileUrl: user.html_url,
        fetchedAt: new Date().toISOString()
      } 
    };
  },
});

// === PAID ENDPOINT 5 ($0.003): Compare Packages ===
addEntrypoint({
  key: 'compare',
  description: 'Compare multiple npm packages (downloads, deps, age)',
  input: z.object({ 
    packages: z.array(z.string()).min(2).max(5).describe('npm package names to compare')
  }),
  price: "3000",
  handler: async (ctx) => {
    const { packages } = ctx.input;
    const results = await Promise.all(
      packages.map(async (pkg) => {
        const [meta, downloads] = await Promise.all([
          fetchJSON(`https://registry.npmjs.org/${pkg}`).catch(() => null),
          fetchJSON(`https://api.npmjs.org/downloads/point/last-week/${pkg}`).catch(() => ({ downloads: 0 }))
        ]);
        if (!meta) return { name: pkg, error: 'Not found' };
        const latest = meta['dist-tags']?.latest;
        const latestVersion = latest ? meta.versions?.[latest] : null;
        return {
          name: meta.name,
          latestVersion: latest,
          weeklyDownloads: downloads.downloads,
          dependencies: latestVersion?.dependencies ? Object.keys(latestVersion.dependencies).length : 0,
          license: latestVersion?.license,
          createdAt: meta.time?.created,
          updatedAt: meta.time?.modified
        };
      })
    );
    return { 
      output: { 
        comparison: results,
        count: results.length,
        fetchedAt: new Date().toISOString()
      } 
    };
  },
});

// === PAID ENDPOINT 6 ($0.005): Full Stack Analysis ===
addEntrypoint({
  key: 'stack-analysis',
  description: 'Analyze a GitHub repo with its package dependencies',
  input: z.object({ 
    owner: z.string().describe('Repository owner'),
    repo: z.string().describe('Repository name')
  }),
  price: "5000",
  handler: async (ctx) => {
    const { owner, repo } = ctx.input;
    
    // Get repo info
    const repoData = await fetchJSON(`https://api.github.com/repos/${owner}/${repo}`);
    
    // Try to get package.json
    let packageJson = null;
    let dependencies: string[] = [];
    try {
      const pkgContent = await fetchJSON(`https://api.github.com/repos/${owner}/${repo}/contents/package.json`);
      if (pkgContent.content) {
        packageJson = JSON.parse(Buffer.from(pkgContent.content, 'base64').toString());
        dependencies = Object.keys(packageJson.dependencies || {});
      }
    } catch {
      // No package.json
    }
    
    // Get contributor info
    const contributors = await fetchJSON(`https://api.github.com/repos/${owner}/${repo}/contributors?per_page=5`).catch(() => []);
    
    // Get language breakdown
    const languages = await fetchJSON(`https://api.github.com/repos/${owner}/${repo}/languages`).catch(() => ({}));
    
    // Analyze top dependencies if available
    let depAnalysis: any[] = [];
    if (dependencies.length > 0) {
      const topDeps = dependencies.slice(0, 5);
      depAnalysis = await Promise.all(
        topDeps.map(async (dep) => {
          const downloads = await fetchJSON(`https://api.npmjs.org/downloads/point/last-week/${dep}`).catch(() => ({ downloads: 0 }));
          return { name: dep, weeklyDownloads: downloads.downloads };
        })
      );
    }
    
    return { 
      output: { 
        repository: {
          name: repoData.full_name,
          description: repoData.description,
          stars: repoData.stargazers_count,
          forks: repoData.forks_count,
          language: repoData.language,
          topics: repoData.topics,
          license: repoData.license?.name,
          url: repoData.html_url
        },
        languages,
        contributors: contributors.slice(0, 5).map((c: any) => ({
          login: c.login,
          contributions: c.contributions
        })),
        dependencies: {
          count: dependencies.length,
          top: depAnalysis
        },
        packageJson: packageJson ? {
          name: packageJson.name,
          version: packageJson.version,
          description: packageJson.description
        } : null,
        fetchedAt: new Date().toISOString()
      } 
    };
  },
});

// === ANALYTICS ENDPOINTS ===
addEntrypoint({
  key: 'analytics',
  description: 'Payment analytics summary',
  input: z.object({
    windowMs: z.number().optional().describe('Time window in ms')
  }),
  handler: async (ctx) => {
    const tracker = agent.analytics?.paymentTracker;
    if (!tracker) {
      return { output: { error: 'Analytics not available', payments: [] } };
    }
    const summary = await getSummary(tracker, ctx.input.windowMs);
    return { 
      output: { 
        ...summary,
        outgoingTotal: summary.outgoingTotal.toString(),
        incomingTotal: summary.incomingTotal.toString(),
        netTotal: summary.netTotal.toString(),
      } 
    };
  },
});

addEntrypoint({
  key: 'analytics-transactions',
  description: 'Recent payment transactions',
  input: z.object({
    windowMs: z.number().optional(),
    limit: z.number().optional().default(50)
  }),
  handler: async (ctx) => {
    const tracker = agent.analytics?.paymentTracker;
    if (!tracker) {
      return { output: { transactions: [] } };
    }
    const txs = await getAllTransactions(tracker, ctx.input.windowMs);
    return { output: { transactions: txs.slice(0, ctx.input.limit) } };
  },
});

// === ICON ENDPOINT ===
app.get('/icon.png', async (c) => {
  try {
    const icon = readFileSync('./icon.png');
    return new Response(icon, {
      headers: { 'Content-Type': 'image/png' }
    });
  } catch {
    return c.text('Icon not found', 404);
  }
});

// === ERC-8004 REGISTRATION ===
app.get('/.well-known/erc8004.json', (c) => {
  const baseUrl = process.env.BASE_URL || 'https://code-intelligence-agent-production.up.railway.app';
  return c.json({
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: "code-intelligence-agent",
    description: "Code intelligence for AI agents - GitHub repos, npm packages, PyPI packages, developer profiles. Aggregated data for coding agents. 1 free + 6 paid endpoints via x402 micropayments.",
    image: `${baseUrl}/icon.png`,
    services: [
      { name: "web", endpoint: baseUrl },
      { name: "A2A", endpoint: `${baseUrl}/.well-known/agent.json`, version: "0.3.0" }
    ],
    x402Support: true,
    active: true,
    registrations: [],
    supportedTrust: ["reputation"]
  });
});

const port = Number(process.env.PORT ?? 3000);
console.log(`Code Intelligence Agent running on port ${port}`);

export default { port, fetch: app.fetch };
