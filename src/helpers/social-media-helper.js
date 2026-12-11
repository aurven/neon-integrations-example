const OpenAI = require('openai');
const Anthropic = require('@anthropic-ai/sdk');
const { parseRichText } = require('../connectors/bluesky-connector');
const { serviceConfig } = require('./neon-env');

/**
 * Social Media Helper
 * Handles AI content generation and platform-specific formatting
 *
 * Uses Claude (Anthropic) as primary AI provider with OpenAI as fallback
 */

// Platform configurations
const PLATFORM_CONFIGS = {
  facebook: {
    maxLength: 63206,
    tone: 'friendly and engaging',
    emojiLevel: 'moderate',
    hashtagStyle: 'minimal',
    urlPlacement: 'end'
  },
  twitter: {
    maxLength: 280,
    tone: 'concise and impactful',
    emojiLevel: 'light',
    hashtagStyle: 'strategic',
    urlPlacement: 'end'
  },
  instagram: {
    maxLength: 2200,
    tone: 'visual and inspirational',
    emojiLevel: 'high',
    hashtagStyle: 'extensive',
    urlPlacement: 'bio-or-story' // Instagram doesn't support clickable links in captions
  },
  threads: {
    maxLength: 500,
    tone: 'conversational and authentic',
    emojiLevel: 'moderate',
    hashtagStyle: 'natural',
    urlPlacement: 'end'
  },
  linkedin: {
    maxLength: 3000,
    tone: 'professional and insightful',
    emojiLevel: 'low',
    hashtagStyle: '3-5 relevant hashtags',
    urlPlacement: 'end'
  },
  tiktok: {
    maxLength: 2200,
    tone: 'punchy and conversational, a caption for a vertical video',
    emojiLevel: 'moderate',
    hashtagStyle: '3-5 trending hashtags',
    urlPlacement: 'none'
  },
  youtubeshorts: {
    maxLength: 5000,
    tone: 'curious and informative, a description for a vertical video',
    emojiLevel: 'light',
    hashtagStyle: '2-3 hashtags',
    urlPlacement: 'none'
  },
  reels: {
    maxLength: 2200,
    tone: 'engaging and visual, a caption for a vertical video',
    emojiLevel: 'moderate',
    hashtagStyle: '3-5 relevant hashtags',
    urlPlacement: 'none'
  },
  vimeo: {
    maxLength: 5000,
    tone: 'polished and professional, a description for a vertical video',
    emojiLevel: 'none',
    hashtagStyle: 'minimal',
    urlPlacement: 'none'
  },
  bluesky: {
    maxLength: 300,
    tone: 'informative and community-focused',
    emojiLevel: 'light',
    hashtagStyle: 'minimal',
    urlPlacement: 'integrated'
  }
};

/**
 * Initialize Anthropic (Claude) client
 * @returns {Anthropic|null} Anthropic client instance or null if not configured
 */
function getAnthropicClient() {
  const apiKey = serviceConfig('anthropic').apiKey;

  if (!apiKey) {
    console.log('[Social Media Helper] Anthropic API key not configured. Will use OpenAI fallback.');
    return null;
  }

  return new Anthropic({ apiKey });
}

/**
 * Initialize OpenAI client
 * @returns {OpenAI|null} OpenAI client instance or null if not configured
 */
function getOpenAIClient() {
  const apiKey = serviceConfig('openai').apiKey;

  if (!apiKey) {
    console.log('[Social Media Helper] OpenAI API key not configured.');
    return null;
  }

  return new OpenAI({ apiKey });
}

/**
 * Build the AI prompt for social media content generation
 * @param {string} platform - Target platform
 * @param {Object} articleData - Article data
 * @param {string} articleUrl - Article URL
 * @returns {string} Formatted prompt
 */
