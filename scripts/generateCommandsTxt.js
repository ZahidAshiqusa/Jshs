'use strict';

/**
 * Generates /commands.txt directly from the live pluginLoader registry so
 * every registered command, category, and description stays 100% accurate.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT_FILE = path.join(ROOT, 'commands.txt');

const { loadPlugins, getPlugins } = require('../lib/pluginLoader');

loadPlugins();
const plugins = getPlugins();

const groups = new Map();
for (const entry of plugins) {
    const cat = String(entry.category || 'general').trim().toUpperCase();
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat).push(entry);
}

const sortedCategories = Array.from(groups.keys()).sort((a, b) => a.localeCompare(b));

const lines = [];
lines.push('================================================================================');
lines.push('ZAID MD — COMPLETE BOT COMMANDS LIST');
lines.push(`Total Registered Commands: ${plugins.length}`);
lines.push(`Total Categories: ${sortedCategories.length}`);
lines.push(`Default Prefix: .`);
lines.push(`Generated: ${new Date().toISOString()}`);
lines.push('================================================================================');
lines.push('');

for (const cat of sortedCategories) {
    const items = groups.get(cat).sort((a, b) => a.command.localeCompare(b.command));
    lines.push(`[ ${cat} ] (${items.length})`);
    lines.push('--------------------------------------------------------------------------------');
    for (const item of items) {
        const cmdLabel = `.${item.command}`.padEnd(22, ' ');
        const desc = String(item.description || 'No description provided.').replace(/\s+/g, ' ').trim();
        const hiddenTag = item.hidden ? ' [hidden]' : '';
        lines.push(`${cmdLabel} - ${desc}${hiddenTag}`);
    }
    lines.push('');
}

fs.writeFileSync(OUT_FILE, lines.join('\n'), 'utf8');
console.log(`[commands.txt] Wrote ${plugins.length} command(s) across ${sortedCategories.length} categories to ${OUT_FILE}`);
process.exit(0);
