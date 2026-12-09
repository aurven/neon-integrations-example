const fs = require("fs");
const path = require("path");
const seo = require("../seo.json");
const axios = require("axios");
const neon = require("../helpers/neon-bo-api-v3.js");
const imagesImporter = require("../images-importer.js");
const { MethodeClient } = require("../helpers/methode-bo-api.js");
const { createStoryPreviewWithSetup } = require("../helpers/methode-bo-api.js");
const { authenticate, shouldShowMaintenance } = require("../helpers/auth.js");
const { parseNeonArticleContent } = require("../helpers/neon-content-parser.js");
const neonEnv = require("../helpers/neon-env");
const { generateArticlePDF } = require("../helpers/pdf-generator.js");
const { applyMetadataChanges } = require("../helpers/metadata-xpath-utils.js");
const { transistorProxyUrl } = require("../helpers/transistor/panel-proxy.js");
const { applePodcastsSearchUrl } = require("../helpers/applepodcasts/panel-search.js");
const { blueskySearchParams } = require("../helpers/bluesky/panel-search.js");
const blueskyConnector = require("../connectors/bluesky-connector.js");

function loadPrintConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, '../../conf/widgets/print-query-board/print-query-board-config.json'), 'utf8'));
  } catch (e) {
    console.warn('Could not load print config:', e.message);
    return {};
  }
}

function trelloPanelHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  // Check if maintenance page should be shown
  if (shouldShowMaintenance(request, auth, 'trello')) {
    return reply.view("/src/panels/maintenance-panel.hbs", {
      seo: seo,
      panelName: "Trello",
      isDemoMode: request.query.demo === 'maintenance'
    });
  }

  const externalRef = request.query.externalRef;

  // params is an object we'll pass to our handlebars template
  let params = {
    seo: seo,
    apiKey: auth.apikey,
    neonAppUrl: neonEnv.appUrl(),
    trelloApiKey: neonEnv.serviceConfig('trello').apiKey,
    trelloToken: neonEnv.serviceConfig('trello').token,
    trelloOrganizationId: neonEnv.serviceConfig('trello').organizationId,
    externalRef: externalRef || null,
    isDraggable: !!neonEnv.serviceConfig('trello').panelDraggable
  };

  // The Handlebars code will be able to access the parameter values and build them into the page
  return reply.view("/src/panels/trello-panel.hbs", params);
}

function externalSourcesPanelHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  // params is an object we'll pass to our handlebars template
  let params = {
    seo: seo,
    apiKey: auth.apikey,
    pexelsApiKey: neonEnv.serviceConfig('pexels').apiKey,
    youtubeApiKey: neonEnv.serviceConfig('youtube').apiKey,
    dailymotionApiKey: neonEnv.serviceConfig('dailymotion').apiKey,
    dailymotionApiSecret: neonEnv.serviceConfig('dailymotion').apiSecret,
    integrationsApiKey: auth.apikey
  };

  // The Handlebars code will be able to access the parameter values and build them into the page
  return reply.view("/src/panels/external-sources-panel.hbs", params);
}

async function trelloApiProxyHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  // Extract endpoint from the full URL path
  const fullPath = request.url.split('?')[0]; // Remove query string
  const endpoint = fullPath.replace('/panels/trello/api/', '');
  const method = request.method.toLowerCase();
  
  try {
    const baseUrl = 'https://api.trello.com/1';
    const url = `${baseUrl}/${endpoint}`;
    
    // Set up OAuth Authorization header
    const authHeader = `OAuth oauth_consumer_key="${neonEnv.serviceConfig('trello').apiKey}", oauth_token="${neonEnv.serviceConfig('trello').token}"`;
    
    const config = {
      headers: {
        'Authorization': authHeader,
        'Content-Type': 'application/json'
      },
      params: request.query // Pass through any additional query parameters
    };

    let response;
    if (method === 'get') {
      response = await axios.get(url, config);
    } else if (method === 'post') {
      response = await axios.post(url, request.body, config);
    } else if (method === 'put') {
      response = await axios.put(url, request.body, config);
    } else if (method === 'delete') {
      response = await axios.delete(url, config);
    }

    return reply.send(response.data);
  } catch (error) {
    console.error('Trello API proxy error:', error.response?.data || error.message);
    return reply.status(error.response?.status || 500).send({
      error: 'Trello API error',
      details: error.response?.data || error.message
    });
  }
}

