const { jsonToXml } = require('./helpers/json-to-xml.js');
//const {XMLParser, XMLBuilder, XMLValidator} = require('fast-xml-parser');
const utils = require('./helpers/utils.js');
const cheerio = require('cheerio');
const dayjs = require('dayjs');
const images = require('./images-importer.js');
const { buildPrintFieldOperators, buildUpdateField, setOp, attributePath } = require('./helpers/methode-metadata-utils.js');
const { findElementByNodeType, extractTextFromElements } = require('./helpers/neon-content-parser.js');
const { serviceConfig } = require('./helpers/neon-env');

const TEMPLATE = '/SysConfig/Product/Shared/Templates/Default/story.xml';
const CHANNEL = '';
const WORKFOLDER = '/Product/World';

// Channel exclusion rules for tags
// Format: { tagName: '!ChannelName' } to exclude a tag from a specific channel
// Example: { table: '!Tabloid', figure: '!Web' }
const DEFAULT_CHANNEL_RULES = {
  table: '!Tabloid'
};

// Neon attributes dropped when serialising the story to Méthode XML.
// Element ids are kept so Méthode stores the Neon ids instead of generating new ones.
const NEON_EXCLUDED_ATTRIBUTES = [
  "enabledcropslist",
  "emxed-trx-anchor",
  "emxed-trx-captiongroup",
  "emxed-trx-captionsequence",
  "emxed-trx-captiontitle",
  "emxed-trx-captiontype",
  "emxed-trx-component",
  "emxed-trx-iscaption",
  "emxed-trx-anchor-element",
];

// Méthode web-image-group: fixed group attributes and the three Méthode web crops.
// Neon crops (Wide/Square/Portrait/Ultrawide) carry no usable crop data for Méthode,
// so each Méthode crop only borrows the id of a Neon crop and Méthode applies its default framing.
const WEB_IMAGE_GROUP_ATTRIBUTES = {
  class: 'default',
  group: 'media',
  picturedesklite: 'true',
  enabledcropslist: 'Landscape,Square,Rectangle',
};
const METHODE_WEB_CROPS = [
  { softCrop: 'Landscape', className: 'landscape', idFrom: 'wide' },
  { softCrop: 'Square', className: 'square', idFrom: 'square' },
  { softCrop: 'Rectangle', className: 'rect', idFrom: 'portrait' },
];
// Neon image attributes that describe the Neon crop/resource and must not reach Méthode
const NEON_CROP_ATTRIBUTES = ['src', 'id', 'class', 'softCrop', 'softcropenabled', 'tmx', 'xtransform', 'targetid'];

const getChannelRules = (customRules = {}) => {
  return { ...DEFAULT_CHANNEL_RULES, ...customRules };
};

// Resolve print-related fields from Neon node attributes, falling back to defaults.
function resolvePrintFields(attributes = {}) {
  const workFolder = attributes?.printSection || WORKFOLDER;
  const issueDate = attributes?.printIssueDate
    ? dayjs(attributes.printIssueDate).format('YYYYMMDD')
    : dayjs().add(1, 'day').format('YYYYMMDD');
  const printDiffusion = attributes?.printDiffusion;
  return { workFolder, issueDate, printDiffusion };
}

// Process webhook data
const processWebhookData = async (model) => {
  const generateInfoFromModel = (model) => {
    return {
      id: model.id,
      title: model.title,
      type: model.sys.type,
      pubInfo: model.pubInfo,
      attributes: model.attributes,
    };
  };

  const generateContentFromModel = async (model) => {
    const neonXmlContent = await jsonToXml({
      json: model.files,
      excludeAttributes: NEON_EXCLUDED_ATTRIBUTES,
      excludeTags: [
        "style",
        "teaser",
        "oembedblock",
        "video-component",
        "info-block"
      ],
      channelRules: getChannelRules(),
    });
    
    const $doc = cheerio.load(neonXmlContent, { xml: true }, false);

    const summaryText = extractSummaryFromModel(model) || '<?EM-dummyText Subhead ?>';
    $doc('grouphead').append(`<subhead><p><![CDATA[${summaryText}]]></p></subhead>`);

    const xmlDeclarations = `<?xml version="1.0" encoding="UTF-8"?>
        <!DOCTYPE doc SYSTEM "/SysConfig/Rules/EidosMedia.dtd">
        <?EM-dtdExt /SysConfig/Rules/EidosMedia.dtx?>
        <?EM-templateName /SysConfig/Product/Shared/Templates/Default/story.xml?>
        <?xml-stylesheet type="text/css" href="/SysConfig/Rules/main.css"?>`.trim();
    
    const methodeContent = `${xmlDeclarations}
        ${neonXmlContent}`.trim();

    console.log(methodeContent);
    return { 
      content: methodeContent,
      xmlDeclarations,
      $doc
    };
  };

  const info = generateInfoFromModel(model);
  const name = `neon_${info.id}.xml`;
  const { content, xmlDeclarations, $doc } = await generateContentFromModel(model);

  return { info, name, content, xmlDeclarations, $doc };
};

