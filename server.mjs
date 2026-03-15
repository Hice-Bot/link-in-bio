import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = 4243;
const DATA_FILE = join(__dirname, 'data.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// --- Data layer ---

let data = { profile: {}, links: [] };

async function loadData() {
  try {
    data = JSON.parse(await readFile(DATA_FILE, 'utf-8'));
  } catch {
    await saveData();
  }
}

async function saveData() {
  await writeFile(DATA_FILE, JSON.stringify(data, null, 2));
}

await loadData();

// --- Schema definition ---

const SCHEMA = {
  name: "Link in Bio — Agent API",
  description: "An agent-first link-in-bio page. Read and write your profile and links via this API. All data is served as both structured JSON and a human-readable HTML page.",
  endpoints: [
    {
      method: "GET",
      path: "/api/schema",
      description: "Returns this schema. Start here to understand available endpoints."
    },
    {
      method: "GET",
      path: "/api/links",
      description: "Returns the full profile and all links as schema.org JSON-LD."
    },
    {
      method: "GET",
      path: "/api/profile",
      description: "Returns the current profile (name, description, url, image)."
    },
    {
      method: "PUT",
      path: "/api/profile",
      description: "Update the profile. Send a JSON body with any of: name, description, url, image.",
      body: {
        name: { type: "string", description: "Display name" },
        description: { type: "string", description: "Short bio / tagline" },
        url: { type: "string", description: "Primary URL" },
        image: { type: "string", description: "Avatar image URL (can be absolute or relative path like /avatar.jpg)" }
      },
      example: { name: "Ada Lovelace", description: "First programmer.", url: "https://ada.dev", image: "/avatar.jpg" }
    },
    {
      method: "GET",
      path: "/api/links/list",
      description: "Returns just the links array."
    },
    {
      method: "POST",
      path: "/api/links",
      description: "Add a new link. Send a JSON body. Returns the created link with its assigned id.",
      body: {
        name: { type: "string", required: true, description: "Link title" },
        url: { type: "string", required: true, description: "Link URL" },
        description: { type: "string", description: "What this link is for" },
        keywords: { type: "array of strings", description: "Tags for categorization and filtering" }
      },
      example: { name: "My Blog", url: "https://blog.example.com", description: "Thoughts on AI.", keywords: ["writing", "ai"] }
    },
    {
      method: "PUT",
      path: "/api/links/:id",
      description: "Update an existing link by id. Send a JSON body with fields to update.",
      body: {
        name: { type: "string", description: "Link title" },
        url: { type: "string", description: "Link URL" },
        description: { type: "string", description: "What this link is for" },
        keywords: { type: "array of strings", description: "Tags" }
      },
      example: { name: "Updated Title", url: "https://new-url.com" }
    },
    {
      method: "DELETE",
      path: "/api/links/:id",
      description: "Remove a link by id."
    },
    {
      method: "PUT",
      path: "/api/links/reorder",
      description: "Reorder all links. Send a JSON body with an array of link ids in the desired order.",
      body: {
        ids: { type: "array of strings", required: true, description: "Link ids in desired display order" }
      },
      example: { ids: ["3", "1", "2"] }
    }
  ]
};

// --- Helpers ---

function json(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(body, null, 2));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e6) reject(new Error('Too large')); });
    req.on('end', () => {
      try { resolve(JSON.parse(body)); }
      catch { reject(new Error('Invalid JSON')); }
    });
  });
}

function toJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    "mainEntity": {
      "@type": "Person",
      "name": data.profile.name || "",
      "description": data.profile.description || "",
      "url": data.profile.url || "",
      "image": data.profile.image || "",
      "sameAs": []
    },
    "hasPart": data.links.map(l => ({
      "@type": "WebPage",
      "name": l.name,
      "url": l.url,
      "description": l.description || "",
      "keywords": l.keywords || []
    }))
  };
}

// --- Build HTML from template + data ---