async function pexelsApiProxyHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  // Extract endpoint from the full URL path (includes v1/ or videos/)
  const fullPath = request.url.split('?')[0]; // Remove query string
  const endpoint = fullPath.replace('/panels/external-sources/api/pexels/', '');
  const method = request.method.toLowerCase();

  console.log('Pexels API Proxy Handler << IN');
  console.log(`  Request URL: ${request.url}`);
  console.log(`  Extracted endpoint: ${endpoint}`);
  console.log(`  Method: ${method}`);
  console.log(`  Query params: ${JSON.stringify(request.query)}`);

  try {
    // Simple passthrough - endpoint already includes v1/ or videos/
    const baseUrl = 'https://api.pexels.com';
    const url = `${baseUrl}/${endpoint}`;

    const config = {
      headers: {
        'Authorization': neonEnv.serviceConfig('pexels').apiKey,
        'Content-Type': 'application/json'
      },
      params: request.query // Pass through query parameters
    };

    let response;
    if (method === 'get') {
      response = await axios.get(url, config);
    } else if (method === 'post') {
      response = await axios.post(url, request.body, config);
    } else if (method === 'put') {
      response = await axios.put(url, request.body, config);
    } else if (method === 'delete') {
      response = await axios.delete(url, config);
    }

    console.log('Pexels API Proxy Handler << OUT');
    console.log(`  Final API URL: ${url}`);
    console.log(`  Status: ${response.status}`);

    return reply.send(response.data);
  } catch (error) {
    console.error('Pexels API proxy error:', error.response?.data || error.message);
    return reply.status(error.response?.status || 500).send({
      error: 'Pexels API error',
      details: error.response?.data || error.message
    });
  }
}

// Transistor.fm: read-only (shows/episodes) proxy; x-api-key added here, never sent to the browser.
async function transistorApiProxyHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }
  const { apiKey } = neonEnv.serviceConfig('transistor');
  if (!apiKey) {
    return reply.status(503).send({ error: 'Transistor not configured (TRANSISTOR_API_KEY missing)' });
  }
  const endpoint = request.url.split('?')[0].replace('/panels/external-sources/api/transistor/', '');
  const url = transistorProxyUrl(endpoint, request.query);
  if (!url) {
    return reply.status(403).send({ error: 'Transistor endpoint not allowed', endpoint });
  }
  try {
    const t0 = Date.now();
    const response = await axios.get(url, { headers: { 'x-api-key': apiKey, Accept: 'application/json' } });
    console.log(`[transistor-panel] GET ${url.replace('https://api.transistor.fm', '')} -> ${response.status} in ${Date.now() - t0}ms`);
    return reply.send(response.data);
  } catch (error) {
    const status = error.response?.status || 502;
    console.error(`[transistor-panel] GET ${endpoint} failed: HTTP ${status}`);
    return reply.status(status).send({ error: 'Transistor API error', status });
  }
}

// Apple Podcasts (iTunes Search): read-only, no upstream auth.
async function applePodcastsSearchHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }
  const url = applePodcastsSearchUrl(request.query);
  if (!url) {
    return reply.status(403).send({ error: 'Apple Podcasts search not allowed' });
  }
  try {
    const t0 = Date.now();
    const response = await axios.get(url, { headers: { Accept: 'application/json' }, timeout: 10000 });
    console.log(`[applepodcasts-panel] search -> ${response.status} in ${Date.now() - t0}ms`);
    return reply.send(response.data);
  } catch (error) {
    const status = error.response?.status || 502;
    console.error(`[applepodcasts-panel] search failed: HTTP ${status}`);
    return reply.status(status).send({ error: 'Apple Podcasts API error', status });
  }
}