function buildPrompt(platform, articleData, articleUrl, options = {}) {
  const config = PLATFORM_CONFIGS[platform];
  const title = articleData.title || articleData.name || 'Untitled Article';
  const abstract = articleData.abstract || articleData.description || '';
  const body = articleData.body || articleData.content || '';

  // Truncate body for context (first 1000 chars)
  const bodyPreview = body.length > 1000 ? body.substring(0, 1000) + '...' : body;
  // options.maxChars: room left for text + hashtags after the appended link (Social Suite); else the network limit.
  const limit = options.maxChars || config.maxLength;
  const lengthRule = options.maxChars
    ? `Text plus hashtags: at most ${limit} characters in total (hard limit; the article link is added after it and is not counted here). Aim for about ${options.targetChars || Math.floor(limit * 0.85)} characters.`
    : `Maximum Length: ${limit} characters`;

  return `You are a professional social media manager creating a post for ${platform}.

Article Information:
- Title: ${title}
- Abstract: ${abstract}
- Content Preview: ${bodyPreview}${articleUrl ? `\n- Article URL: ${articleUrl}` : ''}

Platform Guidelines:
- ${lengthRule}
- Tone: ${config.tone}
- Emoji Usage: ${config.emojiLevel}
- Hashtag Style: ${config.hashtagStyle}
- URL Placement: ${config.urlPlacement}

Task: Create an engaging social media post that:
1. Captures the essence of the article
2. Matches the ${platform} platform style and tone
3. Includes relevant hashtags (3-5 for most platforms, more for Instagram)
4. ${articleUrl ? 'Do not include the URL; it is appended automatically.' : 'No article URL is available: do not include any link, URL or placeholder.'} Do not put hashtags in the text; return them only in the hashtags array.
5. Stays within the character limit
6. Uses appropriate emojis based on the emoji level
7. Is engaging and encourages clicks

${platform === 'instagram' ? 'Note: For Instagram, links in captions are not clickable.' : ''}

Please respond with a JSON object in this exact format:
{
  "text": "The complete post text including emojis, without hashtags and without any URL",
  "hashtags": ["hashtag1", "hashtag2", "hashtag3"],
  "characterCount": 250
}

Important: Make sure the total character count (text + hashtags) is at most ${limit} characters. Count carefully; shorter is better than over.${options.voiceInstructions ? `\n\nVoice and style:\n${options.voiceInstructions}` : ''}${options.instruction ? `\n\nAdditional instruction from the editor:\n${options.instruction}` : ''}`;
}

/**
 * Generate content using Claude (Anthropic)
 * @param {string} platform - Target platform
 * @param {Object} articleData - Article data
 * @param {string} articleUrl - Article URL
 * @param {Object} options - Generation options
 * @returns {Promise<string>} Generated JSON content
 */
async function generateWithClaude(platform, articleData, articleUrl, options = {}) {
  const anthropic = getAnthropicClient();

  if (!anthropic) {
    throw new Error('Anthropic client not available');
  }

  const prompt = buildPrompt(platform, articleData, articleUrl, options);

  console.log(`[Social Media Helper] Using Claude (Anthropic) for ${platform}`);

  const response = await anthropic.messages.create({
    model: options.claudeModel || 'claude-sonnet-5-5',
    max_tokens: options.maxTokens || 1024,
    temperature: options.temperature || 0.7,
    system: 'You are an expert social media content creator. Always respond with valid JSON only, no additional text or markdown formatting.',
    messages: [
      {
        role: 'user',
        content: prompt
      }
    ]
  });

  // Extract text from Claude response
  const textContent = response.content.find(block => block.type === 'text');
  if (!textContent) {
    throw new Error('No text content in Claude response');
  }

  return textContent.text.trim();
}

/**
 * Generate content using OpenAI
 * @param {string} platform - Target platform
 * @param {Object} articleData - Article data
 * @param {string} articleUrl - Article URL
 * @param {Object} options - Generation options
 * @returns {Promise<string>} Generated JSON content
 */
async function generateWithOpenAI(platform, articleData, articleUrl, options = {}) {
  const openai = getOpenAIClient();

  if (!openai) {
    throw new Error('OpenAI client not available');
  }

  const prompt = buildPrompt(platform, articleData, articleUrl, options);

  console.log(`[Social Media Helper] Using OpenAI for ${platform}`);

  const response = await openai.chat.completions.create({
    model: options.openaiModel || 'gpt-4o-mini',
    messages: [
      {
        role: 'system',
        content: 'You are an expert social media content creator. Always respond with valid JSON only, no additional text or markdown formatting.'
      },
      {
        role: 'user',
        content: prompt
      }
    ],
    temperature: options.temperature || 0.7,
    max_tokens: options.maxTokens || 500
  });

  return response.choices[0].message.content.trim();
}

/**
 * Run the Claude call; on any error fall back to the OpenAI call.
 * @returns {Promise<{text: string, provider: 'claude'|'openai'}>}
 */
async function withProviderFallback(claudeCall, openaiCall) {
  try {
    return { text: await claudeCall(), provider: 'claude' };
  } catch (claudeError) {
    console.warn(`[Social Media Helper] Claude generation failed: ${claudeError.message}`);
    console.log('[Social Media Helper] Falling back to OpenAI...');
    try {
      return { text: await openaiCall(), provider: 'openai' };
    } catch (openaiError) {
      console.error(`[Social Media Helper] OpenAI generation also failed: ${openaiError.message}`);
      throw new Error(`Both AI providers failed. Claude: ${claudeError.message}, OpenAI: ${openaiError.message}`);
    }
  }
}