function extractSummaryFromModel(model) {
  if (model.summary?.trim()) return model.summary.trim();
  const storyEl = model?.files?.content?.data?.elements?.find(el => el.nodeType === 'story');
  const summaryEl = findElementByNodeType(storyEl?.elements || [], 'summary');
  return summaryEl ? extractTextFromElements(summaryEl.elements) : null;
}

function resolveMethodeFileref(neonSrc, imageReferences) {
  if (!neonSrc || !imageReferences) return null;
  const matched = Object.entries(imageReferences).find(([targetId]) => neonSrc.includes(targetId));
  return matched ? matched[1].fileref : null;
}

function injectFilerefIntoImage($doc, img, imageReferences) {
  const $img = $doc(img);
  const fileref = resolveMethodeFileref($img.attr('src'), imageReferences);
  if (fileref) $img.attr('fileref', fileref);
  $img.removeAttr('src');
}

function restructureCaptionGroup($doc, captionEl, captionTag) {
  const $captionGroup = $doc(captionEl);
  const captionText = $captionGroup.find('caption').text() || '<?EM-dummyText Caption ?>';
  const creditText  = $captionGroup.find('credit').text()  || '<?EM-dummyText Credit ?>';
  const id = $captionGroup.attr('id');
  const idAttr = id ? ` id="${id}"` : '';
  $captionGroup.replaceWith(
    `<${captionTag}${idAttr}><p><caption>${captionText}</caption><credit>${creditText}</credit></p></${captionTag}>`
  );
}

// Replace the Neon crop <image>s of a web-image-group with the three Méthode web-image crops.
function replaceNeonCropsWithMethodeCrops($doc, $group, imageReferences) {
  const sources = $group.find('image').toArray();
  if (sources.length === 0) return;

  const byNeonCrop = new Map(sources.map((img) => [String(img.attribs.softCrop || '').toLowerCase(), img]));
  const fileref = sources.map((img) => resolveMethodeFileref(img.attribs.src, imageReferences)).find(Boolean);
  const usedIds = new Set();

  for (const crop of METHODE_WEB_CROPS) {
    const source = byNeonCrop.get(crop.idFrom) || sources[0];
    const kept = Object.fromEntries(
      Object.entries(source.attribs).filter(([name]) => !NEON_CROP_ATTRIBUTES.includes(name))
    );
    let id = byNeonCrop.get(crop.idFrom)?.attribs.id;
    if (!id || usedIds.has(id)) id = utils.generateAutoId();
    usedIds.add(id);

    const attrs = { ...kept, id, class: crop.className, softCrop: crop.softCrop };
    if (fileref) attrs.fileref = fileref;
    $doc(sources[0]).before($doc('<web-image/>').attr(attrs));
  }

  sources.forEach((img) => $doc(img).remove());
}

function transformWebImageGroups($doc, imageReferences) {
  // web-image-group: Méthode group attributes; Neon crops → Landscape/Square/Rectangle web-images; caption restructured
  $doc('web-image-group').each((_, group) => {
    const $group = $doc(group);
    $group.attr(WEB_IMAGE_GROUP_ATTRIBUTES);
    replaceNeonCropsWithMethodeCrops($doc, $group, imageReferences);
    $group.find('web-image-caption').each((_, cap) => restructureCaptionGroup($doc, cap, 'web-image-caption'));
  });

  // inline-media-group: same treatment, but caption tag is image-caption → web-image-caption
  $doc('inline-media-group').each((_, group) => {
    const $group = $doc(group);
    $group.find('image').each((_, img) => injectFilerefIntoImage($doc, img, imageReferences));
    $group.find('image-caption').each((_, cap) => restructureCaptionGroup($doc, cap, 'web-image-caption'));
  });
}