// Bluesky searchPosts: read-only; session token from the connector, never sent to the browser or logged.
async function blueskySearchHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }
  const missing = neonEnv.missingServiceFields('bluesky', ['handle', 'appPassword']);
  if (missing.length > 0) {
    return reply.status(503).send({ error: `Bluesky not configured (missing: ${missing.join(', ')})` });
  }
  const params = blueskySearchParams(request.query);
  const upstream = 'https://bsky.social/xrpc/app.bsky.feed.searchPosts';
  const t0 = Date.now();
  try {
    let response;
    for (let attempt = 0; attempt < 2; attempt++) {
      const session = await blueskyConnector.getSession();
      try {
        response = await axios.get(upstream, {
          params,
          headers: { Authorization: `Bearer ${session.accessJwt}`, Accept: 'application/json' },
          timeout: 10000
        });
        break;
      } catch (error) {
        if (error.response?.status === 401 && attempt === 0) {
          blueskyConnector.clearSession();
          continue;
        }
        throw error;
      }
    }
    console.log(`[bluesky-panel] search -> ${response.status} in ${Date.now() - t0}ms`);
    return reply.send(response.data);
  } catch (error) {
    const upstreamStatus = error.response?.status || 502;
    console.error(`[bluesky-panel] search failed: HTTP ${upstreamStatus}`);
    // Never reflect upstream auth failures (our credentials/session) to the browser.
    const status = upstreamStatus === 401 || upstreamStatus === 403 ? 502 : upstreamStatus;
    return reply.status(status).send({ error: 'Bluesky API error', status });
  }
}

async function youtubeApiProxyHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  // Extract endpoint from the full URL path
  const fullPath = request.url.split('?')[0]; // Remove query string
  const endpoint = fullPath.replace('/panels/external-sources/api/youtube/', '');
  const method = request.method.toLowerCase();

  console.log('YouTube API Proxy Handler << IN');
  console.log(`  Request URL: ${request.url}`);
  console.log(`  Extracted endpoint: ${endpoint}`);
  console.log(`  Method: ${method}`);
  console.log(`  Query params: ${JSON.stringify(request.query)}`);

  try {
    const baseUrl = 'https://www.googleapis.com/youtube/v3';
    const url = `${baseUrl}/${endpoint}`;

    const config = {
      headers: {
        'Content-Type': 'application/json'
      },
      params: {
        ...request.query,
        key: neonEnv.serviceConfig('youtube').apiKey
      }
    };

    let response;
    if (method === 'get') {
      response = await axios.get(url, config);
    } else if (method === 'post') {
      response = await axios.post(url, request.body, config);
    } else if (method === 'put') {
      response = await axios.put(url, request.body, config);
    } else if (method === 'delete') {
      response = await axios.delete(url, config);
    }

    console.log('YouTube API Proxy Handler << OUT');
    console.log(`  Final API URL: ${url}`);
    console.log(`  Status: ${response.status}`);

    return reply.send(response.data);
  } catch (error) {
    console.error('YouTube API proxy error:', error.response?.data || error.message);
    return reply.status(error.response?.status || 500).send({
      error: 'YouTube API error',
      details: error.response?.data || error.message
    });
  }
}

// OAuth token cache for DailyMotion
let dailymotionTokenCache = {
  token: null,
  expiresAt: null
};

/**
 * Get OAuth 2.0 access token for DailyMotion API
 */
async function getDailymotionAccessToken() {
  const { apiKey, apiSecret } = neonEnv.serviceConfig('dailymotion');

  // If no credentials, return null
  if (!apiKey || !apiSecret) {
    return null;
  }

  // Check if we have a valid cached token
  if (dailymotionTokenCache.token && dailymotionTokenCache.expiresAt && Date.now() < dailymotionTokenCache.expiresAt) {
    return dailymotionTokenCache.token;
  }

  // Get new token
  try {
    const response = await axios.post('https://api.dailymotion.com/oauth/token', null, {
      params: {
        grant_type: 'client_credentials',
        client_id: apiKey,
        client_secret: apiSecret
      }
    });

    const { access_token, expires_in } = response.data;

    // Cache the token (subtract 60 seconds for safety margin)
    dailymotionTokenCache.token = access_token;
    dailymotionTokenCache.expiresAt = Date.now() + (expires_in - 60) * 1000;

    console.log('DailyMotion access token obtained for proxy');
    return access_token;
  } catch (error) {
    console.error('Failed to get DailyMotion access token:', error.message);
    return null;
  }
}

