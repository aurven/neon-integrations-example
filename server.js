const path = require("path");
const fs = require('fs');
const { redactApikeyParam } = require("./src/helpers/redact-url.js");

// Require the fastify framework and instantiate it

// HTTPS configuration
let httpsOptions = {};
const sslCertPath = path.join(__dirname, 'ssl', 'integrations.neon-examples.test+3.pem');
const sslKeyPath = path.join(__dirname, 'ssl', 'integrations.neon-examples.test+3-key.pem');

if (fs.existsSync(sslCertPath) && fs.existsSync(sslKeyPath)) {
  httpsOptions = {
    https: {
      cert: fs.readFileSync(sslCertPath),
      key: fs.readFileSync(sslKeyPath)
    }
  };
  console.log('🔒 HTTPS enabled with local SSL certificates');
} else {
  console.log('⚠️  SSL certificates not found, running in HTTP mode');
}

const fastify = require("fastify")({
  // Set this to true for detailed logging:
  logger: {
    serializers: {
      // Redact env apikeys (passed as ?apikey=) from the request logger, which otherwise
      // prints the raw request URL/path on every request.
      req(request) {
        return {
          method: request.method,
          url: redactApikeyParam(request.url),
          hostname: request.hostname,
          remoteAddress: request.ip,
          remotePort: request.socket ? request.socket.remotePort : undefined,
        };
      },
    },
  },
  ...httpsOptions
});

// Setup our static files
fastify.register(require("@fastify/static"), {
  root: path.join(__dirname, "public"),
  prefix: "/", // optional: default '/'
});

// Multipart lets us parse incoming uploads
fastify.register(require('@fastify/multipart'));

// Formbody lets us parse incoming forms
fastify.register(require("@fastify/formbody"));

// Cookie support for session-based authentication
fastify.register(require("@fastify/cookie"), {
  secret: process.env.NEON_EXT_APIKEY,
  parseOptions: {}
});

// Neon environment resolution (per-request env context, X-Neon-Env headers, console banner)
const neonEnv = require("./src/helpers/neon-env");
const { printRegistrySummary } = require("./src/helpers/neon-env/registry.js");
fastify.register(require("./src/helpers/neon-env/fastify-plugin.js"));
printRegistrySummary(neonEnv.getRegistry());

const { authenticate, isAdminRequest } = require("./src/helpers/auth.js");
const { servicesRegistryView, servicesSitesView } = require("./src/helpers/neon-env/services-view.js");
const { listSites } = require("./src/helpers/neon-env/fo-sites.js");

// View is a templating manager for fastify
const handlebars = require("handlebars");

// Register Handlebars helpers
handlebars.registerHelper('formatDate', function(dateString) {
  if (!dateString) return 'Unknown';
  const date = new Date(dateString);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
});

fastify.register(require("@fastify/view"), {
  engine: {
    handlebars: handlebars,
  },
});

// Add X-Robots-Tag: noindex header to all responses
fastify.addHook('onSend', async (request, reply, payload) => {
  reply.header('X-Robots-Tag', 'noindex');
  return payload;
});

// Load application version from package.json
const packageJson = require("./package.json");
const appVersion = packageJson.version;

// Load and parse SEO data
const seo = require("./src/seo.json");
if (seo.url === "default") {
  seo.url = process.env.PROJECT_DOMAIN;
  seo.image = process.env.PROJECT_DOMAIN + seo.image;
}

fastify.get("/", function (request, reply) {
  // params is an object we'll pass to our handlebars template
  let params = { seo: seo };

  // The Handlebars code will be able to access the parameter values and build them into the page
  return reply.view("/src/pages/index.hbs", params);
});

