'use strict';
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const xpath = require('xpath');

const SOCIAL_PATH = '/ObjectMetadata/DistributionChannels/Social';
const TEXT_NETWORKS = ['bluesky', 'twitter', 'threads', 'instagram', 'facebook', 'linkedin'];
const VIDEO_NETWORKS = ['tiktok', 'youtubeshorts', 'reels', 'vimeo'];
const NETWORKS = [...TEXT_NETWORKS, ...VIDEO_NETWORKS];
const ELEMENT = {
    bluesky: 'Bluesky', twitter: 'Twitter', threads: 'Threads', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'Linkedin',
    tiktok: 'Tiktok', youtubeshorts: 'Youtubeshorts', reels: 'Reels', vimeo: 'Vimeo'
};
const VIDEO_ELEMENT = 'Video'; // shared video state (Draft only); must follow every network element in <Social>
const KINDS = { draft: 'Draft', hook: 'Hook' }; // child order inside a network: Draft, Hook

function parse(xml) {
    return new DOMParser().parseFromString(xml, 'text/xml');
}

function findChild(parent, name) {
    for (let c = parent.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 1 && c.nodeName === name) return c;
    }
    return null;
}

// Get or create a child, inserted before the first existing sibling named in `before`; appended otherwise.
function ensureChild(parent, name, before = []) {
    const existing = findChild(parent, name);
    if (existing) return existing;
    const el = parent.ownerDocument.createElement(name);
    let ref = null;
    for (let c = parent.firstChild; c && !ref; c = c.nextSibling) {
        if (c.nodeType === 1 && before.includes(c.nodeName)) ref = c;
    }
    parent.insertBefore(el, ref);
    return el;
}

function isEmpty(el) {
    for (let c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) return false;
    return true;
}

/** Read per-network Draft/Hook JSON. Missing or invalid JSON leaves the network absent. */
function readSocialMetadata(xml) {
    const doc = parse(xml);
    const result = { draft: {}, hook: {} };
    for (const net of NETWORKS) {
        for (const [kind, el] of Object.entries(KINDS)) {
            const node = xpath.select1(`${SOCIAL_PATH}/${ELEMENT[net]}/${el}`, doc);
            const text = node ? (node.textContent || '').trim() : '';
            if (!text) continue;
            try {
                const value = JSON.parse(text);
                if (value && typeof value === 'object') result[kind][net] = value;
            } catch (_) { /* invalid JSON: treat as absent */ }
        }
    }
    return result;
}

/**
 * Apply `patch` ({draft?, hook?}: {[net]: object|null}) per network; null removes.
 * Untouched networks are preserved. Social is created as the last child of DistributionChannels.
 */
function writeSocialMetadata(xml, patch = {}) {
    const doc = parse(xml);
    const channels = ensureChild(doc.documentElement, 'DistributionChannels', ['Diffusion']);
    const social = ensureChild(channels, 'Social');

    for (const net of NETWORKS) {
        const netEl = ELEMENT[net];
        for (const kind of Object.keys(KINDS)) {
            const patchKind = patch[kind];
            if (!patchKind || patchKind[net] === undefined) continue;
            const value = patchKind[net];
            let netNode = findChild(social, netEl);
            if (value === null) {
                const old = netNode && findChild(netNode, KINDS[kind]);
                if (old) netNode.removeChild(old);
            } else {
                const later = NETWORKS.slice(NETWORKS.indexOf(net) + 1).map((n) => ELEMENT[n]).concat(VIDEO_ELEMENT);
                netNode = netNode || ensureChild(social, netEl, later);
                // Draft precedes Hook
                const node = ensureChild(netNode, KINDS[kind], kind === 'draft' ? [KINDS.hook] : []);
                while (node.firstChild) node.removeChild(node.firstChild);
                node.appendChild(doc.createTextNode(JSON.stringify(value)));
            }
            if (netNode && isEmpty(netNode)) social.removeChild(netNode);
        }
    }

    return new XMLSerializer().serializeToString(doc);
}

/** Read the shared video state JSON (Social/Video/Draft); null when absent or invalid. */
function readVideoState(xml) {
    const doc = parse(xml);
    const node = xpath.select1(`${SOCIAL_PATH}/${VIDEO_ELEMENT}/Draft`, doc);
    const text = node ? (node.textContent || '').trim() : '';
    if (!text) return null;
    try {
        const value = JSON.parse(text);
        return value && typeof value === 'object' ? value : null;
    } catch (_) { return null; }
}

/** Write the shared video state; Video is always the last child of Social. */
function writeVideoState(xml, state) {
    const doc = parse(xml);
    const channels = ensureChild(doc.documentElement, 'DistributionChannels', ['Diffusion']);
    const social = ensureChild(channels, 'Social');
    const video = ensureChild(social, VIDEO_ELEMENT);
    const node = ensureChild(video, 'Draft');
    while (node.firstChild) node.removeChild(node.firstChild);
    node.appendChild(doc.createTextNode(JSON.stringify(state)));
    return new XMLSerializer().serializeToString(doc);
}

module.exports = { SOCIAL_PATH, NETWORKS, TEXT_NETWORKS, VIDEO_NETWORKS, ELEMENT, readSocialMetadata, writeSocialMetadata, readVideoState, writeVideoState };