async function dailymotionApiProxyHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  // Extract endpoint from the full URL path
  const fullPath = request.url.split('?')[0]; // Remove query string
  const endpoint = fullPath.replace('/panels/external-sources/api/dailymotion/', '');
  const method = request.method.toLowerCase();

  try {
    // Get OAuth access token
    const accessToken = await getDailymotionAccessToken();

    console.log('DailyMotion API Proxy Handler << IN');
    console.log(`  Request URL: ${request.url}`);
    console.log(`  Extracted endpoint: ${endpoint}`);
    console.log(`  Method: ${method}`);
    console.log(`  Query params: ${JSON.stringify(request.query)}`);
    console.log(`  OAuth token: ${accessToken ? 'present' : 'not available'}`);

    const baseUrl = 'https://api.dailymotion.com';
    const url = `${baseUrl}/${endpoint}`;

    const config = {
      headers: {
        'Content-Type': 'application/json'
      },
      params: request.query
    };

    // Add access token if available
    if (accessToken) {
      config.params.access_token = accessToken;
    }

    let response;
    if (method === 'get') {
      response = await axios.get(url, config);
    } else if (method === 'post') {
      response = await axios.post(url, request.body, config);
    } else if (method === 'put') {
      response = await axios.put(url, request.body, config);
    } else if (method === 'delete') {
      response = await axios.delete(url, config);
    }

    console.log('DailyMotion API Proxy Handler << OUT');
    console.log(`  Final API URL: ${url}`);
    console.log(`  Status: ${response.status}`);

    return reply.send(response.data);
  } catch (error) {
    console.error('DailyMotion API proxy error:', error.response?.data || error.message);
    return reply.status(error.response?.status || 500).send({
      error: 'DailyMotion API error',
      details: error.response?.data || error.message
    });
  }
}

async function uploadAssetHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }
  
  const { imageUrl, imageName, workspace } = request.body;
  
  if (!imageUrl) {
    return reply.status(400).send({ error: "imageUrl is required" });
  }
  
  try {
    console.log(`Starting asset upload: ${imageUrl}`);

    const uploadResult = await imagesImporter.uploadImage({
      imageName: imageName || `trello-asset-${Date.now()}`,
      imageUrl: imageUrl,
      workspace: workspace || '/Convergent/News',
      story: {}
    });

    console.log(`Asset uploaded successfully:`, uploadResult);
    
    return reply.send({
      success: true,
      result: uploadResult,
      message: 'Asset uploaded successfully to Neon'
    });
    
  } catch (error) {
    console.error('Asset upload error:', error.message);
    return reply.status(500).send({
      error: 'Asset upload failed',
      details: error.message
    });
  }
}

function methodePanelHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }


  // Check if maintenance page should be shown
  if (shouldShowMaintenance(request, auth, 'methode')) {
    return reply.view("/src/panels/maintenance-panel.hbs", {
      seo: seo,
      panelName: "Méthode",
      isDemoMode: request.query.demo === 'maintenance'
    });
  }

  const methodeId = request.query.methodeId;

  let params = {
    seo: seo,
    apiKey: auth.apikey,
    neonAppUrl: neonEnv.appUrl(),
    swingAppUrl: neonEnv.serviceConfig('methode').swingAppUrl,
    swingHost: neonEnv.serviceConfig('methode').swingHost,
    methodeId: methodeId || null,
    printConfig: JSON.stringify(loadPrintConfig()),
  };

  return reply.view("/src/panels/methode-panel.hbs", params);
}

function quickchartPanelHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  // params is an object we'll pass to our handlebars template
  let params = {
    seo: seo,
    apiKey: auth.apikey,
    neonAppUrl: neonEnv.appUrl()
  };

  // The Handlebars code will be able to access the parameter values and build them into the page
  return reply.view("/src/panels/quickchart-panel.hbs", params);
}

async function methodeApiProxyHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  // Extract endpoint from the full URL path
  const fullPath = request.url.split('?')[0];
  const endpoint = fullPath.replace('/panels/methode/api/', '');
  const method = request.method.toLowerCase();
  
  try {
    // Create a temporary Méthode client for this request
    const methodeClient = new MethodeClient();
    
    // Login with credentials from environment
    await methodeClient.login({
      username: neonEnv.serviceConfig('methode').username,
      password: neonEnv.serviceConfig('methode').password
    });

    let result;
    
    // Handle different endpoint patterns
    if (endpoint.startsWith('object/')) {
      const objectId = endpoint.split('/')[1];
      if (!objectId) {
        return reply.status(400).send({ error: "Object ID is required" });
      }

      // Get the Méthode object
      const methodeObject = await methodeClient.getObject(objectId);

      if (!methodeObject) {
        return reply.status(404).send({ error: "Object not found" });
      }

      // Transform the raw Méthode object into our panel format
      const transformedObject = {
        id: methodeObject.id || objectId,
        title: methodeObject.systemAttributes?.props?.title || 'Untitled',
        workflowStatus: methodeObject.statusInfo?.name || 'unknown',
        workflowStatusColor: methodeObject.statusInfo?.identifier || '#000000',
        pdfUrl: methodeObject.pdfUrl || null,
        publicationInfo: {
          products: methodeObject.products || [],
          editions: methodeObject.editions || [],
          pages: methodeObject.pages || []
        }
      };

      result = { result: transformedObject };
    } else if (endpoint === 'preview/create' && method === 'post') {
      const { loid, options } = request.body;

      if (!loid) {
        return reply.status(400).send({ error: "LOID is required" });
      }

      console.log(`Creating story preview for LOID: ${loid} with options:`, options);

      const previewResult = await createStoryPreviewWithSetup(loid, options);

      console.log('Preview creation result:', previewResult);

      result = {
        success: true,
        data: previewResult,
        message: 'Story preview creation initiated'
      };
    } else if (endpoint.startsWith('content/') && method === 'get') {
      // Handle binary content requests like content/lowres/{loid}
      const pathParts = endpoint.split('/');
      if (pathParts.length >= 3) {
        const format = pathParts[1]; // e.g., 'lowres'
        const loid = pathParts[2]; // the LOID
        const maxSize = request.query.maxSize || 4;

        if (!loid) {
          return reply.status(400).send({ error: "LOID is required" });
        }

        console.log(`Fetching ${format} content for LOID: ${loid} with maxSize: ${maxSize}`);

        try {
          // Get the binary content using the new API method
          const binaryData = await methodeClient.getBinaryContent(loid, format, maxSize);

          // Set appropriate headers for binary content
          reply.header('Content-Type', 'image/png'); // Assuming PNG format, adjust as needed
          reply.header('Cache-Control', 'public, max-age=3600'); // Cache for 1 hour

          // Cleanup the client before sending response
          await methodeClient.cleanup();

          return reply.send(Buffer.from(binaryData));
        } catch (error) {
          console.error(`Binary content retrieval failed for ${format}/${loid}:`, error.message);
          return reply.status(error.response?.status || 500).send({
            error: 'Binary content retrieval failed',
            details: error.message
          });
        }
      } else {
        return reply.status(400).send({ error: "Invalid content endpoint format" });
      }
    } else if (endpoint === 'neon/metadata/update' && method === 'post') {
      const { familyRef, changes } = request.body || {};

      if (!familyRef) return reply.status(400).send({ error: "familyRef is required" });
      if (!Array.isArray(changes) || changes.length === 0) return reply.status(400).send({ error: "changes must be a non-empty array" });

      let updatedXml = await neon.getNodeMetadata(familyRef);
      for (const change of changes) {
        try { updatedXml = applyMetadataChanges(updatedXml, [change]); }
        catch (e) { console.warn(`metadata update skipped change ${JSON.stringify(change)}: ${e.message}`); }
      }
      const success = await neon.updateNodeMetadata(familyRef, updatedXml);
      if (!success) return reply.status(502).send({ error: "Failed to update node metadata" });

      result = { success: true, familyRef };
    } else {
      // Handle other endpoints as needed
      return reply.status(400).send({ error: "Unknown endpoint" });
    }

    // Cleanup the client
    await methodeClient.cleanup();

    return reply.send(result);
  } catch (error) {
    console.error('Méthode API proxy error:', error.response?.data || error.message);
    return reply.status(error.response?.status || 500).send({
      error: 'Méthode API error',
      details: error.response?.data || error.message
    });
  }
}

function articlePdfPanelHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  const objectId = request.query.objectId;

  // params is an object we'll pass to our handlebars template
  let params = {
    seo: seo,
    apiKey: auth.apikey,
    neonAppUrl: neonEnv.appUrl(),
    objectId: objectId || null
  };

  // The Handlebars code will be able to access the parameter values and build them into the page
  return reply.view("/src/panels/article-pdf-panel.hbs", params);
}

async function generateArticlePdfHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  const objectId = request.query.objectId;
  const demoMode = request.query.demo === 'true';

  if (!objectId && !demoMode) {
    return reply.status(400).send({ error: "objectId query parameter is required (or use demo=true)" });
  }

  try {
    let articleObject;

    if (demoMode) {
      // Demo mode: load from local example file
      console.log('Demo mode enabled - loading from local example file');
      const fs = require('fs');
      const path = require('path');
      const exampleFilePath = path.join(__dirname, '../../examples/out-methode.json');

      try {
        const fileContent = fs.readFileSync(exampleFilePath, 'utf8');
        articleObject = JSON.parse(fileContent);
        console.log('Demo article loaded from:', exampleFilePath);
      } catch (fileError) {
        console.error('Error loading demo file:', fileError.message);
        return reply.status(500).send({
          error: 'Failed to load demo file',
          details: fileError.message
        });
      }
    } else {
      // Normal mode: fetch from Neon API using v2
      console.log(`Generating PDF for object: ${objectId}`);

        // Fetch article data from Neon
      console.log(`Fetching article data for: ${objectId}`);
      articleObject = await neon.getNode(objectId);

      if (!articleObject) {
        return reply.status(404).send({ error: "Article not found" });
      }
    }

    // Parse article content
    console.log('Parsing article content...');
    const parsedArticle = parseNeonArticleContent(articleObject);

    console.log('Parsed article:', {
      title: parsedArticle.title,
      author: parsedArticle.author,
      siteName: parsedArticle.siteName,
      hasCoverImage: !!parsedArticle.coverImage,
      paragraphCount: parsedArticle.bodyParagraphs.length
    });

    // Generate PDF
    console.log('Generating PDF document...');
    const pdfDoc = await generateArticlePDF(parsedArticle);

    // Set response headers
    reply.type('application/pdf');
    const filename = demoMode ? 'demo-article-report.pdf' : `article-${objectId}-report.pdf`;
    reply.header('Content-Disposition', `inline; filename="${filename}"`);
    reply.header('Cache-Control', 'no-cache');

    // Stream PDF to response
    console.log('Streaming PDF to client...');

    // Pipe the PDF document to the response
    pdfDoc.pipe(reply.raw);

    // Finalize the PDF document (this triggers the 'end' event on the stream)
    pdfDoc.end();

    return reply;

  } catch (error) {
    console.error('Error generating PDF:', error);

    return reply.status(500).send({
      error: 'PDF generation failed',
      details: error.message
    });
  }
}

function ga4AnalyticsPanelHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  // params is an object we'll pass to our handlebars template
  let params = {
    seo: seo,
    apiKey: auth.apikey
  };

  // The Handlebars code will be able to access the parameter values and build them into the page
  return reply.view("/src/panels/ga4-analytics-panel.hbs", params);
}

function smartOctoPanelHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  // Check if maintenance page should be shown
  if (shouldShowMaintenance(request, auth, 'smartocto')) {
    return reply.view("/src/panels/maintenance-panel.hbs", {
      seo: seo,
      panelName: "SmartOcto",
      isDemoMode: request.query.demo === 'maintenance'
    });
  }

  // params is an object we'll pass to our handlebars template
  let params = {
    seo: seo,
    apiKey: auth.apikey
  };

  // The Handlebars code will be able to access the parameter values and build them into the page
  return reply.view("/src/panels/smartocto-panel.hbs", params);
}

/**
 * Social Media Panel Handler
 * Displays social media publishing interface
 */
function socialMediaPanelHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  // Check if maintenance page should be shown
  if (shouldShowMaintenance(request, auth, 'social-media')) {
    return reply.view("/src/panels/maintenance-panel.hbs", {
      seo: seo,
      panelName: "Social Media",
      isDemoMode: request.query.demo === 'maintenance'
    });
  }

  let params = {
    seo: seo,
    apiKey: auth.apikey,
    neonAppUrl: neonEnv.appUrl() || 'http://localhost:3000'
  };

  return reply.view("/src/panels/social-media-panel.hbs", params);
}

/**
 * Social Media API Proxy Handler
 * Handles API calls for AI generation and metrics
 */
async function socialMediaApiProxyHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  try {
    const endpoint = request.url.replace('/panels/social-media/api/', '');

    // Generate post with AI
    if (endpoint === 'generate-post' && request.method === 'POST') {
      const { generatePostContent, buildArticleUrl, extractArticleData } = require('../helpers/social-media-helper');
      const { platform, neonContext } = request.body;

      if (!platform || !neonContext) {
        return reply.status(400).send({ error: 'Missing platform or neonContext' });
      }

      const articleData = extractArticleData(neonContext);
      const articleUrl = buildArticleUrl(neonContext) || 'https://example.com/article';

      const result = await generatePostContent(platform, articleData, articleUrl);

      return reply.send(result);
    }

    // Get Bluesky metrics
    if (endpoint.startsWith('bluesky/metrics/') && request.method === 'GET') {
      const { getPostMetrics } = require('../connectors/bluesky-connector');
      const postId = decodeURIComponent(endpoint.replace('bluesky/metrics/', ''));

      const result = await getPostMetrics(postId);

      return reply.send(result);
    }

    return reply.status(404).send({ error: 'Endpoint not found' });

  } catch (error) {
    console.error('[Social Media API] Error:', error);
    return reply.status(500).send({
      error: 'API request failed',
      details: error.message
    });
  }
}

function externalSourcesPanelV2Handler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) return reply.status(401).send({ error: 'Unauthorized' });

  return reply.view('/src/panels/external-sources-panel-v2.hbs', {
    seo: seo,
    apiKey: auth.apikey,
    neonAppUrl: neonEnv.appUrl(),
    pexelsApiKey: neonEnv.serviceConfig('pexels').apiKey,
    youtubeApiKey: neonEnv.serviceConfig('youtube').apiKey,
    dailymotionApiKey: neonEnv.serviceConfig('dailymotion').apiKey,
    dailymotionApiSecret: neonEnv.serviceConfig('dailymotion').apiSecret,
    integrationsApiKey: auth.apikey
  });
}

function familyAuditPanelV2Handler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) return reply.status(401).send({ error: 'Unauthorized' });

  return reply.view('/src/panels/family-audit-panel-v2.hbs', {
    seo: seo,
    apiKey: auth.apikey,
    neonAppUrl: neonEnv.appUrl()
  });
}