// Services dashboard
fastify.get("/services", async function handler(request, reply) {
  const integrations = {
    inbound: [
      { name: "Generic Import", endpoint: "POST /in/neon", description: "Import items from external sources to Neon CMS" },
      { name: "Guardian API", endpoint: "POST /in/neon/from/guardian", description: "Import articles from The Guardian API" },
      { name: "RSS Feeds", endpoint: "POST /in/neon/from/rss", description: "Import articles from RSS feeds (ANSA, TGcom24)" },
      { name: "Google Docs", endpoint: "GET /in/googledocs", description: "Import content from Google Docs" },
      { name: "Binary Upload", endpoint: "POST /in/binary", description: "Upload binary files to Neon" },
      { name: "Trello Integration", endpoint: "GET /in/trello", description: "Import Trello cards to Neon with web interface" },
      { name: "Delayed Import", endpoint: "POST /in/delayed-import", description: "Simulate a content feed: import a batch of stories/images into a workfolder one item at a time over a timespan (status: GET /in/delayed-import/:jobId, cancel: DELETE)" }
    ],
    outbound: [
      { name: "Méthode CMS", endpoint: "POST /out/methode", description: "Export Neon content to Méthode CMS" },
      { name: "Transistor Podcast", endpoint: "POST /out/transistor", description: "Neon article to TTS audio to Transistor.fm episode (async job; webhook answers immediately with a writeback payload). Keyless fallback: POST /out/transistor/legacy?env=<id> (insecureWebhook envs only)" },
      { name: "Social Publish Webhook", endpoint: "POST /out/social", description: "Neon article publish to approved social drafts (fire-and-forget; webhook answers immediately). Keyless fallback: POST /out/social/legacy?env=<id> (insecureWebhook envs only)" },
      { name: "Méthode Images", endpoint: "POST /out/imagesToMethode", description: "Export images to Méthode CMS" },
      { name: "Sendgrid", endpoint: "POST /out/sendgrid", description: "Export content to Sendgrid email marketing" },
      { name: "Mailjet", endpoint: "POST /out/mailjet", description: "Export content to Mailjet email service" }
    ],
    utilities: [
      { name: "Content Cleanup", endpoint: "POST /utilities/cleanup", description: "Clean up content references" },
      { name: "Metadata Update", endpoint: "POST /utilities/metadata/update", description: "Apply xpath-based set/unset changes to a node's ObjectMetadata XML (familyRef, changes[])" },
      { name: "OpenAI Processing", endpoint: "POST /ai/openai", description: "Process content with OpenAI" },
      { name: "Pexels Photos", endpoint: "GET /sources/pexels", description: "Source photos from Pexels API" },
      { name: "Neon Discovery", endpoint: "GET /utilities/services", description: "Discover Neon services" },
      { name: "Metrics Reports", endpoint: "GET /neon/api/core/metrics", description: "List available Neon BO analytics reports" },
      { name: "Metrics Data", endpoint: "GET /neon/api/core/metrics/*", description: "Get specific metrics data from Neon BO (supports path-style reportId)" },
      { name: "Site Builder Preview", endpoint: "POST /api/neon/site-builder/preview", description: "Plan a headless Neon site from { title, outline } without creating anything (admin key; ?demo=true supported)" },
      { name: "Site Builder Create", endpoint: "POST /api/neon/site-builder/create", description: "Create a headless Neon site and its section hierarchy from { title, outline } (admin key; ?demo=true supported)" },
      { name: "Taxonomy Builder Preview", endpoint: "POST /api/neon/taxonomy-builder/preview", description: "Plan category/tag families from { categories, tags } outlines, merged with what exists, without writing (admin key; ?demo=true supported)" },
      { name: "Taxonomy Builder Create", endpoint: "POST /api/neon/taxonomy-builder/create", description: "Create missing category families/categories and tag families/tags from outlines, reusing existing ones (admin key; ?demo=true supported)" },
      { name: "Taxonomy Builder Job Start", endpoint: "POST /api/neon/taxonomy-builder/jobs", description: "Start a background job creating up to 50,000 taxonomy items from outlines (202 + jobId; 409 if one is running in the env; admin key; ?demo=true supported)" },
      { name: "Taxonomy Builder Jobs", endpoint: "GET /api/neon/taxonomy-builder/jobs", description: "List running and recent taxonomy jobs visible to the key (admin key)" },
      { name: "Taxonomy Builder Job Status", endpoint: "GET /api/neon/taxonomy-builder/jobs/:id", description: "Job progress, counts and first 5000 failures (admin key)" },
      { name: "Taxonomy Builder Job Report", endpoint: "GET /api/neon/taxonomy-builder/jobs/:id/report", description: "Download the full per-item job report as JSON (admin key)" },
      { name: "Taxonomy Builder Job Cancel", endpoint: "POST /api/neon/taxonomy-builder/jobs/:id/cancel", description: "Cancel a running taxonomy job; items not yet attempted are skipped (admin key)" }
    ],
    widgets: [
      { name: "Test Widget", endpoint: "GET /widgets/test", demoUrl: "/widgets/test", description: "Test widget interface" },
      { name: "Document Drop", endpoint: "GET /widgets/drop", demoUrl: "/widgets/drop", description: "Drop and upload documents" },
      { name: "Document Upload", endpoint: "POST /widgets/drop/upload", description: "Process uploaded documents" },
      { name: "Wires Widget", endpoint: "GET /widgets/wires", demoUrl: "/widgets/wires", description: "Wire management interface" },
      { name: "Breaking News", endpoint: "GET /widgets/breakingnews", demoUrl: "/widgets/breakingnews", description: "Breaking news publisher interface" },
      { name: "Breaking News Publish", endpoint: "POST /widgets/breakingnews/publish", description: "Publish breaking news to Neon" },
      { name: "SmartOcto Dashboard", endpoint: "GET /widgets/smartocto-dashboard", demoUrl: "/widgets/smartocto-dashboard", description: "SmartOcto analytics dashboard (demo)" },
      { name: "Neon Analytics", endpoint: "GET /widgets/neon-analytics", demoUrl: "/widgets/neon-analytics?demo=true", description: "Production metrics dashboard with interactive charts - supports demo mode (?demo=true)" },
      { name: "Welcome Widget", endpoint: "GET /widgets/welcome", demoUrl: "/widgets/welcome", description: "Onboarding widget for new users with quick tour and action cards" },
      { name: "Planning Board", endpoint: "GET /widgets/planning-board", demoUrl: "/widgets/planning-board", description: "Editorial task planning board with Kanban and Calendar views" },
      { name: "Neon Grid", endpoint: "GET /widgets/neon-grid", demoUrl: "/widgets/neon-grid?demo=true", description: "AG-Grid article list from Neon CMS — headline, summary, date, status columns (supports demo mode with ?demo=true)" },
      { name: "Tag Manager", endpoint: "GET /tags/widget", demoUrl: "/tags/widget", description: "Manage distribution tags, packages, and customer subscriptions" },
      { name: "Tags Input Mockup", endpoint: "GET /tags/input-mockup", demoUrl: "/tags/input-mockup", description: "NeonTagsInput component mockup — copy-paste ready for Neon Object Panel" },
      { name: "Print Query Board", endpoint: "GET /widgets/print-query-board", demoUrl: "/widgets/print-query-board", description: "Kanban board for planning print edition stories — segment by section (with char budget), priority, desk, or access. Drag cards to reclassify." },
      { name: "Create Content", endpoint: "GET /widgets/neon-create", demoUrl: "/widgets/neon-create", description: "Config-driven grid of buttons to create new Neon content objects. Each button defines a label, icon, and createOptions (type, workFolder, etc.). On click: creates the object via Neon API, then opens it. Use ?config=name to load a named button set from conf/widgets/neon-create/." },
      { name: "NSS Demo", endpoint: "GET /widgets/nss-demo", demoUrl: "/widgets/nss-demo", description: "Walkable demo of the Neon Syndication Service (Adnkronos) — Prodotti, Pacchetti, Clienti with fake data, Italian UI" },
      { name: "Site Builder", endpoint: "GET /widgets/site-builder", demoUrl: "/widgets/site-builder?demo=true", description: "Create a headless Neon site and its section hierarchy from an indented outline (admin key; demo mode simulates creation)" },
      { name: "Taxonomy Builder", endpoint: "GET /widgets/taxonomy-builder", demoUrl: "/widgets/taxonomy-builder?demo=true", description: "Bulk-create category families/categories and tag families/tags from outlines, merging with what exists (admin key; demo mode simulates creation)" }
    ],
    panels: [
      { name: "Trello Panel", endpoint: "GET /panels/trello", demoUrl: "/panels/trello", description: "Trello card management panel for Neon CMS iframe embedding with PostMessage API" },
      { name: "Trello API Proxy", endpoint: "ALL /panels/trello/api/*", description: "Proxy for Trello API calls with authentication" },
      { name: "External Sources Panel", endpoint: "GET /panels/external-sources", demoUrl: "/panels/external-sources", description: "External assets panel for searching and inserting Pexels, YouTube, DailyMotion videos and Transistor.fm podcast episodes into Neon CMS" },
      { name: "Pexels API Proxy", endpoint: "ALL /panels/external-sources/api/*", description: "Proxy for Pexels API calls with authentication" },
      { name: "YouTube API Proxy", endpoint: "ALL /panels/external-sources/api/youtube/*", description: "Proxy for YouTube Data API calls with authentication" },
      { name: "DailyMotion API Proxy", endpoint: "ALL /panels/external-sources/api/dailymotion/*", description: "Proxy for DailyMotion API calls with authentication" },
      { name: "Transistor API Proxy", endpoint: "GET /panels/external-sources/api/transistor/*", description: "Read-only proxy for Transistor.fm shows and episodes (API key added server-side)" },
      { name: "Apple Podcasts Search Proxy", endpoint: "GET /panels/external-sources/api/applepodcasts/search", description: "Read-only iTunes podcast episode search for the External Sources panel (term, limit, country)" },
      { name: "Bluesky Search Proxy", endpoint: "GET /panels/external-sources/api/bluesky/search", description: "Read-only Bluesky post search for the External Sources panel (q, limit, sort, cursor; session added server-side)" },
      { name: "Méthode Panel", endpoint: "GET /panels/methode", demoUrl: "/panels/methode", description: "Méthode object management panel with PDF preview, workflow status, and Swing integration" },
      { name: "Podcast Panel", endpoint: "GET /panels/podcast", demoUrl: "/panels/podcast?demo=true", description: "Podcast (Transistor.fm) status and force-regenerate panel for an article" },
      { name: "Méthode API Proxy", endpoint: "ALL /panels/methode/api/*", description: "Proxy for Méthode Editorial API calls with authentication and object retrieval" },
      { name: "QuickChart Panel", endpoint: "GET /panels/quickchart", demoUrl: "/panels/quickchart", description: "QuickChart.io gallery panel for browsing and importing chart examples as PNG assets into Neon CMS" },
      { name: "Social Publisher Panel", endpoint: "GET /panels/social-publisher", demoUrl: "/panels/social-publisher", description: "Unified social publishing panel for Twitter/X, Facebook, Instagram, Threads, Bluesky — with AI content generation, publication, and live metrics." },
      { name: "Social Publisher API", endpoint: "ALL /panels/social-publisher/api/*", description: "Connector registry API: /{platform}/status, /{platform}/publish, /{platform}/metrics/{id}, /generate-post" },
      { name: "Family Audit Panel", endpoint: "GET /panels/family-audit", demoUrl: "/panels/family-audit?demo=true", description: "Vertical audit timeline for any Neon object — standard and advanced verbosity levels" },
      { name: "Podcast Panel API", endpoint: "GET /panels/podcast/api/status, POST /panels/podcast/api/regenerate", description: "Podcast job status and forced regeneration for the Transistor episode of an article (?demo=true for a simulated job)" },
      { name: "Social Suite API", endpoint: "GET /panels/social-suite/api/{voices,networks,state}, POST .../{generate,regenerate,validate,publish,metrics/refresh,video/script,video/render,video/attach}, GET .../video/status, PUT .../{draft,video/draft}", description: "JSON API for the native Social Suite panel: AI drafts per network, draft save, publish (Bluesky live, others simulated), metrics refresh and the article-to-video flow (script, async render job, status, attach) (?demo=true for in-memory demo)" },
      { name: "Social Suite Simulated Post Preview", endpoint: "GET /panels/social-suite/sim/{network}/{postId}?familyRef=", description: "HTML preview of a simulated (non-live) social post with a simulated banner, network styling and latest metrics; same apikey auth as the panel API (?demo=true for the in-memory demo)" },
      { name: "Family Audit API Proxy", endpoint: "GET /panels/family-audit/api/events", description: "Proxy for Neon metrics family_audit API with familyRef authentication" }
    ],
    webhooks: [
      { name: "Neon Webhook Handler", endpoint: "POST /in/neon/webhook", description: "Process incoming Neon CMS webhooks with multi-site routing" },
      { name: "Neon Webhook (legacy, insecure)", endpoint: "POST /in/neon/webhook/legacy?env=<id>", description: "Keyless fallback, only for environments with insecureWebhook: true. Prefer /in/neon/webhook?apikey=<env key>" },
      { name: "Neon Webhook Test", endpoint: "POST /in/neon/webhook/test", description: "Test webhook handler with sample data" },
      { name: "Telegram Integration", endpoint: "N/A", description: "Automatic posting to Telegram channels for TheGlobe articles" }
    ],
    poc: [
      { name: "Mobile Client Dashboard", endpoint: "GET /mobileclient", description: "Mobile-optimized article management interface with cards view" },
      { name: "Mobile Rich Text Editor", endpoint: "GET /mobileclient/editor", description: "Quill.js-based editor for creating/editing articles with XML generation" },
      { name: "Save Article", endpoint: "POST /mobileclient/save", description: "Save article content and generate XML for Neon CMS integration" },
      { name: "Articles API - List", endpoint: "GET /mobileclient/api/articles", description: "RESTful API to retrieve list of articles with metadata" },
      { name: "Articles API - Single", endpoint: "GET /mobileclient/api/articles/:id", description: "RESTful API to retrieve specific article by UUID for editing" }
    ],
    taxonomies: [
      { name: "List Taxonomies", endpoint: "GET /iab/taxonomies", description: "List all IAB taxonomies with versions and stats" },
      { name: "Get Taxonomy", endpoint: "GET /iab/:type", description: "Get full taxonomy data (content, audience, adproduct)" },
      { name: "Lookup Labels", endpoint: "POST /iab/lookup", description: "Lookup labels for taxonomy IDs (batch supported)" },
      { name: "Search Taxonomy", endpoint: "GET /iab/search", description: "Search categories by name or path" },
      { name: "Validate IDs", endpoint: "POST /iab/validate", description: "Validate if taxonomy IDs exist" },
      { name: "Get Children", endpoint: "GET /iab/:type/children", description: "Get child categories for a parent ID" },
      { name: "Get Statistics", endpoint: "GET /iab/:type/stats", description: "Get taxonomy statistics" },
      { name: "Refresh Cache", endpoint: "POST /iab/refresh", description: "Force refresh taxonomies from GitHub" }
    ],
    tagManager: [
      { name: "Tag Manager Widget", endpoint: "GET /tags/widget", demoUrl: "/tags/widget", description: "UI for managing distribution tags, products, packages, customers, and streams" },
      { name: "List Families", endpoint: "GET /tags/families", description: "List all tag families (supports ?type=categorization|system filter)" },
      { name: "Create Family", endpoint: "POST /tags/families", description: "Create a new tag family with type (categorization or system)" },
      { name: "Add Tag", endpoint: "POST /tags/families/:familyId/tags", description: "Add a tag to a family" },
      { name: "List Products", endpoint: "GET /tags/products", description: "List all products with their tag references" },
      { name: "Create Product", endpoint: "POST /tags/products", description: "Create a product (aggregates tags)" },
      { name: "List Packages", endpoint: "GET /tags/packages", description: "List all packages with their product references" },
      { name: "Create Package", endpoint: "POST /tags/packages", description: "Create a package (aggregates products)" },
      { name: "List Customers", endpoint: "GET /tags/customers", description: "List all customers with their subscriptions and streams" },
      { name: "Create Customer", endpoint: "POST /tags/customers", description: "Create a customer with package subscriptions" },
      { name: "Customers by Package", endpoint: "GET /tags/customers/by-package/:packageId", description: "Get customers subscribed to a specific package" },
      { name: "List All Streams", endpoint: "GET /tags/streams", description: "List all distribution streams across customers" },
      { name: "Create Stream", endpoint: "POST /tags/customers/:customerId/streams", description: "Add a distribution stream to a customer (sftp, s3, api, other)" },
      { name: "List Transformers", endpoint: "GET /tags/transformers", description: "List available content transformers for stream pipelines" }
    ]
  };

  const isAdmin = isAdminRequest(request);
  const { neonEnvs, registryWarning, skippedEnvs } = servicesRegistryView(
    neonEnv.getRegistry(),
    isAdmin,
    request.neonEnv?.id || null
  );

  let siteList = null;
  let sitesErrorMessage = null;
  if (isAdmin) {
    try {
      siteList = await listSites();
    } catch (error) {
      sitesErrorMessage = error.message;
    }
  }
  const { sites, sitesError } = servicesSitesView(isAdmin, siteList, sitesErrorMessage);

  let params = {
    seo: seo,
    integrations: integrations,
    location: request.neonEnv?.label || "No environment",
    neonEnvs,
    registryWarning,
    skippedEnvs,
    sites,
    sitesError,
    version: appVersion
  };

  return reply.view("/src/pages/services-dashboard.hbs", params);
});