const JSON_SYSTEM = 'You respond with valid JSON only, no additional text or markdown formatting.';

/**
 * Generate a JSON object from a free-form prompt (Claude with OpenAI fallback).
 * Throws when the reply is not parseable JSON.
 * @param {string} prompt
 * @param {{system?: string, maxTokens?: number}} [opts]
 * @returns {Promise<Object>}
 */
async function generateJson(prompt, { system = JSON_SYSTEM, maxTokens = 1024 } = {}) {
  const { text } = await withProviderFallback(async () => {
    const anthropic = getAnthropicClient();
    if (!anthropic) throw new Error('Anthropic client not available');
    const response = await anthropic.messages.create({
      model: 'claude-sonnet-5-5',
      max_tokens: maxTokens,
      temperature: 0.7,
      system,
      messages: [{ role: 'user', content: prompt }]
    });
    const block = response.content.find((b) => b.type === 'text');
    if (!block) throw new Error('No text content in Claude response');
    return block.text.trim();
  }, async () => {
    const openai = getOpenAIClient();
    if (!openai) throw new Error('OpenAI client not available');
    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
      temperature: 0.7,
      max_tokens: maxTokens
    });
    return response.choices[0].message.content.trim();
  });
  const match = text.match(/```json\s*([\s\S]*?)\s*```/) || text.match(/```\s*([\s\S]*?)\s*```/);
  try {
    return JSON.parse(match ? match[1] : text);
  } catch (e) {
    throw new Error('AI response was not valid JSON');
  }
}

/**
 * Generate social media post content using AI (Claude with OpenAI fallback)
 * @param {string} platform - Target platform (facebook, twitter, instagram, threads, bluesky)
 * @param {Object} articleData - Article data from Neon context
 * @param {string} articleUrl - URL to include in the post
 * @param {Object} options - Additional generation options
 * @returns {Promise<Object>} Generated content with text and hashtags
 */
async function generatePostContent(platform, articleData, articleUrl, options = {}) {
  try {
    const config = PLATFORM_CONFIGS[platform];

    if (!config) {
      throw new Error(`Unsupported platform: ${platform}`);
    }

    console.log(`[Social Media Helper] Generating content for ${platform}`);

    let generatedContent;
    let usedProvider;

    // Try Claude first, then fall back to OpenAI
    ({ text: generatedContent, provider: usedProvider } = await withProviderFallback(
      () => generateWithClaude(platform, articleData, articleUrl, options),
      () => generateWithOpenAI(platform, articleData, articleUrl, options)
    ));

    console.log(`[Social Media Helper] Successfully generated content using ${usedProvider}`);

    // Parse JSON response
    let parsedContent;
    try {
      // Remove markdown code blocks if present
      const jsonMatch = generatedContent.match(/```json\s*([\s\S]*?)\s*```/) ||
                        generatedContent.match(/```\s*([\s\S]*?)\s*```/);
      const jsonString = jsonMatch ? jsonMatch[1] : generatedContent;
      parsedContent = JSON.parse(jsonString);
    } catch (parseError) {
      console.error('[Social Media Helper] Failed to parse AI response as JSON:', generatedContent);
      throw new Error('AI response was not valid JSON');
    }

    // Validate and format response
    const result = {
      text: parsedContent.text || '',
      hashtags: Array.isArray(parsedContent.hashtags) ? parsedContent.hashtags : [],
      characterCount: parsedContent.characterCount || parsedContent.text.length,
      platform: platform,
      generatedAt: new Date().toISOString(),
      aiProvider: usedProvider // Track which AI was used
    };

    // For Bluesky, parse rich text facets
    if (platform === 'bluesky') {
      const richText = parseRichText(result.text);
      result.facets = richText.facets;
    }

    console.log(`[Social Media Helper] Generated content for ${platform}:`, {
      textLength: result.text.length,
      hashtagCount: result.hashtags.length,
      provider: usedProvider
    });

    return result;
  } catch (error) {
    console.error('[Social Media Helper] Content generation failed:', error);
    throw new Error(`Failed to generate content: ${error.message}`);
  }
}

/**
 * Build article URL from Neon context
 * @param {Object} neonContext - Neon context with channel and article info
 * @returns {string} Article URL
 */