async function buildHtml() {
  const template = await readFile(join(__dirname, 'index.html'), 'utf-8');
  const jsonLd = JSON.stringify(toJsonLd(), null, 2);
  // Replace the JSON-LD block in the template
  return template.replace(
    /<script type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>/,
    `<script type="application/ld+json" id="agent-data">\n${jsonLd}\n</script>`
  );
}

// --- Router ---

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const path = url.pathname;
  const method = req.method;

  // CORS preflight
  if (method === 'OPTIONS') {
    json(res, 204, '');
    return;
  }

  try {
    // --- Schema ---
    if (path === '/api/schema' && method === 'GET') {
      return json(res, 200, SCHEMA);
    }

    // --- Full JSON-LD ---
    if (path === '/api/links' && method === 'GET') {
      return json(res, 200, toJsonLd());
    }

    // --- Profile ---
    if (path === '/api/profile' && method === 'GET') {
      return json(res, 200, data.profile);
    }

    if (path === '/api/profile' && method === 'PUT') {
      const body = await parseBody(req);
      if (body.name !== undefined) data.profile.name = body.name;
      if (body.description !== undefined) data.profile.description = body.description;
      if (body.url !== undefined) data.profile.url = body.url;
      if (body.image !== undefined) data.profile.image = body.image;
      await saveData();
      return json(res, 200, data.profile);
    }

    // --- Links list ---
    if (path === '/api/links/list' && method === 'GET') {
      return json(res, 200, data.links);
    }

    // --- Reorder ---
    if (path === '/api/links/reorder' && method === 'PUT') {
      const body = await parseBody(req);
      if (!Array.isArray(body.ids)) return json(res, 400, { error: "ids must be an array" });
      const byId = Object.fromEntries(data.links.map(l => [l.id, l]));
      const reordered = body.ids.map(id => byId[id]).filter(Boolean);
      // append any links not mentioned
      const mentioned = new Set(body.ids);
      data.links.forEach(l => { if (!mentioned.has(l.id)) reordered.push(l); });
      data.links = reordered;
      await saveData();
      return json(res, 200, data.links);
    }

    // --- Add link ---
    if (path === '/api/links' && method === 'POST') {
      const body = await parseBody(req);
      if (!body.name || !body.url) return json(res, 400, { error: "name and url are required" });
      const link = {
        id: randomUUID().slice(0, 8),
        name: body.name,
        url: body.url,
        description: body.description || "",
        keywords: body.keywords || []
      };
      data.links.push(link);
      await saveData();
      return json(res, 201, link);
    }

    // --- Single link operations ---
    const linkMatch = path.match(/^\/api\/links\/([^/]+)$/);
    if (linkMatch) {
      const id = linkMatch[1];
      const idx = data.links.findIndex(l => l.id === id);

      if (method === 'GET') {
        if (idx === -1) return json(res, 404, { error: "Link not found" });
        return json(res, 200, data.links[idx]);
      }

      if (method === 'PUT') {
        if (idx === -1) return json(res, 404, { error: "Link not found" });
        const body = await parseBody(req);
        if (body.name !== undefined) data.links[idx].name = body.name;
        if (body.url !== undefined) data.links[idx].url = body.url;
        if (body.description !== undefined) data.links[idx].description = body.description;
        if (body.keywords !== undefined) data.links[idx].keywords = body.keywords;
        await saveData();
        return json(res, 200, data.links[idx]);
      }

      if (method === 'DELETE') {
        if (idx === -1) return json(res, 404, { error: "Link not found" });
        const removed = data.links.splice(idx, 1)[0];
        await saveData();
        return json(res, 200, { deleted: removed });
      }
    }

    // --- Serve HTML (inject current data) ---
    if (path === '/') {
      const html = await buildHtml();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    // --- Static files ---
    const ext = path.substring(path.lastIndexOf('.'));
    const contentType = MIME[ext] || 'application/octet-stream';
    try {
      const fileData = await readFile(join(__dirname, path));
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(fileData);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404');
    }

  } catch (err) {
    json(res, 400, { error: err.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`link-in-bio running on :${PORT}`);
});