async function familyAuditApiProxyHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) return reply.status(401).send({ error: 'Unauthorized' });

  const { familyRef, date } = request.query;
  if (!familyRef) return reply.status(400).send({ error: 'familyRef is required' });

  try {
    const result = await neon.getMetricsData('metrics/family_audit', {
      familyRef,
      date: date || 'now'
    });
    console.log('[Family Audit API] << OUT: fetched audit events for', familyRef);
    return reply.send(result);
  } catch (error) {
    console.error('[Family Audit API] Error:', error.message);
    return reply.status(error.response?.status || 500).send({
      error: 'Failed to fetch audit events',
      details: error.response?.data || error.message
    });
  }
}

function socialPublisherPanelHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: 'Unauthorized' });
  }
  return reply.view('/src/panels/social-publisher-panel.hbs', {
    seo: seo,
    apiKey: auth.apikey,
    neonAppUrl: neonEnv.appUrl() || 'http://localhost:3000'
  });
}

async function socialPublisherApiProxyHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: 'Unauthorized' });
  }

  try {
    const registry = require('../connectors/connector-registry');
    const endpoint = request.url.replace('/panels/social-publisher/api/', '');

    // POST /generate-post — delegates to existing AI helper
    if (endpoint === 'generate-post' && request.method === 'POST') {
      const { generatePostContent, buildArticleUrl, extractArticleData } = require('../helpers/social-media-helper');
      const { platform, neonContext } = request.body;
      if (!platform || !neonContext) {
        return reply.status(400).send({ error: 'Missing platform or neonContext' });
      }
      const articleData = extractArticleData(neonContext);
      const articleUrl = buildArticleUrl(neonContext) || 'https://example.com/article';
      const result = await generatePostContent(platform, articleData, articleUrl);
      return reply.send(result);
    }

    // GET /{platform}/status
    const statusMatch = endpoint.match(/^([^/]+)\/status$/);
    if (statusMatch && request.method === 'GET') {
      const connector = registry.getConnector(statusMatch[1]);
      return reply.send(connector.getStatus());
    }

    // POST /{platform}/publish
    const publishMatch = endpoint.match(/^([^/]+)\/publish$/);
    if (publishMatch && request.method === 'POST') {
      const connector = registry.getConnector(publishMatch[1]);
      const { text, options } = request.body;
      if (!text) return reply.status(400).send({ error: 'Missing text' });
      const result = await connector.publish(text, options || {});
      return reply.send(result);
    }

    // GET /{platform}/metrics/{postId}
    const metricsMatch = endpoint.match(/^([^/]+)\/metrics\/(.+)$/);
    if (metricsMatch && request.method === 'GET') {
      const connector = registry.getConnector(metricsMatch[1]);
      const postId = decodeURIComponent(metricsMatch[2]);
      const result = await connector.getMetrics(postId);
      return reply.send(result);
    }

    return reply.status(404).send({ error: 'Endpoint not found' });

  } catch (error) {
    console.error('[Social Publisher API] Error:', error);
    return reply.status(500).send({ error: 'API request failed', details: error.message });
  }
}

function podcastPanelHandler(request, reply) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) {
    return reply.status(401).send({ error: "Unauthorized" });
  }

  let params = {
    seo: seo,
    apiKey: auth.apikey,
    neonAppUrl: neonEnv.appUrl(),
    objectId: request.query.objectId || null
  };
  return reply.view("/src/panels/podcast-panel.hbs", params);
}

module.exports = {
  trelloPanelHandler,
  trelloApiProxyHandler,
  externalSourcesPanelHandler,
  externalSourcesPanelV2Handler,
  pexelsApiProxyHandler,
  youtubeApiProxyHandler,
  dailymotionApiProxyHandler,
  uploadAssetHandler,
  methodePanelHandler,
  methodeApiProxyHandler,
  quickchartPanelHandler,
  articlePdfPanelHandler,
  podcastPanelHandler,
  transistorApiProxyHandler,
  applePodcastsSearchHandler,
  blueskySearchHandler,
  generateArticlePdfHandler,
  ga4AnalyticsPanelHandler,
  smartOctoPanelHandler,
  socialMediaPanelHandler,
  socialMediaApiProxyHandler,
  familyAuditPanelV2Handler,
  familyAuditApiProxyHandler,
  socialPublisherPanelHandler,
  socialPublisherApiProxyHandler
};