// Example
fastify.get("/test", async function handler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  return reply.status(200).send({
    message: "Neon Integrations Up and Running",
    version: appVersion,
    location: request.neonEnv?.label || "No environment",
    neonEnv: request.neonEnv?.id || null,
  });
});

// TEMPORARY probe (spec §10 step 2): which headers does the Neon proxy forward? Remove after rollout step 2.
fastify.get("/debug/headers", async function handler(request, reply) {
  if (!isAdminRequest(request)) return reply.status(401).send({ error: "Unauthorized" });
  const redacted = { ...request.headers };
  for (const k of ["apikey", "cookie", "authorization"]) if (redacted[k]) redacted[k] = "[redacted]";
  return { headers: redacted, resolvedEnv: request.neonEnv?.id || null, role: request.neonAuth.role, global: request.neonAuth.global };
});

// Utilities
const utilitiesHandlers = require("./src/requestHandlers/utilities.js");
fastify.post("/utilities/cleanup", utilitiesHandlers.cleanupHandler);
fastify.post("/ai/openai", utilitiesHandlers.openAiHandler);
fastify.get("/sources/pexels", utilitiesHandlers.pexelsPhotosHandler);
fastify.get("/utilities/services", utilitiesHandlers.neonDiscoveryHandler);

// Metadata
const metadataHandlers = require("./src/requestHandlers/metadata.js");
fastify.post("/utilities/metadata/update", metadataHandlers.updateMetadataHandler);

