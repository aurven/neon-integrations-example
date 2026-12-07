'use strict';
const { readSocialMetadata, writeSocialMetadata } = require('./metadata.js');

async function updateIn(neon, familyRef, mutate, options) {
    const xml = await neon.getNodeMetadata(familyRef, options);
    const next = writeSocialMetadata(xml, mutate(readSocialMetadata(xml)));
    const ok = await neon.updateNodeMetadata(familyRef, next, options);
    if (!ok) throw new Error('updateNodeMetadata failed');
    return readSocialMetadata(next);
}

/**
 * Read-modify-write the <Social> metadata. When the article is open in NeonApp the editor session holds the
 * lock and an unlocked write gets 409 / code 6522: retry once inside the lock owner's update context
 * (same decision as the podcast job; the editor's open copy may be stale).
 */
async function updateSocial(neon, familyRef, mutate) {
    try {
        return await updateIn(neon, familyRef, mutate);
    } catch (err) {
        const updateContextId = require('../neon-bo-api-v3.js').lockOwnerUpdateContextId(err);
        if (!updateContextId) throw err;
        return updateIn(neon, familyRef, mutate, { updateContextId });
    }
}

module.exports = { updateSocial };
