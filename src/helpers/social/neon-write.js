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

// In-process, per `${envId}|${familyRef}`: every metadata write is a whole-document read-modify-write, so two
// concurrent ones (draft save, Post now, metrics refresh, video job) would lose one update. Separate from the
// publish.js lock; this one is only ever held around a single write and never while awaiting another lock.
const writeQueues = new Map();
function serialized(neon, familyRef, fn) {
    const key = `${(neon && neon.envId) || 'custom'}|${familyRef}`;
    const prev = writeQueues.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => {});
    writeQueues.set(key, tail);
    tail.then(() => { if (writeQueues.get(key) === tail) writeQueues.delete(key); });
    return run;
}

/** Network drafts and hooks. mutate(current) -> next. */
const updateSocial = (neon, familyRef, mutate) => serialized(neon, familyRef, () => updateWithLockRetry(SOCIAL, neon, familyRef, mutate));

/** Social/Video/Draft state. mutate(prevState|null) -> nextState. */
const updateVideoState = (neon, familyRef, mutate) => serialized(neon, familyRef, () => updateWithLockRetry(VIDEO, neon, familyRef, mutate));

module.exports = { updateSocial, updateVideoState };
