#!/usr/bin/env node
/**
 * Compares mcp/tools.mdx with the MCP server's own list of tools: their names
 * and number, every parameter with its type, and which ones are required.
 * Reads the app's code only: no requests, keys, or credits.
 *
 *   node scripts/check-mcp-tools.cjs /path/to/kopi
 */
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { createRequire } = require('node:module');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function serverTools(appRoot) {
  // The tools live next to the code that runs them. Nothing here may connect.
  net.Socket.prototype.connect = () => { throw new Error('This check makes no requests.'); };
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'unused',
    SUPABASE_SERVICE_ROLE_KEY: 'unused',
  });
  const appRequire = createRequire(path.join(appRoot, 'package.json'));
  const bundled = appRequire('esbuild').buildSync({
    absWorkingDir: appRoot, entryPoints: ['src/lib/mcpTools.ts'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    logLevel: 'error', loader: { '.svg': 'empty' },
  }).outputFiles[0].text;
  const loaded = { exports: {} };
  new Function('module', 'exports', 'require', bundled)(loaded, loaded.exports, appRequire);
  return loaded.exports.MCP_TOOLS;
}

const typeOf = field => (field.type === 'array' ? `${field.items.type}[]` : field.type);

/** The rows of a tool's parameter table by name: a row can name several. */
function rowsOf(section) {
  const rows = new Map();
  for (const [, names, star, type, text] of section.matchAll(/^\s*\| (`[^|]+?`)( \*)? \| ([^|]+) \| (.*?) \|$/gm)) {
    for (const [, name] of names.matchAll(/`(\w+)`/g)) rows.set(name, { required: !!star, type: type.trim(), text });
  }
  return rows;
}

function problems(tools, page, introduction) {
  const found = [];
  const sections = new Map(
    [...page.matchAll(/<Accordion title="(\w+)"[^>]*>([\s\S]*?)<\/Accordion>/g)].map(([, name, text]) => [name, text]),
  );
  for (const { name, inputSchema } of tools) {
    const section = sections.get(name);
    if (!section) { found.push(`${name} isn't described`); continue; }
    const rows = rowsOf(section);
    const fields = Object.entries(inputSchema.properties || {});
    const required = new Set(inputSchema.required || []);
    const inner = new Set(fields.flatMap(([, field]) => Object.keys(field.items?.properties || {})));
    for (const [field, schema] of fields) {
      const row = rows.get(field);
      if (!row) found.push(`${name}: ${field} isn't described`);
      else if (row.type !== typeOf(schema)) found.push(`${name}: ${field} is ${typeOf(schema)}, not ${row.type}`);
      else if (row.required !== required.has(field)) found.push(`${name}: ${field} ${required.has(field) ? 'is required' : 'is optional'}`);
    }
    for (const field of rows.keys()) {
      if (!inputSchema.properties?.[field] && !inner.has(field)) found.push(`${name} has no ${field}`);
    }
  }
  const names = new Set(tools.map(({ name }) => name));
  for (const name of sections.keys()) if (!names.has(name)) found.push(`There is no tool ${name}`);
  for (const [file, text] of [['mcp/tools.mdx', page], ['mcp/introduction.mdx', introduction]]) {
    if (!new RegExp(`\\b${tools.length} tools\\b`).test(text)) found.push(`${file} doesn't say ${tools.length} tools`);
  }
  return found;
}

module.exports = function checkMcpTools(appRoot) {
  const tools = serverTools(appRoot);
  const found = problems(tools, read('mcp/tools.mdx'), read('mcp/introduction.mdx'));
  if (found.length) throw new Error(`mcp/tools.mdx differs from the server:\n- ${found.join('\n- ')}`);
  return tools.length;
};

if (require.main === module) {
  const appRoot = path.resolve(process.argv[2] || path.join(root, '../kopi'));
  try {
    console.log(`${module.exports(appRoot)} MCP tools match the server.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