// Neon Metrics API
const neonMetricsHandlers = require("./src/requestHandlers/neon-metrics.js");
fastify.get("/neon/api/core/metrics", neonMetricsHandlers.getMetricsReportsHandler);
fastify.get("/neon/api/core/metrics/*", neonMetricsHandlers.getMetricsDataHandler);

/**
 *
 * Widgets
 *
 */
const widgetHandlers = require("./src/requestHandlers/widgets.js");
const neonEventsHandlers = require("./src/requestHandlers/neon-events.js");
fastify.get("/widgets/test", widgetHandlers.testWidgetHandler);
fastify.get("/widgets/drop", widgetHandlers.dropWidgetHandler);
fastify.post("/widgets/drop/upload", widgetHandlers.asyncDropUploadWidgetHandler);
fastify.get("/widgets/wires", widgetHandlers.wiresWidgetHandler);
fastify.get("/widgets/breakingnews", widgetHandlers.breakingNewsWidgetHandler);
fastify.post("/widgets/breakingnews/publish", widgetHandlers.breakingNewsPublishHandler);
fastify.get("/widgets/smartocto-dashboard", widgetHandlers.smartOctoDashboardHandler);
fastify.get("/widgets/neon-analytics", widgetHandlers.neonAnalyticsDashboardHandler);
fastify.get("/widgets/welcome", widgetHandlers.welcomeWidgetHandler);
fastify.get("/widgets/planning-board", widgetHandlers.planningBoardWidgetHandler);
fastify.get("/widgets/neon-grid", widgetHandlers.neonGridWidgetHandler);
fastify.get("/api/neon/grid/articles", widgetHandlers.neonGridDataHandler);
fastify.post("/api/neon/grid/duplicate", widgetHandlers.neonGridDuplicateHandler);
fastify.post("/api/neon/nodes/unlock", widgetHandlers.neonNodeUnlockHandler);
fastify.get("/widgets/print-query-board", widgetHandlers.printQueryBoardHandler);
fastify.get("/api/print-query-board/stories", widgetHandlers.printQueryBoardDataHandler);
fastify.get("/widgets/nss-demo", widgetHandlers.nssDemoWidgetHandler);
fastify.get("/widgets/site-builder", widgetHandlers.siteBuilderWidgetHandler);
fastify.get("/widgets/taxonomy-builder", widgetHandlers.taxonomyBuilderWidgetHandler);

