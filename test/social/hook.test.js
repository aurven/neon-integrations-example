'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isPosted, appendMetrics } = require('../../src/helpers/social/hook.js');

test('appendMetrics caps history at 48', () => {
  let e = { status: 'posted', metrics: [] };
  for (let i = 0; i < 60; i++) e = appendMetrics(e, { likes: i }, 't' + i);
  assert.equal(e.metrics.length, 48);
  assert.equal(e.metrics[47].likes, 59);
  assert.equal(e.metrics[0].likes, 12);
  assert.equal(e.status, 'posted');
});

test('isPosted', () => {
  assert.equal(isPosted({ status: 'posted' }), true);
  assert.equal(isPosted({ status: 'error' }), false);
  assert.equal(isPosted(undefined), false);
});
