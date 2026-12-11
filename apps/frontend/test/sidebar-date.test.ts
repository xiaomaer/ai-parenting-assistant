import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatSidebarDate } from '../src/features/navigation/sidebar-date.js';

test('侧栏当年只显示月日，跨年保留年份', () => {
  const now = new Date('2026-12-11T00:00:00Z');
  assert.equal(formatSidebarDate('2026-12-10T04:00:00Z', now), '12/10');
  assert.equal(formatSidebarDate('2025-12-10T04:00:00Z', now), '2025/12/10');
});

test('侧栏按上海跨年边界判断年份，避免UTC年末误判', () => {
  const now = new Date('2026-12-31T16:01:00Z');
  assert.equal(formatSidebarDate('2026-12-31T16:00:00Z', now), '1/1');
  assert.equal(formatSidebarDate('2026-12-31T15:59:00Z', now), '2026/12/31');
});