// Site Builder (create a Neon site from a section outline)
const siteBuilderHandlers = require("./src/requestHandlers/site-builder.js");
fastify.post("/api/neon/site-builder/preview", siteBuilderHandlers.previewSiteHandler);
fastify.post("/api/neon/site-builder/create", siteBuilderHandlers.createSiteHandler);

// Taxonomy Builder (bulk category and tag families)
const taxonomyBuilderHandlers = require("./src/requestHandlers/taxonomy-builder.js");
const taxonomyBodyLimit = { bodyLimit: taxonomyBuilderHandlers.BODY_LIMIT };
fastify.post("/api/neon/taxonomy-builder/preview", taxonomyBodyLimit, taxonomyBuilderHandlers.previewTaxonomyHandler);
fastify.post("/api/neon/taxonomy-builder/create", taxonomyBodyLimit, taxonomyBuilderHandlers.createTaxonomyHandler);
fastify.post("/api/neon/taxonomy-builder/jobs", taxonomyBodyLimit, taxonomyBuilderHandlers.startTaxonomyJobHandler);
fastify.get("/api/neon/taxonomy-builder/jobs", taxonomyBuilderHandlers.listTaxonomyJobsHandler);
fastify.get("/api/neon/taxonomy-builder/jobs/:id", taxonomyBuilderHandlers.getTaxonomyJobHandler);
fastify.get("/api/neon/taxonomy-builder/jobs/:id/report", taxonomyBuilderHandlers.taxonomyJobReportHandler);
fastify.post("/api/neon/taxonomy-builder/jobs/:id/cancel", taxonomyBodyLimit, taxonomyBuilderHandlers.cancelTaxonomyJobHandler);
fastify.get("/widgets/neon-create", widgetHandlers.neonCreateWidgetHandler);
fastify.post("/api/neon/create", widgetHandlers.neonCreateHandler);
fastify.get("/widgets/flash-rapido", widgetHandlers.flashRapidoWidgetHandler);
fastify.post("/widgets/flash-rapido/publish", widgetHandlers.flashRapidoPublishHandler);

// Neon live events proxy (client-notifier SSE)
fastify.post("/api/neon/events/subscribe", neonEventsHandlers.neonEventsSubscribeHandler);