function addPrintImageGroup($doc, methodeImage) {
  const captionText = methodeImage.caption || '<?EM-dummyText Caption ?>';
  const creditText  = methodeImage.credit  || '<?EM-dummyText Credit ?>';

  const groupElement = `
      <print-image-group class="default" group="media"
          id="${utils.generateAutoId()}">
          <print-image
            id="${utils.generateAutoId()}"
            fileref="${methodeImage.fileref}"
            softCrop="Tabloid"
            tmx="${methodeImage.width} ${methodeImage.height} ${methodeImage.width} ${methodeImage.height}"
            xtransform="translate(0 0) scale(1 1)"
          />
          <print-image-caption id="${utils.generateAutoId()}">
              <p><caption><![CDATA[${captionText}]]></caption><ld pattern=" " /><credit><![CDATA[${creditText}]]></credit></p>
          </print-image-caption>
      </print-image-group>
  `;

  $doc('story').prepend(groupElement);
}

// Check if a Méthode story is linked to a print page, and ensure it has a Tabloid
// channel copy if so. Returns whether the story is linked to a page.
async function ensureTabloidChannelCopy(methodeClient, storyId) {
  console.log(`[${storyId}] Checking print page link...`);

  let linkedObjects = null;
  try {
    linkedObjects = await methodeClient.getObjectLinked(storyId, 'EOM::PrintPageLinked');
  } catch (err) {
    console.warn(`[${storyId}] Could not check PrintPageLinked: ${err.message}`);
    return false;
  }

  const isLinkedToPage = linkedObjects?.roles?.length > 0;
  if (!isLinkedToPage) {
    console.log(`[${storyId}] Not linked to a print page.`);
    return false;
  }

  console.log(`[${storyId}] Linked to a print page — checking for Tabloid channel copy...`);
  const hasTabloidCopy = linkedObjects.roles.some(
    role => role.bundleChildChannel === 'Tabloid' || role.channel === 'Tabloid'
  );

  return true; // Return true to indicate the story is linked to a page, regardless of Tabloid copy existence

  // If you want to create a Tabloid channel copy if it doesn't exist, uncomment the following lines:
  // if (hasTabloidCopy) {
  //   console.log(`[${storyId}] Tabloid channel copy already exists.`);
  // } else {
  //   console.log(`[${storyId}] No Tabloid channel copy found — creating one...`);
  //   await methodeClient.createChannelCopy(storyId, 'Tabloid', 'none');
  // }

  // return true;
}

// Resolve the Méthode story to write to: reuse the one from a prior methodeHook
// writeback if it still exists, otherwise create a new story.
// Always returns isLinkedToPage so the caller's notification logic is consistent
// for both existing and newly created stories.
async function resolveMethodeStory(methodeClient, { info, name, issueDate, workFolder }) {
  const existingStoryId = info.pubInfo?.webhookData?.methodeHook?.storyId;

  if (existingStoryId) {
    console.log(`[${existingStoryId}] methodeHook found — checking story exists in Méthode...`);

    let existingStory = null;
    try {
      existingStory = await methodeClient.getObject(existingStoryId);
    } catch (err) {
      console.warn(`[${existingStoryId}] Could not fetch from Méthode: ${err.message}. Will create a new story instead.`);
    }

    if (existingStory) {
      console.log(`[${existingStoryId}] Story exists — will update.`);
      const isLinkedToPage = await ensureTabloidChannelCopy(methodeClient, existingStoryId);
      return { loid: existingStoryId, isLinkedToPage, isNewStory: false };
    }

    console.log(`[${existingStoryId}] Story not found in Méthode — creating a new story.`);
  }

  const loid = await methodeClient.createStory({
    name,
    issueDate,
    template: TEMPLATE,
    channel: CHANNEL,
    workFolder,
    attributes: null
  });
  console.log(`[${loid}] New story created in Méthode.`);

  return { loid, isLinkedToPage: false, isNewStory: true };
}

