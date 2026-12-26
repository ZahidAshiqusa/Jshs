'use strict';

const axios = require('axios');
const { shouldSkipRelativePath, detectFrameworkFromFiles } = require('./store');

const GITHUB_API = 'https://api.github.com';
const MAX_TREE_FILES = 250;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const TEXT_EXT_RE = /\.(html?|css|scss|js|mjs|cjs|ts|tsx|jsx|json|md|txt|svg|xml|yml|yaml)$/i;

let cachedOwner = null;
let cachedOwnerAt = 0;

function getGitHubToken() {
    return String(process.env.GITHUB_TOKEN || '').trim();
}

function getConfiguredOwner() {
    return String(process.env.GITHUB_OWNER || '').trim();
}

function createClient() {
    const token = getGitHubToken();
    if (!token) {
        throw new Error('GITHUB_TOKEN is not configured on the server.');
    }
    return axios.create({
        baseURL: GITHUB_API,
        timeout: 25000,
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'ZAID-MD-WebDeploy/1.0',
        },
    });
}

function formatGitHubError(err) {
    const status = err?.response?.status;
    const msg = err?.response?.data?.message || err?.message || 'GitHub API error';
    if (status === 401) return 'GitHub token is invalid or expired.';
    if (status === 403) return `GitHub permission denied or rate limit reached: ${msg}`;
    if (status === 404) return `GitHub repository or resource not found: ${msg}`;
    if (status === 422) return `GitHub rejected request (name may already exist): ${msg}`;
    return msg;
}

async function getAuthenticatedOwner({ useCache = true } = {}) {
    if (useCache && cachedOwner && Date.now() - cachedOwnerAt < 5 * 60 * 1000) {
        return cachedOwner;
    }
    const client = createClient();
    try {
        const res = await client.get('/user');
        const login = String(res.data?.login || '').trim();
        if (!login) throw new Error('Could not determine authenticated GitHub account login.');
        const configured = getConfiguredOwner();
        if (configured && configured.toLowerCase() !== login.toLowerCase()) {
            throw new Error(`GITHUB_TOKEN belongs to "${login}", which does not match GITHUB_OWNER ("${configured}").`);
        }
        cachedOwner = { login, id: res.data?.id, avatarUrl: res.data?.avatar_url || null };
        cachedOwnerAt = Date.now();
        return cachedOwner;
    } catch (err) {
        throw new Error(formatGitHubError(err));
    }
}

async function getIntegrationStatus() {
    const token = getGitHubToken();
    const configuredOwner = getConfiguredOwner();
    if (!token) {
        return {
            configured: false,
            ownerHint: configuredOwner || null,
            verifiedLogin: null,
            error: 'Missing GITHUB_TOKEN environment variable on server.',
        };
    }
    try {
        const owner = await getAuthenticatedOwner({ useCache: true });
        return {
            configured: true,
            ownerHint: configuredOwner || owner.login,
            verifiedLogin: owner.login,
            error: null,
        };
    } catch (err) {
        return {
            configured: false,
            ownerHint: configuredOwner || null,
            verifiedLogin: null,
            error: err?.message || 'Unable to verify GitHub token.',
        };
    }
}

function applyTemplateReplacements(buffer, filePath, replacements = {}) {
    if (!replacements || !TEXT_EXT_RE.test(filePath)) return buffer;
    if (buffer.length > 1024 * 1024) return buffer;
    let text = buffer.toString('utf8');
    let changed = false;
    for (const [key, val] of Object.entries(replacements)) {
        if (text.includes(key)) {
            text = text.split(key).join(String(val));
            changed = true;
        }
    }
    return changed ? Buffer.from(text, 'utf8') : buffer;
}

async function createOwnerRepository({ name, description = '', isPrivate = false }) {
    const ownerInfo = await getAuthenticatedOwner();
    const client = createClient();
    try {
        const res = await client.post('/user/repos', {
            name,
            description: String(description || `Deployed via ZAID MD`).slice(0, 200),
            private: Boolean(isPrivate),
            auto_init: true,
            has_issues: false,
            has_projects: false,
            has_wiki: false,
        });
        const repo = res.data;
        const owner = String(repo.owner?.login || ownerInfo.login);
        const repoName = String(repo.name || name);
        return {
            owner,
            repo: repoName,
            fullName: `${owner}/${repoName}`,
            htmlUrl: repo.html_url || `https://github.com/${owner}/${repoName}`,
            defaultBranch: repo.default_branch || 'main',
            repoId: repo.id,
        };
    } catch (err) {
        throw new Error(formatGitHubError(err));
    }
}