// Health probe (unauthenticated, no Neon call)
require("./src/requestHandlers/health.js").registerHealth(fastify);

/**
 *
 * Panels
 *
 */
const panelHandlers = require("./src/requestHandlers/panels.js");
fastify.get("/panels/trello", panelHandlers.trelloPanelHandler);
fastify.get("/panels/external-sources", panelHandlers.externalSourcesPanelV2Handler);
fastify.get("/panels/methode", panelHandlers.methodePanelHandler);
fastify.get("/panels/quickchart", panelHandlers.quickchartPanelHandler);
fastify.get("/panels/podcast", panelHandlers.podcastPanelHandler);
fastify.get("/panels/article-pdf", panelHandlers.articlePdfPanelHandler);
fastify.get("/panels/article-pdf/generate", panelHandlers.generateArticlePdfHandler);
fastify.get("/panels/ga4-analytics", panelHandlers.ga4AnalyticsPanelHandler);
fastify.get("/panels/smartocto", panelHandlers.smartOctoPanelHandler);
fastify.post("/panels/upload-asset", panelHandlers.uploadAssetHandler);
fastify.register(async function (fastify) {
  fastify.route({
    method: ['GET', 'POST', 'PUT', 'DELETE'],
    url: '/panels/trello/api/*',
    handler: panelHandlers.trelloApiProxyHandler
  });
});
fastify.register(async function (fastify) {
  fastify.route({
    method: ['GET', 'POST', 'PUT', 'DELETE'],
    url: '/panels/external-sources/api/pexels/*',
    handler: panelHandlers.pexelsApiProxyHandler
  });
});
fastify.register(async function (fastify) {
  fastify.route({
    method: ['GET', 'POST', 'PUT', 'DELETE'],
    url: '/panels/external-sources/api/youtube/*',
    handler: panelHandlers.youtubeApiProxyHandler
  });
});
fastify.register(async function (fastify) {
  fastify.route({
    method: ['GET', 'POST', 'PUT', 'DELETE'],
    url: '/panels/external-sources/api/dailymotion/*',
    handler: panelHandlers.dailymotionApiProxyHandler
  });
});
fastify.register(async function (fastify) {
  fastify.route({
    method: ['GET'],
    url: '/panels/external-sources/api/transistor/*',
    handler: panelHandlers.transistorApiProxyHandler
  });
});
fastify.register(async function (fastify) {
  fastify.route({
    method: ['GET'],
    url: '/panels/external-sources/api/applepodcasts/search',
    handler: panelHandlers.applePodcastsSearchHandler
  });
});
fastify.register(async function (fastify) {
  fastify.route({
    method: ['GET'],
    url: '/panels/external-sources/api/bluesky/search',
    handler: panelHandlers.blueskySearchHandler
  });
});
fastify.register(async function (fastify) {
  fastify.route({
    method: ['GET', 'POST', 'PUT', 'DELETE'],
    url: '/panels/methode/api/*',
    handler: panelHandlers.methodeApiProxyHandler
  });
});
// Social Publisher (replaces legacy Social Media panel)
fastify.get("/panels/social-publisher", panelHandlers.socialPublisherPanelHandler);
fastify.register(async function (fastify) {
  fastify.route({
    method: ['GET', 'POST', 'PUT', 'DELETE'],
    url: '/panels/social-publisher/api/*',
    handler: panelHandlers.socialPublisherApiProxyHandler
  });
});
fastify.get("/panels/family-audit", panelHandlers.familyAuditPanelV2Handler);
fastify.register(async function (fastify) {
  fastify.route({
    method: ['GET'],
    url: '/panels/family-audit/api/events',
    handler: panelHandlers.familyAuditApiProxyHandler
  });
});
const claudeChatHandlers = require("./src/requestHandlers/claude-chat-handler.js");
fastify.get("/panels/claude-chat", claudeChatHandlers.claudeChatPanelHandler);
fastify.register(async function (fastify) {
  fastify.route({
    method: ['POST'],
    url: '/panels/claude-chat/api/chat',
    handler: claudeChatHandlers.claudeChatApiHandler
  });
});

/**
 *
 * From the Neon to the World
 *
 */

// Méthode
const methodeHandlers = require("./src/requestHandlers/methode.js");
fastify.get("/out/methode", methodeHandlers.getMethodeHandler);
fastify.post("/out/methode", methodeHandlers.postMethodeHandler);
fastify.post("/out/methode/test", methodeHandlers.postMethodeTest);

const { withInsecureEnvParam } = require("./src/helpers/neon-env/insecure-webhook.js");
// Transistor podcast
const transistorHandlers = require("./src/requestHandlers/transistor.js");
fastify.get("/out/transistor", transistorHandlers.getTransistorHandler);
fastify.post("/out/transistor", transistorHandlers.postTransistorWebhook);
fastify.get("/out/transistor/legacy", transistorHandlers.getTransistorHandler);
fastify.post("/out/transistor/legacy", withInsecureEnvParam(transistorHandlers.postTransistorWebhookLegacy));
// Social Suite publish webhook
const socialWebhook = require("./src/requestHandlers/social-webhook.js");
fastify.get("/out/social", socialWebhook.getSocialWebhookHandler);
fastify.post("/out/social", socialWebhook.postSocialWebhook);
fastify.get("/out/social/legacy", socialWebhook.getSocialWebhookHandler);
fastify.post("/out/social/legacy", withInsecureEnvParam(socialWebhook.postSocialWebhookLegacy));
fastify.get("/panels/podcast/api/status", transistorHandlers.getPodcastStatus);
fastify.post("/panels/podcast/api/regenerate", transistorHandlers.postPodcastRegenerate);

