'use strict';

const axios = require('axios');

const VERCEL_API = 'https://api.vercel.com';
const SUPPORTED_FRAMEWORKS = new Set(['nextjs', 'vite', 'astro', 'svelte', 'create-react-app', 'vue']);

let cachedUser = null;
let cachedUserAt = 0;

function getVercelToken() {
    return String(process.env.VERCEL_TOKEN || '').trim();
}

function getVercelTeamId() {
    return String(process.env.VERCEL_TEAM_ID || '').trim();
}

function withTeamParams(params = {}) {
    const teamId = getVercelTeamId();
    return teamId ? { ...params, teamId } : params;
}

function createClient() {
    const token = getVercelToken();
    if (!token) {
        throw new Error('VERCEL_TOKEN is not configured on the server.');
    }
    return axios.create({
        baseURL: VERCEL_API,
        timeout: 25000,
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
        },
    });
}

function formatVercelError(err) {
    const status = err?.response?.status;
    const msg = err?.response?.data?.error?.message || err?.response?.data?.message || err?.message || 'Vercel API error';
    if (status === 401 || status === 403) return `Vercel authentication failed: ${msg}`;
    if (status === 409) return `That Vercel project name is already taken. Please try a different name.`;
    if (/github/i.test(msg) && /install|access|connect|link/i.test(msg)) {
        return `Vercel could not link the new GitHub repo. Make sure the Vercel GitHub App has access to all repositories on your GitHub account. (${msg})`;
    }
    return msg;
}

async function getIntegrationStatus() {
    const token = getVercelToken();
    const teamId = getVercelTeamId();
    if (!token) {
        return {
            configured: false,
            teamIdConfigured: Boolean(teamId),
            userName: null,
            error: 'Missing VERCEL_TOKEN environment variable on server.',
        };
    }
    if (cachedUser && Date.now() - cachedUserAt < 5 * 60 * 1000) {
        return {
            configured: true,
            teamIdConfigured: Boolean(teamId),
            userName: cachedUser.username || cachedUser.name || null,
            error: null,
        };
    }
    try {
        const client = createClient();
        const res = await client.get('/v2/user', { params: withTeamParams() });
        const user = res.data?.user || {};
        cachedUser = { username: user.username || null, name: user.name || null };
        cachedUserAt = Date.now();
        return {
            configured: true,
            teamIdConfigured: Boolean(teamId),
            userName: cachedUser.username || cachedUser.name || null,
            error: null,
        };
    } catch (err) {
        return {
            configured: false,
            teamIdConfigured: Boolean(teamId),
            userName: null,
            error: formatVercelError(err),
        };
    }
}

async function checkProjectAvailability(slug) {
    const client = createClient();
    try {
        await client.get(`/v9/projects/${encodeURIComponent(slug)}`, {
            params: withTeamParams(),
        });
        return { available: false, reason: `Project name "${slug}" is already used on your Vercel account.` };
    } catch (err) {
        if (err?.response?.status === 404) {
            return { available: true };
        }
        throw new Error(formatVercelError(err));
    }
}

async function createLinkedProject({ name, githubFullName, framework = 'static' }) {
    const client = createClient();
    const payload = {
        name,
        gitRepository: {
            type: 'github',
            repo: githubFullName,
        },
    };
    if (SUPPORTED_FRAMEWORKS.has(framework)) {
        payload.framework = framework;
    }

    try {
        const res = await client.post('/v10/projects', payload, {
            params: withTeamParams(),
        });
        const project = res.data || {};
        const repoId = project.link?.repoId || project.gitRepository?.repoId || null;
        return {
            projectId: project.id || name,
            name: project.name || name,
            repoId,
            framework: project.framework || (SUPPORTED_FRAMEWORKS.has(framework) ? framework : null),
            defaultDomain: `https://${project.name || name}.vercel.app`,
        };
    } catch (err) {
        throw new Error(formatVercelError(err));
    }
}

async function triggerGitHubDeployment({ projectId, projectName, repoId, ref = 'main', framework = 'static' }) {
    const client = createClient();
    if (!repoId) {
        throw new Error('Vercel did not return a GitHub repoId for this project.');
    }
    const payload = {
        name: projectName,
        project: projectId,
        target: 'production',
        gitSource: {
            type: 'github',
            repoId,
            ref,
        },
    };
    if (SUPPORTED_FRAMEWORKS.has(framework)) {
        payload.projectSettings = { framework };
    }
    try {
        const res = await client.post('/v13/deployments', payload, {
            params: withTeamParams(),
        });
        const dep = res.data || {};
        return {
            deploymentId: dep.id || null,
            url: dep.url ? `https://${String(dep.url).replace(/^https?:\/\//i, '')}` : `https://${projectName}.vercel.app`,
            readyState: dep.readyState || dep.state || 'QUEUED',
        };
    } catch (err) {
        throw new Error(formatVercelError(err));
    }
}

async function waitForDeploymentReady(deploymentId, { timeoutMs = 110_000, pollIntervalMs = 4000 } = {}) {
    if (!deploymentId) {
        return { state: 'UNKNOWN', url: null };
    }
    const client = createClient();
    const deadline = Date.now() + timeoutMs;
    let lastState = 'BUILDING';
    let lastUrl = null;

    while (Date.now() < deadline) {
        try {
            const res = await client.get(`/v13/deployments/${encodeURIComponent(deploymentId)}`, {
                params: withTeamParams(),
            });
            const data = res.data || {};
            lastState = String(data.readyState || data.state || 'BUILDING').toUpperCase();
            if (data.url) {
                lastUrl = `https://${String(data.url).replace(/^https?:\/\//i, '')}`;
            }
            if (lastState === 'READY' || lastState === 'ERROR' || lastState === 'CANCELED') {
                return {
                    state: lastState,
                    url: lastUrl,
                    errorMessage: data.errorMessage || null,
                };
            }
        } catch (_) {}
        await new Promise((r) => setTimeout(r, pollIntervalMs));
    }

    return { state: lastState, url: lastUrl, timedOut: true };
}

async function setProjectEnvVars(projectId, envVars = []) {
    if (!projectId) {
        throw new Error('Vercel projectId is required to set environment variables.');
    }
    const items = [];
    for (const entry of envVars) {
        const key = String(entry?.key || '').trim();
        const value = String(entry?.value ?? '');
        if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(key)) {
            throw new Error(`Invalid environment variable key: ${key}`);
        }
        if (!value) continue;
        items.push({
            key,
            value,
            type: entry?.type === 'plain' ? 'plain' : 'encrypted',
            target: Array.isArray(entry?.target) && entry.target.length
                ? entry.target
                : ['production', 'preview'],
        });
    }
    if (items.length === 0) return { count: 0 };

    const client = createClient();
    try {
        await client.post(
            `/v10/projects/${encodeURIComponent(projectId)}/env`,
            items,
            { params: withTeamParams({ upsert: 'true' }) }
        );
        return { count: items.length, keys: items.map((i) => i.key) };
    } catch (err) {
        throw new Error(formatVercelError(err));
    }
}

module.exports = {
    getVercelToken,
    getVercelTeamId,
    getIntegrationStatus,
    checkProjectAvailability,
    createLinkedProject,
    setProjectEnvVars,
    triggerGitHubDeployment,
    waitForDeploymentReady,
};