async function processNeonStoryV2 (model) {
  const { MethodeClient } = require('./helpers/methode-bo-api.js');
  const methodeClient = new MethodeClient();

  try {
    const { info, name, xmlDeclarations, $doc } = await processWebhookData(model);

    const { workFolder, issueDate, printDiffusion } = resolvePrintFields(info.attributes);

    console.log(`[${info.id}] Resolved print fields:`)
    console.log(`    workFolder     -> "${workFolder}"`)
    console.log(`    issueDate      -> "${issueDate}"`)
    console.log(`    printDiffusion -> "${printDiffusion}"`);
    if (printDiffusion === 'No') {
      console.log(`[${info.id}] printDiffusion="No" — skipping Méthode export.`);
      return { source: info, skipped: true, reason: 'printDiffusion=No' };
    }

    await methodeClient.login({ username: serviceConfig('methode').username, password: serviceConfig('methode').password });

    const { loid, isLinkedToPage, isNewStory } = await resolveMethodeStory(methodeClient, { info, name, issueDate, workFolder });

    const imageReferences = await images.modelImagesToMethode(
      methodeClient,
      model, {
        channel: CHANNEL,
        workFolder,
        issueDate
      }
    );

    transformWebImageGroups($doc, imageReferences);

    Object.values(imageReferences).forEach(imageReference => {
      addPrintImageGroup($doc, imageReference);
    });

    const content = xmlDeclarations + $doc.html();
    const cleanedContent = utils.stripAllCData(content);
    await methodeClient.putContentToStory(loid, cleanedContent);
    console.log(`[${loid}] Content updated.`);

    const printFieldOperators = buildPrintFieldOperators(info.attributes);

    if (isNewStory) {
      printFieldOperators.push(setOp(attributePath('/metadata/AutoLayout/StoryType'), 'Standard_Variants'));
    }

    const printFieldsBody = { sourceIds: [ loid ], operators: printFieldOperators };
    const updateFields = buildUpdateField(printFieldsBody);

    const changeResult = await methodeClient.changeObjectFields([updateFields]);
    console.log(`[${loid}] Print fields updated: ${JSON.stringify(changeResult)}`);

    if (isLinkedToPage) {
      console.log(`[${loid}] Linked to a print page — notifying Méthode users...`);
      const messageResult = await methodeClient.sendMessage({
        subject: `New update for Story from Digital (${loid})`,
        body: `There are new updates on the Master copy of ${loid}, already linked to a page. Please review the changes and update the channel copy if necessary.`,
        recipients: ['aureliano.ventrella', 'Emmanuel'], // Méthode principal names (users or groups)
        priority: '1',       // optional, defaults to '1'
        attachments: []      // optional, defaults to []
      });
      console.log(`[${loid}] Notification sent: ${JSON.stringify(messageResult)}`);
    }

    await methodeClient.logout();
    console.log(`[${loid}] Neon item imported successfully.`);

    return {
      source: info,
      target: {
        storyId: loid,
        imageReferences: simplifyImageReferences(imageReferences)
      },
    };
  } catch (error) {
    console.error(error);
    await methodeClient.cleanup();
  }
};

/**
 * Simplifies the imageReferences structure to contain only loid and uuid
 * @param {Object} imageReferences - The complex imageReferences object
 * @returns {Object} Simplified object with only loid and uuid for each image
 */
function simplifyImageReferences(imageReferences) {
  if (!imageReferences || typeof imageReferences !== 'object') {
    return {};
  }

  const simplified = {};
  
  for (const [key, imageData] of Object.entries(imageReferences)) {
    if (imageData && typeof imageData === 'object' && imageData.loid && imageData.uuid) {
      simplified[key] = {
        loid: imageData.loid,
        uuid: imageData.uuid
      };
    }
  }
  
  return simplified;
}

module.exports = {
  processNeonStoryV2,
  transformWebImageGroups,
  NEON_EXCLUDED_ATTRIBUTES,
};