// Social Suite panel API
const socialSuite = require("./src/requestHandlers/social-suite.js");
fastify.get("/panels/social-suite/api/voices", socialSuite.getVoices);
fastify.get("/panels/social-suite/api/networks", socialSuite.getNetworks);
fastify.get("/panels/social-suite/api/state", socialSuite.getState);
fastify.get("/panels/social-suite/sim/:network/:postId", socialSuite.getSimPreview);
fastify.post("/panels/social-suite/api/generate", socialSuite.postGenerate);
fastify.post("/panels/social-suite/api/regenerate", socialSuite.postRegenerate);
fastify.post("/panels/social-suite/api/validate", socialSuite.postValidate);
fastify.put("/panels/social-suite/api/draft", socialSuite.putDraft);
fastify.post("/panels/social-suite/api/publish", socialSuite.postPublish);
fastify.post("/panels/social-suite/api/metrics/refresh", socialSuite.postMetricsRefresh);
fastify.post("/panels/social-suite/api/video/script", socialSuite.postVideoScript);
fastify.put("/panels/social-suite/api/video/draft", socialSuite.putVideoDraft);
fastify.post("/panels/social-suite/api/video/render", socialSuite.postVideoRender);
fastify.get("/panels/social-suite/api/video/status", socialSuite.getVideoStatus);
fastify.post("/panels/social-suite/api/video/attach", socialSuite.postVideoAttach);

// Sendgrid
const neonExportHandlers = require("./src/requestHandlers/neon-export.js");
fastify.get("/out/sendgrid", neonExportHandlers.getSendgridHandler);
fastify.post("/out/sendgrid", neonExportHandlers.postSendgridHandler);

// Mailjet
fastify.get("/out/mailjet", neonExportHandlers.getMailjetHandler);
fastify.post("/out/mailjet", neonExportHandlers.postMailjetHandler);

// Neon Webhooks
const neonWebhookHandlers = require("./src/requestHandlers/neon-webhooks.js");
fastify.get("/in/neon/webhook", neonWebhookHandlers.getNeonWebhookHandler);
fastify.post("/in/neon/webhook", neonWebhookHandlers.postNeonWebhookHandler);
fastify.post("/in/neon/webhook/test", neonWebhookHandlers.postNeonWebhookTest);
// Known-insecure fallback (opt-in per env via "insecureWebhook": true): env from ?env=, no apikey
fastify.post("/in/neon/webhook/legacy", withInsecureEnvParam(neonWebhookHandlers.postNeonWebhookHandler));

/**
 *
 * From the World to Neon
 *
 */
const neonImportHandlers = require("./src/requestHandlers/neon-import.js");
fastify.post("/in/neon", neonImportHandlers.importHandler);
fastify.post("/in/neon/from/guardian", neonImportHandlers.importFromGuardianHandler);
fastify.post("/in/neon/from/rss", neonImportHandlers.importFromRssHandler);
fastify.post("/in/neon/from/guardian/test", neonImportHandlers.importTest);
fastify.get("/in/googledocs", neonImportHandlers.importFromGoogleDocsHandler);
fastify.post("/in/binary", neonImportHandlers.importBinaryHandler);

/**
 *
 * Delayed simulated import to Neon
 *
 */
const delayedImportHandlers = require("./src/requestHandlers/neon-delayed-import.js");
fastify.post("/in/delayed-import", delayedImportHandlers.submitJobHandler);
fastify.get("/in/delayed-import", delayedImportHandlers.listJobsHandler);
fastify.get("/in/delayed-import/:jobId", delayedImportHandlers.getJobHandler);
fastify.delete("/in/delayed-import/:jobId", delayedImportHandlers.cancelJobHandler);

const rssDelayedImportHandlers = require("./src/requestHandlers/neon-rss-delayed-import.js");
fastify.post("/in/delayed-import/from/rss", rssDelayedImportHandlers.submitRssDelayedImportHandler);

/**
 *
 * Trello to Neon
 *
 */

const trelloHandlers = require("./src/requestHandlers/trello.js");
fastify.get("/in/trello", trelloHandlers.mainPageHandler);
fastify.get("/in/trello/send-to-neon.html", trelloHandlers.sendToNeonPageHandler);
fastify.get("/in/trello/authorization.html", trelloHandlers.authorizationPageHandler);
fastify.get("/in/trello/neon/login.html", trelloHandlers.loginPageHandler);
fastify.post("/in/trello/neon", trelloHandlers.trelloToNeonHandler);

/**
 *
 * Mobile Client POC
 *
 */
const mobileClientHandlers = require("./src/requestHandlers/mobile-client.js");
fastify.get("/mobileclient", mobileClientHandlers.getMobileClientHandler);
fastify.get("/mobileclient/editor", mobileClientHandlers.getMobileClientEditorHandler);
fastify.post("/mobileclient/save", mobileClientHandlers.postMobileClientSaveHandler);
fastify.get("/mobileclient/api/articles", mobileClientHandlers.getMobileClientApiArticlesHandler);
fastify.get("/mobileclient/api/articles/:id", mobileClientHandlers.getMobileClientApiArticleHandler);

/**
 *
 * IAB Taxonomies API
 *
 */
const iabTaxonomiesHandlers = require("./src/requestHandlers/iab-taxonomies.js");
fastify.register(async function (fastify) {
  await iabTaxonomiesHandlers.registerRoutes(fastify, {
    apikey: process.env.NEON_EXT_APIKEY
  });
});