function buildArticleUrl(neonContext) {
  try {
    // Try to extract URL from channel configuration
    const channel = neonContext.channel;
    const originalNode = neonContext.originalNode;

    if (!channel || !originalNode) {
      throw new Error('Missing channel or article data in context');
    }

    // Get frontoffice URL from channel
    const frontofficeUrl = channel.frontofficeUrls?.[0] || channel.frontofficeUrl;

    if (!frontofficeUrl) {
      console.warn('[Social Media Helper] No frontoffice URL found in channel config');
      return null;
    }

    // Build article path
    // Assuming article slug or ID is in originalNode
    const articleSlug = originalNode.slug || originalNode.name || originalNode.uuid;

    // Construct full URL
    const fullUrl = `${frontofficeUrl}/${articleSlug}`;

    console.log(`[Social Media Helper] Built article URL: ${fullUrl}`);

    return fullUrl;
  } catch (error) {
    console.error('[Social Media Helper] Failed to build article URL:', error);
    return null;
  }
}

/**
 * Validate social media content against platform rules
 * @param {string} platform - Platform name
 * @param {string} text - Post text
 * @param {Array<string>} hashtags - Hashtags
 * @returns {Object} Validation result
 */
function validateContent(platform, text, hashtags = []) {
  const config = PLATFORM_CONFIGS[platform];

  if (!config) {
    return {
      valid: false,
      errors: [`Unsupported platform: ${platform}`]
    };
  }

  const errors = [];
  const warnings = [];

  // Combine text and hashtags for total length
  const hashtagString = hashtags.map(h => `#${h}`).join(' ');
  const totalText = `${text} ${hashtagString}`.trim();
  const totalLength = totalText.length;

  // Check character limit
  if (totalLength > config.maxLength) {
    errors.push(`Content exceeds ${config.maxLength} character limit (current: ${totalLength})`);
  }

  // Platform-specific validations
  if (platform === 'instagram') {
    // Instagram requires images
    warnings.push('Instagram posts require at least one image');

    // Recommend more hashtags for Instagram
    if (hashtags.length < 5) {
      warnings.push('Instagram performs better with 5-30 hashtags');
    }
  }

  if (platform === 'twitter') {
    // Twitter has strict character limit
    if (totalLength > 280) {
      errors.push(`Twitter limit is 280 characters (current: ${totalLength})`);
    }
  }

  // Check for URL presence
  const hasUrl = /https?:\/\/[^\s]+/.test(text);
  if (!hasUrl && platform !== 'instagram') {
    warnings.push('No URL found in post text');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats: {
      totalLength,
      textLength: text.length,
      hashtagCount: hashtags.length,
      characterLimit: config.maxLength,
      remainingChars: config.maxLength - totalLength
    }
  };
}

/**
 * Format hashtags for a specific platform
 * @param {Array<string>} hashtags - Raw hashtag strings
 * @param {string} platform - Target platform
 * @returns {string} Formatted hashtag string
 */
function formatHashtags(hashtags, platform) {
  if (!hashtags || hashtags.length === 0) {
    return '';
  }

  // Remove # if already present and clean up
  const cleanHashtags = hashtags.map(tag => {
    const cleaned = tag.replace(/^#/, '').replace(/[^\w]/g, '');
    return `#${cleaned}`;
  });

  // Platform-specific formatting
  switch (platform) {
    case 'instagram':
      // Instagram: all hashtags at the end, separated by spaces
      return '\n\n' + cleanHashtags.join(' ');

    case 'twitter':
    case 'bluesky':
      // Twitter/Bluesky: concise, at the end or inline
      return ' ' + cleanHashtags.slice(0, 3).join(' ');

    case 'facebook':
    case 'threads':
      // Facebook/Threads: moderate, at the end
      return '\n' + cleanHashtags.slice(0, 5).join(' ');

    default:
      return ' ' + cleanHashtags.join(' ');
  }
}

/**
 * Extract article data from Neon context for AI generation
 * @param {Object} neonContext - Neon context object
 * @returns {Object} Extracted article data
 */
function extractArticleData(neonContext) {
  const node = neonContext.originalNode;

  if (!node) {
    throw new Error('No article data found in Neon context');
  }

  return {
    title: node.title || node.name || 'Untitled',
    abstract: node.abstract || node.description || '',
    body: node.body || node.content || '',
    author: node.author || null,
    tags: node.tags || [],
    category: node.category || null,
    publishDate: node.publishDate || node.createdAt || null
  };
}

module.exports = {
  generatePostContent,
  generateJson,
  buildArticleUrl,
  validateContent,
  formatHashtags,
  extractArticleData,
  buildPrompt,
  PLATFORM_CONFIGS
};
