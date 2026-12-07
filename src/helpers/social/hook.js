'use strict';

const isPosted = (entry) => entry?.status === 'posted';

function appendMetrics(entry, snapshot, at, cap = 48) {
  const metrics = [...((entry && entry.metrics) || []), { at, ...snapshot }].slice(-cap);
  return { ...entry, metrics };
}

module.exports = { isPosted, appendMetrics };