// Initialize IAB taxonomies cache on startup (non-blocking)
const { initializeAll } = require("./src/connectors/iab-taxonomies-connector");
setImmediate(async () => {
  try {
    console.log('[IAB Taxonomies] Initializing cache...');
    const results = await initializeAll();

    if (results.initialized.length > 0) {
      console.log(`[IAB Taxonomies] ✓ Downloaded and cached: ${results.initialized.join(', ')}`);
    }
    if (results.cached.length > 0) {
      console.log(`[IAB Taxonomies] ✓ Already cached: ${results.cached.join(', ')}`);
    }
    if (results.errors.length > 0) {
      console.error(`[IAB Taxonomies] ✗ Errors: ${results.errors.length}`);
      results.errors.forEach(err => {
        console.error(`  - ${err.type}: ${err.error}`);
      });
    }
  } catch (error) {
    console.error('[IAB Taxonomies] Failed to initialize:', error.message);
  }
});

/**
 *
 * Neon Config Cache API
 *
 */
const neonConfigHandlers = require("./src/requestHandlers/neon-config.js");
fastify.register(async function (fastify) {
  await neonConfigHandlers.registerRoutes(fastify, {
    apikey: process.env.NEON_EXT_APIKEY
  });
});

// Initialize Neon config cache on startup (non-blocking)
const { initializeAllEnvs: initializeNeonConfigAllEnvs } = require("./src/connectors/neon-config-connector");
setImmediate(async () => {
  try {
    console.log('[Neon Config] Initializing cache for all environments...');
    const byEnv = await initializeNeonConfigAllEnvs(neonEnv.getRegistry());
    for (const [envId, results] of Object.entries(byEnv)) {
      if (results.error) {
        console.error(`[Neon Config] [env=${envId}] ✗ ${results.error}`);
        continue;
      }
      console.log(`[Neon Config] [env=${envId}] ✓ fetched: ${results.initialized.join(', ') || '-'} | cached: ${results.cached.join(', ') || '-'}`);
      results.errors.forEach(err => console.error(`[Neon Config] [env=${envId}]   - ${err.type}: ${err.error}`));
    }
  } catch (error) {
    console.error('[Neon Config] Failed to initialize:', error.message);
  }
});

/**
 *
 * Tag Manager
 *
 */
const tagManagerHandlers = require("./src/requestHandlers/tag-manager.js");
fastify.register(async function (fastify) {
  await tagManagerHandlers.registerRoutes(fastify, {
    apikey: process.env.NEON_EXT_APIKEY
  });
});

// Initialize tag manager data on startup (non-blocking)
const tagManagerStore = require("./src/helpers/tag-manager-store");
setImmediate(async () => {
  try {
    await tagManagerStore.initializeDefaults();
    console.log('[Tag Manager] Data files initialized');
  } catch (error) {
    console.error('[Tag Manager] Failed to initialize:', error.message);
  }
});

/**
 *
 * Run the server and report out to the logs
 *
 */
// Configure server host and port
const port = process.env.PORT || 3000;
const host = process.env.HOST || "0.0.0.0";
const projectDomain = process.env.PROJECT_DOMAIN || "http://localhost:" + port;

// Release the port promptly on nodemon restarts (SIGTERM/SIGUSR2) and Ctrl+C (SIGINT).
// Without this, fastify's server can stay bound briefly, causing EADDRINUSE on the next start.
function shutdown(signal) {
  console.log(`\n${signal} received, closing server...`);
  fastify.close(() => process.exit(0));
}
process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGUSR2", () => shutdown("SIGUSR2"));

fastify.listen(
  { port: port, host: host },
  function (err, address) {
    if (err) {
      console.error(err);
      process.exit(1);
    }
    
    console.log(`🚀 Server is running on ${address}`);
    console.log(`🔗 Neon environments: ${neonEnv.getRegistry().ids().join(', ') || '(none)'}`);

    if (process.env.NODE_ENV !== 'test') {
      try {
        const { startTokenRenewal } = require('./src/helpers/social/token-renewal');
        const { getStore } = require('./src/helpers/social/tokens');
        const { storeKey } = require('./src/connectors/social-auth');
        const RENEWABLE = ['tiktok', 'youtubeshorts', 'instagram', 'linkedin'];
        startTokenRenewal({
          store: getStore(),
          networks: () => {
            const registry = require('./src/connectors/connector-registry');
            const live = registry.networkStatus().filter((s) => s.mode === 'live').map((s) => storeKey(s.platform));
            return [...new Set(live)].filter((k) => RENEWABLE.includes(k));
          }
        });
      } catch (err) {
        console.log(`[social-tokens] renewal not started: ${String((err && err.message) || err).split('\n')[0]}`);
      }
    }

    // Show additional access information
    const protocol = httpsOptions.https ? 'https' : 'http';
    const defaultPort = httpsOptions.https ? 443 : 80;
    const portDisplay = port == defaultPort ? '' : `:${port}`;
    
    if (host === "0.0.0.0") {
      console.log(`📱 Local access: ${protocol}://localhost${portDisplay}`);
      console.log(`🌐 Network access: ${projectDomain}`);
      console.log(`📋 Services dashboard: ${projectDomain}/services`);
      console.log(`📲 Mobile client: ${projectDomain}/mobileclient`);
      
      if (httpsOptions.https) {
        console.log(`🔒 Custom domain: ${protocol}://integrations.neon-examples.test${portDisplay}`);
      }
    } else {
      console.log(`🏠 Available at: ${protocol}://${host}${portDisplay}`);
    }
  }
);
