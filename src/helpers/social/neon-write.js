'use strict';
const { readSocialMetadata, writeSocialMetadata, readVideoState, writeVideoState } = require('./metadata.js');

const SOCIAL = { read: readSocialMetadata, write: writeSocialMetadata };
const VIDEO = { read: readVideoState, write: writeVideoState };

async function updateIn(codec, neon, familyRef, mutate, options) {
    const xml = await neon.getNodeMetadata(familyRef, options);
    const next = codec.write(xml, mutate(codec.read(xml)));
    const ok = await neon.updateNodeMetadata(familyRef, next, options);
    if (!ok) throw new Error('updateNodeMetadata failed');
    return codec.read(next);
}

/**
 * Read-modify-write one piece of the <Social> metadata. When the article is open in NeonApp the editor session
 * holds the lock and an unlocked write gets 409 / code 6522: retry once inside the lock owner's update context
 * (same decision as the podcast job; the editor's open copy may be stale).
 */
async function updateWithLockRetry(codec, neon, familyRef, mutate) {
    try {
        return await updateIn(codec, neon, familyRef, mutate);
    } catch (err) {
        const updateContextId = require('../neon-bo-api-v3.js').lockOwnerUpdateContextId(err);
        if (!updateContextId) throw err;
        return updateIn(codec, neon, familyRef, mutate, { updateContextId });
    }
}

/** Network drafts and hooks. mutate(current) -> next. */
const updateSocial = (neon, familyRef, mutate) => updateWithLockRetry(SOCIAL, neon, familyRef, mutate);

/** Social/Video/Draft state. mutate(prevState|null) -> nextState. */
const updateVideoState = (neon, familyRef, mutate) => updateWithLockRetry(VIDEO, neon, familyRef, mutate);

module.exports = { updateSocial, updateVideoState };