async function waitForInitialBranch(client, owner, repo, branch) {
    for (let attempt = 0; attempt < 8; attempt++) {
        try {
            const refRes = await client.get(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branch)}`);
            const sha = refRes.data?.object?.sha;
            if (sha) return sha;
        } catch (_) {}
        await new Promise((r) => setTimeout(r, 900));
    }
    throw new Error(`Timed out waiting for initial branch "${branch}" on ${owner}/${repo}.`);
}

async function pushFilesAtomically({ owner, repo, branch = 'main', files, replacements = {}, commitMessage }) {
    if (!Array.isArray(files) || files.length === 0) {
        throw new Error('Template contains no files to upload to GitHub.');
    }
    const client = createClient();
    const baseCommitSha = await waitForInitialBranch(client, owner, repo, branch);

    let parentTreeSha = null;
    try {
        const commitRes = await client.get(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/commits/${baseCommitSha}`);
        parentTreeSha = commitRes.data?.tree?.sha || null;
    } catch (_) {}

    const treeItems = [];
    for (const file of files) {
        const rawBuf = Buffer.isBuffer(file.content)
            ? file.content
            : Buffer.from(String(file.content || ''), 'utf8');
        const finalBuf = applyTemplateReplacements(rawBuf, file.path, replacements);
        const blobRes = await client.post(
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs`,
            {
                content: finalBuf.toString('base64'),
                encoding: 'base64',
            }
        );
        treeItems.push({
            path: String(file.path).replace(/\\/g, '/').replace(/^\/+/, ''),
            mode: '100644',
            type: 'blob',
            sha: blobRes.data.sha,
        });
    }

    const treePayload = { tree: treeItems };
    // Avoid keeping GitHub's placeholder README if template provides its own README.md
    if (!parentTreeSha) {
        delete treePayload.base_tree;
    }

    const treeRes = await client.post(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees`,
        treePayload
    );

    const newCommitRes = await client.post(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/commits`,
        {
            message: String(commitMessage || 'Initial website deployment from template').slice(0, 120),
            tree: treeRes.data.sha,
            parents: [baseCommitSha],
        }
    );

    await client.patch(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs/heads/${encodeURIComponent(branch)}`,
        {
            sha: newCommitRes.data.sha,
            force: true,
        }
    );

    return {
        commitSha: newCommitRes.data.sha,
        filesUploaded: treeItems.length,
    };
}

async function fetchGitHubTemplateFiles({ sourceRepo, branch = 'main', rootDir = '' }) {
    const [srcOwner, srcRepo] = String(sourceRepo || '').split('/');
    if (!srcOwner || !srcRepo) {
        throw new Error('Invalid source GitHub repository.');
    }
    const client = createClient();
    const normRoot = String(rootDir || '').replace(/^\/+|\/+$/g, '');
    const rootPrefix = normRoot ? `${normRoot}/` : '';

    let resolvedBranch = branch || 'main';
    let treeData;
    try {
        const res = await client.get(
            `/repos/${encodeURIComponent(srcOwner)}/${encodeURIComponent(srcRepo)}/git/trees/${encodeURIComponent(resolvedBranch)}?recursive=1`
        );
        treeData = res.data;
    } catch (err) {
        if (err?.response?.status === 404) {
            // Try discovering default branch automatically
            const infoRes = await client.get(`/repos/${encodeURIComponent(srcOwner)}/${encodeURIComponent(srcRepo)}`);
            resolvedBranch = infoRes.data?.default_branch || 'main';
            const res = await client.get(
                `/repos/${encodeURIComponent(srcOwner)}/${encodeURIComponent(srcRepo)}/git/trees/${encodeURIComponent(resolvedBranch)}?recursive=1`
            );
            treeData = res.data;
        } else {
            throw new Error(formatGitHubError(err));
        }
    }

    const blobs = (treeData?.tree || []).filter((item) => {
        if (item.type !== 'blob' || !item.path) return false;
        if (rootPrefix && !item.path.startsWith(rootPrefix)) return false;
        const rel = rootPrefix ? item.path.slice(rootPrefix.length) : item.path;
        return !shouldSkipRelativePath(rel);
    });

    if (blobs.length === 0) {
        throw new Error(`No files found in template repository ${sourceRepo}${normRoot ? `/${normRoot}` : ''}.`);
    }
    if (blobs.length > MAX_TREE_FILES) {
        throw new Error(`Template repository has ${blobs.length} files (limit: ${MAX_TREE_FILES}).`);
    }

    const files = [];
    let totalBytes = 0;
    for (const item of blobs) {
        const rel = rootPrefix ? item.path.slice(rootPrefix.length) : item.path;
        const blobRes = await client.get(
            `/repos/${encodeURIComponent(srcOwner)}/${encodeURIComponent(srcRepo)}/git/blobs/${item.sha}`
        );
        const rawBase64 = String(blobRes.data?.content || '').replace(/\s+/g, '');
        const buf = Buffer.from(rawBase64, 'base64');
        totalBytes += buf.length;
        if (totalBytes > MAX_TOTAL_BYTES) {
            throw new Error('Template repository exceeds the 20 MB total size limit.');
        }
        files.push({ path: rel, content: buf });
    }

    return {
        files,
        framework: detectFrameworkFromFiles(files),
        branch: resolvedBranch,
    };
}

module.exports = {
    getGitHubToken,
    getConfiguredOwner,
    getAuthenticatedOwner,
    getIntegrationStatus,
    createOwnerRepository,
    fetchGitHubTemplateFiles,
    pushFilesAtomically,
};
